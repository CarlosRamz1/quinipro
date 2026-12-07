"""API de QuiniPro + archivos de la PWA.

Correr en local:   uvicorn app.main:app --reload --port 8000
La base de datos es la misma que usa el robot (robot.db.RUTA_DB o la variable QUINIELA_DB).
"""
from __future__ import annotations

import asyncio
import sqlite3
import time
import unicodedata
from datetime import timedelta
from pathlib import Path
from typing import Literal, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from robot.db import RUTA_DB, conectar, inicializar, recalcular_quiniela
from robot.puntuacion import ANULADOS, puede_editar
from robot.tiempo import a_iso, ahora_utc, de_iso

from .seguridad import hash_token, nuevo_codigo, nuevo_token

WEB = Path(__file__).resolve().parents[1] / "web"
ADMINS = ("dueno", "coadmin")


# ---------------------------------------------------------------- base de datos y sesión

def crear_app(ruta_db=None) -> FastAPI:
    app = FastAPI(title="QuiniPro", docs_url="/api/docs", openapi_url="/api/openapi.json")
    app.state.ruta_db = str(ruta_db or RUTA_DB)
    c = conectar(app.state.ruta_db)
    inicializar(c)
    c.close()
    _rutas(app)

    @app.middleware("http")
    async def sin_cache_vieja(request, call_next):
        # La app (html/css/js) siempre se revalida para que las actualizaciones lleguen al momento.
        r = await call_next(request)
        if not request.url.path.startswith("/api/") and "cache-control" not in r.headers:
            r.headers["Cache-Control"] = "no-cache"
        return r

    if WEB.exists():
        app.mount("/", StaticFiles(directory=WEB, html=True), name="web")
    return app


def db(request: Request):
    conn = conectar(request.app.state.ruta_db)
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def _usuario_por_token(conn, token: Optional[str]):
    if not token:
        return None
    return conn.execute("SELECT * FROM usuarios WHERE token_hash=?", (hash_token(token),)).fetchone()


def _token_de(authorization: Optional[str]) -> Optional[str]:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return None


def _anotar_actividad(conn, u, modo: Optional[str]):
    """Seguimiento para el súper admin (7/12/2026): última vez que usó la app y si la abrió desde el ícono instalado.
    Se escribe como mucho una vez por minuto por persona."""
    ahora = ahora_utc()
    hace_un_min = a_iso(ahora - timedelta(minutes=1))
    conn.execute("""UPDATE usuarios SET ultimo_acceso_utc=? WHERE id=?
                    AND (ultimo_acceso_utc IS NULL OR ultimo_acceso_utc < ?)""", (a_iso(ahora), u["id"], hace_un_min))
    if modo == "app":
        conn.execute("""UPDATE usuarios SET app_instalada_utc=? WHERE id=?
                        AND (app_instalada_utc IS NULL OR app_instalada_utc < ?)""", (a_iso(ahora), u["id"], hace_un_min))


def usuario_opcional(conn=Depends(db), authorization: Optional[str] = Header(None),
                     x_qp_modo: Optional[str] = Header(None)):
    u = _usuario_por_token(conn, _token_de(authorization))
    if u is not None:
        _anotar_actividad(conn, u, x_qp_modo)
    return u


def usuario(u=Depends(usuario_opcional)):
    if u is None:
        raise HTTPException(401, "Sesión no válida. Vuelve a entrar con tu enlace de invitación.")
    return u


def _rol(conn, grupo_id: int, u) -> Optional[str]:
    r = conn.execute("SELECT rol FROM miembros WHERE grupo_id=? AND usuario_id=?", (grupo_id, u["id"])).fetchone()
    return r[0] if r else None


def _exigir_miembro(conn, grupo_id: int, u) -> str:
    rol = _rol(conn, grupo_id, u)
    if rol is None and not u["es_superadmin"]:
        raise HTTPException(403, "No eres parte de este grupo.")
    return rol or "superadmin"


def _exigir_admin(conn, grupo_id: int, u) -> str:
    rol = _exigir_miembro(conn, grupo_id, u)
    if rol not in ADMINS and not u["es_superadmin"]:
        raise HTTPException(403, "Solo los administradores del grupo pueden hacer esto.")
    return rol


def _quiniela(conn, qid: int):
    q = conn.execute("SELECT * FROM quinielas WHERE id=?", (qid,)).fetchone()
    if not q:
        raise HTTPException(404, "Esa quiniela no existe.")
    return q


def _bitacora(conn, grupo_id, actor_id, accion, objetivo_id=None, detalle=None):
    conn.execute("INSERT INTO bitacora (grupo_id, actor_id, accion, objetivo_id, detalle) VALUES (?,?,?,?,?)",
                 (grupo_id, actor_id, accion, objetivo_id, detalle))


def _pozo(conn, q, ver_siempre: bool = False):
    """Entrada y pozo informativos (la app no maneja dinero): cuota × participantes marcados como pagados."""
    if not q["cuota"]:
        return None
    pagados, total = conn.execute("SELECT COALESCE(SUM(pagado),0), COUNT(*) FROM participaciones WHERE quiniela_id=?",
                                  (q["id"],)).fetchone()
    d = {"cuota": q["cuota"], "mostrar_pozo": bool(q["mostrar_pozo"])}
    if q["mostrar_pozo"] or ver_siempre:
        d.update(pagados=pagados, participantes=total, total=q["cuota"] * pagados)
    return d


HORAS_CODIGO = 24
_intentos_canje: dict[str, list[float]] = {}


def _codigo_acceso(conn, uid: int) -> dict:
    """Código de 6 letras para entrar con esta cuenta desde otro lado (la app instalada). Un uso, 24 h."""
    conn.execute("DELETE FROM codigos_acceso WHERE usuario_id=? AND usado_utc IS NULL", (uid,))
    conn.execute("DELETE FROM codigos_acceso WHERE expira_utc < ?", (a_iso(ahora_utc()),))
    codigo = nuevo_codigo(6)
    while not any(ch.isdigit() for ch in codigo):
        codigo = nuevo_codigo(6)
    expira = a_iso(ahora_utc() + timedelta(hours=HORAS_CODIGO))
    conn.execute("INSERT INTO codigos_acceso (codigo, usuario_id, expira_utc) VALUES (?,?,?)", (codigo, uid, expira))
    return {"codigo": codigo, "expira_utc": expira}


def _canjear(conn, codigo: str):
    """Canjea un código de acceso válido: emite token nuevo. Regresa (token, usuario_id, nombre) o None."""
    codigo = "".join((codigo or "").split()).upper().replace("-", "")
    c = conn.execute("""SELECT c.usuario_id, u.nombre FROM codigos_acceso c JOIN usuarios u ON u.id=c.usuario_id
                        WHERE c.codigo=? AND c.usado_utc IS NULL AND c.expira_utc>=?""",
                     (codigo, a_iso(ahora_utc()))).fetchone()
    if not c:
        return None
    conn.execute("UPDATE codigos_acceso SET usado_utc=? WHERE codigo=?", (a_iso(ahora_utc()), codigo))
    token = nuevo_token()
    conn.execute("UPDATE usuarios SET token_hash=? WHERE id=?", (hash_token(token), c[0]))
    return token, c[0], c[1]


def _freno_canje(request) -> tuple[str, list]:
    """Freno a quien intente adivinar códigos: 15 intentos fallidos por IP cada 10 minutos."""
    ip = request.headers.get("x-forwarded-for", request.client.host if request.client else "?").split(",")[0].strip()
    ahora_s = time.time()
    fallos = [t for t in _intentos_canje.get(ip, []) if ahora_s - t < 600]
    _intentos_canje[ip] = fallos
    if len(fallos) >= 15:
        raise HTTPException(429, "Demasiados intentos. Espera unos minutos.")
    return ip, fallos


def _parece_codigo(texto: str) -> bool:
    """6 a 8 letras/números pegados y con al menos un número: eso no es un nombre, es un código."""
    t = (texto or "").strip()
    return 6 <= len(t) <= 8 and t.isalnum() and t.isascii() and any(ch.isdigit() for ch in t)


def _asegurar_participacion(conn, qid: int, uid: int):
    conn.execute("INSERT OR IGNORE INTO participaciones (quiniela_id, usuario_id) VALUES (?,?)", (qid, uid))


def _clave_nombre(nombre: str) -> str:
    """Nombre comparable: sin acentos, minúsculas y espacios simples ("José  Pérez" == "jose perez")."""
    t = unicodedata.normalize("NFD", nombre or "")
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return " ".join(t.lower().split())


def _nombre_valido(nombre: str) -> str:
    nombre = " ".join((nombre or "").split())
    if not 2 <= len(nombre) <= 40:
        raise HTTPException(422, "Escribe tu nombre (de 2 a 40 letras).")
    return nombre


def _partido_publico(p) -> dict:
    return {k: p[k] for k in ("id", "competicion", "inicio_utc", "local", "visitante", "local_abrev",
                              "visitante_abrev", "local_logo", "visitante_logo", "estado", "minuto",
                              "goles_local", "goles_visitante", "goles_local_90", "goles_visitante_90")}


def _ya_empezo(p, ahora) -> bool:
    return p["estado"] != "programado" or ahora >= de_iso(p["inicio_utc"])


def _arrancada(conn, qid: int) -> bool:
    """La quiniela ya arrancó si algún partido suyo ya empezó (desde ahí ya no entra nadie nuevo)."""
    ahora = ahora_utc()
    return any(_ya_empezo(p, ahora) for p in conn.execute(
        "SELECT p.estado, p.inicio_utc FROM quiniela_partidos qp JOIN partidos p ON p.id=qp.partido_id WHERE qp.quiniela_id=?",
        (qid,)))


def _participa(conn, qid: int, uid: int) -> bool:
    return conn.execute("SELECT 1 FROM participaciones WHERE quiniela_id=? AND usuario_id=?", (qid, uid)).fetchone() is not None


# ---------------------------------------------------------------- modelos de entrada

class Canjear(BaseModel):
    codigo: str = Field(..., max_length=20)


class Unirse(BaseModel):
    codigo: str
    nombre: Optional[str] = None


class NuevoGrupo(BaseModel):
    codigo: Optional[str] = None
    nombre: str
    tu_nombre: Optional[str] = None  # si quien crea el grupo todavía no tiene cuenta


class CambioRol(BaseModel):
    rol: Literal["coadmin", "participante"]


class Transferir(BaseModel):
    usuario_id: int


class NuevaQuiniela(BaseModel):
    nombre: str = Field(min_length=2, max_length=60)
    tipo: Literal["jornada", "mixta", "torneo"] = "mixta"
    partidos: list[int] = Field(min_length=1, max_length=20)
    estelar: Optional[int] = None
    cuota_texto: Optional[str] = Field(None, max_length=30)
    cuota: Optional[int] = Field(None, ge=0, le=1_000_000)
    mostrar_pozo: bool = True
    participantes: Optional[list[int]] = None   # None = todos los miembros
    # None = sin desempate con partido estelar (7/12/2026: es opcional)


class EditarQuiniela(BaseModel):
    nombre: str = Field(..., min_length=1, max_length=60)
    partidos: list[int] = Field(..., min_length=1, max_length=60)
    estelar: Optional[int] = None   # None = sin desempate


class Cuota(BaseModel):
    cuota: Optional[int] = Field(None, ge=0, le=1_000_000)
    mostrar_pozo: bool = True


class Pick(BaseModel):
    partido_id: int
    pick: Optional[Literal["L", "E", "V"]] = None


class Desempate(BaseModel):
    goles_local: int = Field(ge=0, le=20)
    goles_visitante: int = Field(ge=0, le=20)


class Pago(BaseModel):
    pagado: bool


class NuevoCodigo(BaseModel):
    nota: Optional[str] = Field(None, max_length=80)


class Correccion(BaseModel):
    estado: Literal["final", "pospuesto", "suspendido", "cancelado"] = "final"
    goles_local_90: Optional[int] = Field(None, ge=0, le=30)
    goles_visitante_90: Optional[int] = Field(None, ge=0, le=30)


# ---------------------------------------------------------------- rutas

def _rutas(app: FastAPI):

    # ---------- entrada y perfil

    @app.post("/api/unirse")
    def unirse(datos: Unirse, request: Request, conn=Depends(db), u=Depends(usuario_opcional)):
        g = conn.execute("SELECT * FROM grupos WHERE codigo_invitacion=?", (datos.codigo.strip().upper(),)).fetchone()
        if not g:
            raise HTTPException(404, "Ese enlace de invitación ya no es válido. Pide uno nuevo al admin del grupo.")
        token = None
        if u is None and _parece_codigo(datos.nombre or ""):
            _, fallos = _freno_canje(request)
            r = _canjear(conn, datos.nombre)      # escribieron su código en "Tu nombre": entran a su cuenta
            if not r:
                fallos.append(time.time())
            if r:
                token, uid_c, _ = r
                u = conn.execute("SELECT * FROM usuarios WHERE id=?", (uid_c,)).fetchone()
            else:
                raise HTTPException(422, "Eso parece un código de acceso, no un nombre. Escríbelo en el campo "
                                         "\"Escribe tu código de acceso\" de abajo. Si no lo tienes, pídeselo al admin.")
        if u is None:
            clave = _clave_nombre(_nombre_valido(datos.nombre))
            for (otro,) in conn.execute("""SELECT u.nombre FROM miembros m JOIN usuarios u ON u.id=m.usuario_id
                                           WHERE m.grupo_id=?""", (g["id"],)):
                if _clave_nombre(otro) == clave:
                    raise HTTPException(409, f"Ya hay alguien llamado {otro} en el grupo. Si eres tú, escribe abajo "
                                             "tu código de acceso; si no, agrega tu apellido.")
            token = nuevo_token()
            uid = conn.execute("INSERT INTO usuarios (nombre, token_hash) VALUES (?,?)",
                               (_nombre_valido(datos.nombre), hash_token(token))).lastrowid
        else:
            uid = u["id"]
        conn.execute("INSERT OR IGNORE INTO miembros (grupo_id, usuario_id) VALUES (?,?)", (g["id"], uid))
        for q in conn.execute("SELECT id FROM quinielas WHERE grupo_id=? AND estado!='cerrada'", (g["id"],)).fetchall():
            if not _arrancada(conn, q[0]):   # tarde = entra a partir de la próxima
                _asegurar_participacion(conn, q[0], uid)
                recalcular_quiniela(conn, q[0])
        return {"token": token, "grupo_id": g["id"], "grupo": g["nombre"]}

    @app.get("/api/invitacion/{codigo}")
    def ver_invitacion(codigo: str, conn=Depends(db)):
        g = conn.execute("SELECT id, nombre FROM grupos WHERE codigo_invitacion=?", (codigo.strip().upper(),)).fetchone()
        if not g:
            raise HTTPException(404, "Ese enlace de invitación ya no es válido.")
        n = conn.execute("SELECT COUNT(*) FROM miembros WHERE grupo_id=?", (g["id"],)).fetchone()[0]
        qs = []
        for q in conn.execute("""SELECT q.*, COUNT(qp.partido_id) AS n FROM quinielas q
                                 LEFT JOIN quiniela_partidos qp ON qp.quiniela_id=q.id
                                 WHERE q.grupo_id=? AND q.estado!='cerrada' GROUP BY q.id ORDER BY q.id DESC""",
                              (g["id"],)).fetchall():
            arr = _arrancada(conn, q["id"])
            qs.append({"nombre": q["nombre"], "partidos": q["n"], "arrancada": arr, "pozo": None if arr else _pozo(conn, q)})
        return {"grupo": g["nombre"], "participantes": n, "quinielas": qs,
                "quiniela": {"nombre": qs[0]["nombre"], "partidos": qs[0]["partidos"]} if qs else None}

    @app.get("/api/yo")
    def yo(conn=Depends(db), u=Depends(usuario)):
        grupos = []
        for g in conn.execute("""SELECT g.id, g.nombre, m.rol FROM miembros m JOIN grupos g ON g.id=m.grupo_id
                                 WHERE m.usuario_id=? ORDER BY m.unido_utc""", (u["id"],)):
            # Todas las quinielas activas del grupo (puede haber varias a la vez) y la última terminada.
            qs = [dict(r) for r in conn.execute(
                """SELECT q.id, q.nombre, q.estado,
                          (SELECT COUNT(*) FROM quiniela_partidos qp WHERE qp.quiniela_id=q.id) AS partidos,
                          (SELECT COUNT(*) FROM pronosticos pr WHERE pr.quiniela_id=q.id AND pr.usuario_id=?) AS mis_picks,
                          EXISTS(SELECT 1 FROM participaciones pa WHERE pa.quiniela_id=q.id AND pa.usuario_id=?) AS participa
                   FROM quinielas q WHERE q.grupo_id=? ORDER BY (q.estado='cerrada'), q.id DESC""", (u["id"], u["id"], g["id"]))]
            activas = [q for q in qs if q["estado"] != "cerrada"]
            terminada = next((q for q in qs if q["estado"] == "cerrada"), None)
            grupos.append({"id": g["id"], "nombre": g["nombre"], "rol": g["rol"],
                           "quinielas": activas + ([terminada] if terminada else []),
                           "quiniela_actual": qs[0] if qs else None})
        return {"usuario": {"id": u["id"], "nombre": u["nombre"], "es_superadmin": bool(u["es_superadmin"])},
                "grupos": grupos}

    # ---------- grupos

    @app.post("/api/grupos")
    def crear_grupo(datos: NuevoGrupo, conn=Depends(db), u=Depends(usuario_opcional)):
        nombre = " ".join(datos.nombre.split())
        if not 2 <= len(nombre) <= 40:
            raise HTTPException(422, "El nombre del grupo debe tener de 2 a 40 letras.")
        c = None
        if u is None or not u["es_superadmin"]:
            c = conn.execute("SELECT * FROM codigos_grupo WHERE codigo=? AND usado_por IS NULL",
                             ((datos.codigo or "").strip().upper(),)).fetchone()
            if not c:
                raise HTTPException(403, "Necesitas un código válido para crear un grupo. Pídeselo al administrador de QuiniPro.")
        token = None
        if u is None:
            token = nuevo_token()
            uid = conn.execute("INSERT INTO usuarios (nombre, token_hash) VALUES (?,?)",
                               (_nombre_valido(datos.tu_nombre), hash_token(token))).lastrowid
            u = conn.execute("SELECT * FROM usuarios WHERE id=?", (uid,)).fetchone()
        if c is not None:
            conn.execute("UPDATE codigos_grupo SET usado_por=?, usado_utc=? WHERE codigo=?",
                         (u["id"], a_iso(ahora_utc()), c["codigo"]))
        gid = conn.execute("INSERT INTO grupos (nombre, codigo_invitacion, creado_por) VALUES (?,?,?)",
                           (nombre, nuevo_codigo(), u["id"])).lastrowid
        conn.execute("INSERT INTO miembros (grupo_id, usuario_id, rol) VALUES (?,?, 'dueno')", (gid, u["id"]))
        _bitacora(conn, gid, u["id"], "crear_grupo", u["id"], datos.codigo)
        return {"id": gid, "token": token}

    @app.get("/api/grupos/{gid}")
    def ver_grupo(gid: int, conn=Depends(db), u=Depends(usuario)):
        rol = _exigir_miembro(conn, gid, u)
        g = conn.execute("SELECT * FROM grupos WHERE id=?", (gid,)).fetchone()
        if not g:
            raise HTTPException(404, "Ese grupo no existe.")
        es_admin = rol in ADMINS or bool(u["es_superadmin"])
        quinielas = [dict(r) for r in conn.execute(
            """SELECT q.id, q.nombre, q.tipo, q.estado, q.cuota_texto, q.cuota, q.mostrar_pozo, COUNT(qp.partido_id) AS partidos
               FROM quinielas q LEFT JOIN quiniela_partidos qp ON qp.quiniela_id=q.id
               WHERE q.grupo_id=? GROUP BY q.id ORDER BY q.id DESC""", (gid,))]
        return {"id": gid, "nombre": g["nombre"], "rol": rol, "es_admin": es_admin,
                "codigo_invitacion": g["codigo_invitacion"] if es_admin else None,
                "miembros": conn.execute("SELECT COUNT(*) FROM miembros WHERE grupo_id=?", (gid,)).fetchone()[0],
                "quinielas": quinielas}

    @app.get("/api/grupos/{gid}/miembros")
    def miembros(gid: int, conn=Depends(db), u=Depends(usuario)):
        _exigir_admin(conn, gid, u)
        ult = conn.execute("SELECT id FROM quinielas WHERE grupo_id=? ORDER BY id DESC LIMIT 1", (gid,)).fetchone()
        return [dict(r, nuevo=bool(ult) and not _participa(conn, ult[0], r["id"])) for r in conn.execute(
            """SELECT u.id, u.nombre, m.rol, m.unido_utc FROM miembros m JOIN usuarios u ON u.id=m.usuario_id
               WHERE m.grupo_id=? ORDER BY CASE m.rol WHEN 'dueno' THEN 0 WHEN 'coadmin' THEN 1 ELSE 2 END, u.nombre""",
            (gid,))]

    @app.put("/api/grupos/{gid}/miembros/{uid}/rol")
    def cambiar_rol(gid: int, uid: int, datos: CambioRol, conn=Depends(db), u=Depends(usuario)):
        if _exigir_miembro(conn, gid, u) != "dueno" and not u["es_superadmin"]:
            raise HTTPException(403, "Solo el dueño del grupo puede nombrar o quitar co-admins.")
        actual = conn.execute("SELECT rol FROM miembros WHERE grupo_id=? AND usuario_id=?", (gid, uid)).fetchone()
        if not actual:
            raise HTTPException(404, "Esa persona no está en el grupo.")
        if actual[0] == "dueno":
            raise HTTPException(409, "El dueño no cambia de rol; usa 'transferir grupo'.")
        conn.execute("UPDATE miembros SET rol=? WHERE grupo_id=? AND usuario_id=?", (datos.rol, gid, uid))
        _bitacora(conn, gid, u["id"], "cambiar_rol", uid, datos.rol)
        return {"ok": True}

    @app.post("/api/acceso/codigo")
    def pedir_codigo(conn=Depends(db), u=Depends(usuario)):
        return _codigo_acceso(conn, u["id"])

    @app.post("/api/acceso/canjear")
    def canjear_codigo(datos: Canjear, request: Request, conn=Depends(db)):
        _, fallos = _freno_canje(request)
        r = _canjear(conn, datos.codigo)
        if not r:
            fallos.append(time.time())
            raise HTTPException(404, "Ese código no existe o ya venció. Pídele uno nuevo al admin de tu grupo.")
        return {"token": r[0], "nombre": r[2]}

    @app.post("/api/grupos/{gid}/miembros/{uid}/acceso")
    def nuevo_acceso(gid: int, uid: int, conn=Depends(db), u=Depends(usuario)):
        """Rescate: nuevo enlace de acceso para alguien que perdió su sesión (misma cuenta y picks)."""
        rol_actor = _exigir_admin(conn, gid, u)
        objetivo = conn.execute("""SELECT m.rol, us.nombre, us.es_superadmin FROM miembros m JOIN usuarios us ON us.id=m.usuario_id
                                   WHERE m.grupo_id=? AND m.usuario_id=?""", (gid, uid)).fetchone()
        if not objetivo:
            raise HTTPException(404, "Esa persona no está en el grupo.")
        if uid == u["id"]:
            raise HTTPException(409, "Tu propio enlace está en Perfil.")
        if not u["es_superadmin"]:
            # Nadie se adueña de una cuenta con más poder: ni súper admins ni admins de algún grupo
            # (salvo que el dueño lo pida para un co-admin de su propio grupo y esa persona no administre otros grupos).
            if objetivo["es_superadmin"]:
                raise HTTPException(403, "No puedes generar acceso para esa cuenta.")
            otros_admin = conn.execute("""SELECT 1 FROM miembros WHERE usuario_id=? AND rol IN ('dueno','coadmin')
                                          AND grupo_id!=?""", (uid, gid)).fetchone()
            if otros_admin or objetivo["rol"] == "dueno" or (objetivo["rol"] == "coadmin" and rol_actor != "dueno"):
                raise HTTPException(403, "Solo el súper admin puede generar acceso para esa persona.")
        token = nuevo_token()
        conn.execute("UPDATE usuarios SET token_hash=? WHERE id=?", (hash_token(token), uid))
        _bitacora(conn, gid, u["id"], "nuevo_acceso", uid)
        return {"token": token, "nombre": objetivo["nombre"], **_codigo_acceso(conn, uid)}

    @app.post("/api/grupos/{gid}/transferir")
    def transferir(gid: int, datos: Transferir, conn=Depends(db), u=Depends(usuario)):
        if _exigir_miembro(conn, gid, u) != "dueno" and not u["es_superadmin"]:
            raise HTTPException(403, "Solo el dueño puede transferir el grupo.")
        if not conn.execute("SELECT 1 FROM miembros WHERE grupo_id=? AND usuario_id=?", (gid, datos.usuario_id)).fetchone():
            raise HTTPException(404, "Esa persona no está en el grupo.")
        conn.execute("UPDATE miembros SET rol='coadmin' WHERE grupo_id=? AND rol='dueno'", (gid,))
        conn.execute("UPDATE miembros SET rol='dueno' WHERE grupo_id=? AND usuario_id=?", (gid, datos.usuario_id))
        _bitacora(conn, gid, u["id"], "transferir", datos.usuario_id)
        return {"ok": True}

    @app.delete("/api/grupos/{gid}/miembros/{uid}")
    def sacar(gid: int, uid: int, conn=Depends(db), u=Depends(usuario)):
        rol_actor = _exigir_admin(conn, gid, u)
        objetivo = conn.execute("SELECT rol FROM miembros WHERE grupo_id=? AND usuario_id=?", (gid, uid)).fetchone()
        if not objetivo:
            raise HTTPException(404, "Esa persona no está en el grupo.")
        if objetivo[0] == "dueno":
            raise HTTPException(409, "No se puede sacar al dueño del grupo.")
        if objetivo[0] == "coadmin" and rol_actor != "dueno" and not u["es_superadmin"]:
            raise HTTPException(403, "Solo el dueño puede sacar a un co-admin.")
        conn.execute("DELETE FROM miembros WHERE grupo_id=? AND usuario_id=?", (gid, uid))
        for q in conn.execute("SELECT id FROM quinielas WHERE grupo_id=? AND estado!='cerrada'", (gid,)).fetchall():
            conn.execute("DELETE FROM participaciones WHERE quiniela_id=? AND usuario_id=?", (q[0], uid))
            recalcular_quiniela(conn, q[0])
        _bitacora(conn, gid, u["id"], "sacar", uid)
        return {"ok": True}

    @app.post("/api/grupos/{gid}/salir")
    def salir(gid: int, conn=Depends(db), u=Depends(usuario)):
        rol = _rol(conn, gid, u)
        if rol is None:
            raise HTTPException(404, "No estás en este grupo.")
        conn.execute("DELETE FROM miembros WHERE grupo_id=? AND usuario_id=?", (gid, u["id"]))
        if rol == "dueno":
            # Un grupo nunca se queda sin dueño: pasa al co-admin más antiguo, o al miembro más antiguo.
            sig = conn.execute("""SELECT usuario_id FROM miembros WHERE grupo_id=?
                                  ORDER BY (rol!='coadmin'), unido_utc LIMIT 1""", (gid,)).fetchone()
            if sig:
                conn.execute("UPDATE miembros SET rol='dueno' WHERE grupo_id=? AND usuario_id=?", (gid, sig[0]))
                _bitacora(conn, gid, u["id"], "transferir_auto", sig[0])
        for q in conn.execute("SELECT id FROM quinielas WHERE grupo_id=? AND estado!='cerrada'", (gid,)).fetchall():
            conn.execute("DELETE FROM participaciones WHERE quiniela_id=? AND usuario_id=?", (q[0], u["id"]))
            recalcular_quiniela(conn, q[0])
        _bitacora(conn, gid, u["id"], "salir", u["id"])
        return {"ok": True}

    @app.delete("/api/grupos/{gid}")
    def borrar_grupo(gid: int, conn=Depends(db), u=Depends(usuario)):
        g = conn.execute("SELECT nombre FROM grupos WHERE id=?", (gid,)).fetchone()
        if not g:
            raise HTTPException(404, "Ese grupo no existe.")
        if _rol(conn, gid, u) != "dueno" and not u["es_superadmin"]:
            raise HTTPException(403, "Solo el dueño del grupo o el administrador de QuiniPro pueden borrarlo.")
        # El enlace con el que se creó el grupo también desaparece (quedó anotado en la bitácora al crearlo).
        for r in conn.execute("SELECT detalle FROM bitacora WHERE grupo_id=? AND accion='crear_grupo'", (gid,)).fetchall():
            if r[0]:
                conn.execute("DELETE FROM codigos_grupo WHERE codigo=?", (r[0].strip().upper(),))
        conn.execute("DELETE FROM grupos WHERE id=?", (gid,))  # borra en cascada miembros, quinielas, picks y tablas
        _bitacora(conn, None, u["id"], "borrar_grupo", gid, g["nombre"])
        return {"ok": True}

    @app.post("/api/grupos/{gid}/invitacion")
    def nueva_invitacion(gid: int, conn=Depends(db), u=Depends(usuario)):
        _exigir_admin(conn, gid, u)
        codigo = nuevo_codigo()
        conn.execute("UPDATE grupos SET codigo_invitacion=? WHERE id=?", (codigo, gid))
        _bitacora(conn, gid, u["id"], "nueva_invitacion")
        return {"codigo_invitacion": codigo}

    # ---------- catálogo para armar quinielas

    @app.get("/api/competiciones")
    def competiciones(conn=Depends(db), u=Depends(usuario)):
        return [dict(r) for r in conn.execute(
            """SELECT codigo, nombre, pais, activa, fase, proximo_partido_utc FROM competiciones
               WHERE habilitada=1 ORDER BY activa DESC, proximo_partido_utc IS NULL, proximo_partido_utc""")]

    @app.get("/api/partidos")
    def partidos_disponibles(competicion: Optional[str] = None, dias: int = Query(10, ge=1, le=30),
                             conn=Depends(db), u=Depends(usuario)):
        ahora = ahora_utc()
        sql = """SELECT p.*, c.nombre AS competicion_nombre FROM partidos p JOIN competiciones c ON c.codigo=p.competicion
                 WHERE p.estado='programado' AND p.inicio_utc > ? AND p.inicio_utc <= ?"""
        args = [a_iso(ahora), a_iso(ahora + timedelta(days=dias))]
        if competicion:
            sql += " AND p.competicion=?"
            args.append(competicion)
        return [dict(_partido_publico(r), competicion_nombre=r["competicion_nombre"])
                for r in conn.execute(sql + " ORDER BY p.inicio_utc", args)]

    # ---------- quinielas

    @app.post("/api/grupos/{gid}/quinielas")
    def crear_quiniela(gid: int, datos: NuevaQuiniela, conn=Depends(db), u=Depends(usuario)):
        _exigir_admin(conn, gid, u)
        ids = list(dict.fromkeys(datos.partidos))
        if datos.estelar is not None and datos.estelar not in ids:
            raise HTTPException(422, "El partido estelar debe estar entre los partidos elegidos.")
        ahora = ahora_utc()
        filas = conn.execute(f"SELECT * FROM partidos WHERE id IN ({','.join('?' * len(ids))})", ids).fetchall()
        if len(filas) != len(ids):
            raise HTTPException(422, "Algún partido no existe.")
        if any(_ya_empezo(p, ahora) for p in filas):
            raise HTTPException(422, "Solo se pueden elegir partidos que no han empezado.")
        orden = {p["id"]: p["inicio_utc"] for p in filas}
        cuota = datos.cuota
        if cuota is None and datos.cuota_texto:
            num = "".join(c for c in datos.cuota_texto if c.isdigit())
            cuota = int(num) if num else None
        qid = conn.execute("""INSERT INTO quinielas (grupo_id, nombre, tipo, cuota_texto, cuota, mostrar_pozo)
                              VALUES (?,?,?,?,?,?)""", (gid, datos.nombre.strip(), datos.tipo, datos.cuota_texto,
                                                         cuota or None, int(datos.mostrar_pozo))).lastrowid
        for i, pid in enumerate(sorted(ids, key=lambda x: orden[x])):
            conn.execute("INSERT INTO quiniela_partidos (quiniela_id, partido_id, es_estelar, orden) VALUES (?,?,?,?)",
                         (qid, pid, int(pid == datos.estelar), i))
        miembros_ids = [m[0] for m in conn.execute("SELECT usuario_id FROM miembros WHERE grupo_id=?", (gid,))]
        elegidos = miembros_ids if datos.participantes is None else [x for x in miembros_ids if x in set(datos.participantes)]
        if not elegidos:
            raise HTTPException(422, "Elige al menos a una persona que participe.")
        for uid in elegidos:
            _asegurar_participacion(conn, qid, uid)
        recalcular_quiniela(conn, qid)
        _bitacora(conn, gid, u["id"], "crear_quiniela", qid, datos.nombre)
        return {"id": qid}

    @app.put("/api/quinielas/{qid}")
    def editar_quiniela(qid: int, datos: EditarQuiniela, conn=Depends(db), u=Depends(usuario)):
        """Editar una quiniela ya creada. Solo se tocan partidos que no han empezado."""
        q = _quiniela(conn, qid)
        _exigir_admin(conn, q["grupo_id"], u)
        if q["estado"] == "cerrada":
            raise HTTPException(409, "Esta quiniela ya terminó: no se puede editar.")
        ahora = ahora_utc()
        actuales = {r["partido_id"]: r for r in conn.execute(
            """SELECT qp.partido_id, qp.es_estelar, qp.orden, p.estado, p.inicio_utc, p.local, p.visitante
               FROM quiniela_partidos qp JOIN partidos p ON p.id=qp.partido_id WHERE qp.quiniela_id=?""", (qid,))}
        nuevos = list(dict.fromkeys(datos.partidos))
        if datos.estelar is not None and datos.estelar not in nuevos:
            raise HTTPException(422, "El partido estelar debe estar entre los partidos de la quiniela.")
        quitar = [pid for pid in actuales if pid not in nuevos]
        agregar = [pid for pid in nuevos if pid not in actuales]
        for pid in quitar:
            if _ya_empezo(actuales[pid], ahora):
                raise HTTPException(409, f"{actuales[pid]['local']} vs {actuales[pid]['visitante']} ya empezó: no se puede quitar.")
        filas_nuevas = conn.execute(f"SELECT * FROM partidos WHERE id IN ({','.join('?' * len(agregar))})", agregar).fetchall() if agregar else []
        if len(filas_nuevas) != len(agregar):
            raise HTTPException(422, "Algún partido no existe.")
        if any(_ya_empezo(p, ahora) for p in filas_nuevas):
            raise HTTPException(409, "Solo se pueden agregar partidos que no han empezado.")
        estelar_viejo = next((pid for pid, r in actuales.items() if r["es_estelar"]), None)
        cambia_estelar = datos.estelar != estelar_viejo
        cambia_desempate = (estelar_viejo is None) != (datos.estelar is None)
        if cambia_desempate and any(_ya_empezo(r, ahora) for r in actuales.values()):
            raise HTTPException(409, "La quiniela ya arrancó: el desempate ya no se puede activar ni quitar.")
        if cambia_estelar and datos.estelar is not None:
            if estelar_viejo is not None and _ya_empezo(actuales[estelar_viejo], ahora):
                raise HTTPException(409, "El partido estelar actual ya empezó: ya no se puede cambiar.")
            nuevo_p = actuales.get(datos.estelar) or next(p for p in filas_nuevas if p["id"] == datos.estelar)
            if _ya_empezo(nuevo_p, ahora):
                raise HTTPException(409, "El nuevo partido estelar ya empezó: elige uno que no haya empezado.")

        cambios = []
        nombre = datos.nombre.strip()
        if nombre != q["nombre"]:
            conn.execute("UPDATE quinielas SET nombre=? WHERE id=?", (nombre, qid))
            cambios.append(f"nombre: {nombre}")
        for pid in quitar:
            conn.execute("DELETE FROM pronosticos WHERE quiniela_id=? AND partido_id=?", (qid, pid))
            conn.execute("DELETE FROM quiniela_partidos WHERE quiniela_id=? AND partido_id=?", (qid, pid))
            cambios.append(f"se quitó {actuales[pid]['local']} vs {actuales[pid]['visitante']}")
        for p in filas_nuevas:
            conn.execute("INSERT INTO quiniela_partidos (quiniela_id, partido_id, es_estelar, orden) VALUES (?,?,0,0)", (qid, p["id"]))
            cambios.append(f"se agregó {p['local']} vs {p['visitante']}")
        if cambia_estelar:
            conn.execute("UPDATE quiniela_partidos SET es_estelar=0 WHERE quiniela_id=?", (qid,))
            conn.execute("DELETE FROM desempates WHERE quiniela_id=?", (qid,))
            if datos.estelar is None:
                cambios.append("se quitó el desempate con partido estelar (si empatan en puntos, comparten el lugar)")
            else:
                conn.execute("UPDATE quiniela_partidos SET es_estelar=1 WHERE quiniela_id=? AND partido_id=?", (qid, datos.estelar))
                e = conn.execute("SELECT local, visitante FROM partidos WHERE id=?", (datos.estelar,)).fetchone()
                cambios.append(f"nuevo partido estelar: {e[0]} vs {e[1]} (vuelve a poner tu marcador de desempate)")
        # Reordenar por hora de inicio
        for i, (pid,) in enumerate(conn.execute("""SELECT qp.partido_id FROM quiniela_partidos qp JOIN partidos p ON p.id=qp.partido_id
                                                   WHERE qp.quiniela_id=? ORDER BY p.inicio_utc, p.id""", (qid,)).fetchall()):
            conn.execute("UPDATE quiniela_partidos SET orden=? WHERE quiniela_id=? AND partido_id=?", (i, qid, pid))
        if cambios:
            texto = "; ".join(cambios)
            if quitar or agregar or cambia_estelar:
                conn.execute("UPDATE quinielas SET aviso=?, aviso_utc=? WHERE id=?", (texto[:400], a_iso(ahora), qid))
            _bitacora(conn, q["grupo_id"], u["id"], "editar_quiniela", qid, texto[:400])
            recalcular_quiniela(conn, qid)
        return {"ok": True, "cambios": cambios}

    @app.get("/api/quinielas/{qid}")
    def ver_quiniela(qid: int, conn=Depends(db), u=Depends(usuario)):
        q = _quiniela(conn, qid)
        rol = _exigir_miembro(conn, q["grupo_id"], u)
        g = conn.execute("SELECT nombre FROM grupos WHERE id=?", (q["grupo_id"],)).fetchone()
        ahora = ahora_utc()
        picks = {r[0]: r[1] for r in conn.execute(
            "SELECT partido_id, pick FROM pronosticos WHERE quiniela_id=? AND usuario_id=?", (qid, u["id"]))}
        partidos, estelar = [], None
        for r in conn.execute(
                """SELECT p.*, qp.es_estelar, c.nombre AS competicion_nombre FROM quiniela_partidos qp
                   JOIN partidos p ON p.id=qp.partido_id JOIN competiciones c ON c.codigo=p.competicion
                   WHERE qp.quiniela_id=? ORDER BY qp.orden""", (qid,)):
            d = dict(_partido_publico(r), competicion_nombre=r["competicion_nombre"], es_estelar=bool(r["es_estelar"]),
                     mi_pick=picks.get(r["id"]),
                     editable=q["estado"] != "cerrada" and puede_editar(dict(r), ahora),
                     anulado=r["estado"] in ANULADOS)
            partidos.append(d)
            if d["es_estelar"]:
                estelar = d
        des = conn.execute("SELECT goles_local, goles_visitante FROM desempates WHERE quiniela_id=? AND usuario_id=?",
                           (qid, u["id"])).fetchone()
        part = conn.execute("SELECT pagado FROM participaciones WHERE quiniela_id=? AND usuario_id=?",
                            (qid, u["id"])).fetchone()
        participa = part is not None
        es_adm = rol in ADMINS or bool(u["es_superadmin"])
        if not participa:
            for d in partidos:
                d["editable"] = False
        return {"id": qid, "nombre": q["nombre"], "tipo": q["tipo"], "estado": q["estado"], "participa": participa,
                "cuota_texto": q["cuota_texto"], "pozo": _pozo(conn, q, es_adm) if participa or es_adm else None,
                "aviso": q["aviso"], "aviso_utc": q["aviso_utc"],
                "grupo": {"id": q["grupo_id"], "nombre": g["nombre"]},
                "rol": rol, "es_admin": rol in ADMINS or bool(u["es_superadmin"]),
                "partidos": partidos, "llenos": len([p for p in partidos if p["mi_pick"]]),
                "mi_desempate": dict(des) if des else None,
                "desempate_editable": bool(participa and estelar and estelar["editable"]),
                "pagado": bool(part and part[0]), "ahora_utc": a_iso(ahora)}

    @app.put("/api/quinielas/{qid}/cuota")
    def cambiar_cuota(qid: int, datos: Cuota, conn=Depends(db), u=Depends(usuario)):
        q = _quiniela(conn, qid)
        _exigir_admin(conn, q["grupo_id"], u)
        conn.execute("UPDATE quinielas SET cuota=?, mostrar_pozo=? WHERE id=?",
                     (datos.cuota or None, int(datos.mostrar_pozo), qid))
        _bitacora(conn, q["grupo_id"], u["id"], "cambiar_cuota", qid, str(datos.cuota or ""))
        return {"ok": True}

    @app.delete("/api/quinielas/{qid}")
    def borrar_quiniela(qid: int, conn=Depends(db), u=Depends(usuario)):
        q = _quiniela(conn, qid)
        if _rol(conn, q["grupo_id"], u) != "dueno" and not u["es_superadmin"]:
            raise HTTPException(403, "Solo el dueño del grupo puede borrar quinielas.")
        conn.execute("DELETE FROM quinielas WHERE id=?", (qid,))
        _bitacora(conn, q["grupo_id"], u["id"], "borrar_quiniela", qid, q["nombre"])
        return {"ok": True}

    @app.put("/api/quinielas/{qid}/picks")
    def guardar_pick(qid: int, datos: Pick, conn=Depends(db), u=Depends(usuario)):
        q = _quiniela(conn, qid)
        if _rol(conn, q["grupo_id"], u) is None:
            raise HTTPException(403, "No eres parte de este grupo.")
        p = conn.execute("""SELECT p.* FROM quiniela_partidos qp JOIN partidos p ON p.id=qp.partido_id
                            WHERE qp.quiniela_id=? AND qp.partido_id=?""", (qid, datos.partido_id)).fetchone()
        if not p:
            raise HTTPException(404, "Ese partido no es de esta quiniela.")
        if not _participa(conn, qid, u["id"]):
            raise HTTPException(403, "No participas en esta jornada. ¡Nos vemos en la siguiente!")
        if q["estado"] == "cerrada" or not puede_editar(dict(p), ahora_utc()):
            raise HTTPException(409, "Este partido ya empezó: tu pick quedó cerrado.")
        previo = conn.execute("SELECT pick FROM pronosticos WHERE quiniela_id=? AND usuario_id=? AND partido_id=?",
                              (qid, u["id"], datos.partido_id)).fetchone()
        previo = previo[0] if previo else None
        if previo == datos.pick:
            return {"ok": True}
        conn.execute("INSERT INTO historial_picks (quiniela_id, usuario_id, partido_id, antes, despues) VALUES (?,?,?,?,?)",
                     (qid, u["id"], datos.partido_id, previo, datos.pick))
        if datos.pick is None:
            conn.execute("DELETE FROM pronosticos WHERE quiniela_id=? AND usuario_id=? AND partido_id=?",
                         (qid, u["id"], datos.partido_id))
        else:
            conn.execute("""INSERT INTO pronosticos (quiniela_id, usuario_id, partido_id, pick) VALUES (?,?,?,?)
                            ON CONFLICT(quiniela_id, usuario_id, partido_id)
                            DO UPDATE SET pick=excluded.pick, actualizado_utc=strftime('%Y-%m-%dT%H:%M:%SZ','now')""",
                         (qid, u["id"], datos.partido_id, datos.pick))
        return {"ok": True}

    @app.put("/api/quinielas/{qid}/desempate")
    def guardar_desempate(qid: int, datos: Desempate, conn=Depends(db), u=Depends(usuario)):
        q = _quiniela(conn, qid)
        if _rol(conn, q["grupo_id"], u) is None:
            raise HTTPException(403, "No eres parte de este grupo.")
        p = conn.execute("""SELECT p.* FROM quiniela_partidos qp JOIN partidos p ON p.id=qp.partido_id
                            WHERE qp.quiniela_id=? AND qp.es_estelar=1""", (qid,)).fetchone()
        if not p or q["estado"] == "cerrada" or not puede_editar(dict(p), ahora_utc()):
            raise HTTPException(409, "El partido estelar ya empezó: el marcador quedó cerrado.")
        if not _participa(conn, qid, u["id"]):
            raise HTTPException(403, "No participas en esta jornada. ¡Nos vemos en la siguiente!")
        conn.execute("""INSERT INTO desempates (quiniela_id, usuario_id, goles_local, goles_visitante) VALUES (?,?,?,?)
                        ON CONFLICT(quiniela_id, usuario_id) DO UPDATE SET goles_local=excluded.goles_local,
                        goles_visitante=excluded.goles_visitante, actualizado_utc=strftime('%Y-%m-%dT%H:%M:%SZ','now')""",
                     (qid, u["id"], datos.goles_local, datos.goles_visitante))
        return {"ok": True}

    @app.get("/api/quinielas/{qid}/tabla")
    def tabla(qid: int, conn=Depends(db), u=Depends(usuario)):
        q = _quiniela(conn, qid)
        _exigir_miembro(conn, q["grupo_id"], u)
        n_part = conn.execute("SELECT COUNT(*) FROM participaciones WHERE quiniela_id=?", (qid,)).fetchone()[0]
        n_pos = conn.execute("SELECT COUNT(*) FROM posiciones WHERE quiniela_id=?", (qid,)).fetchone()[0]
        if n_part != n_pos:
            recalcular_quiniela(conn, qid)
        filas = [dict(r, es_yo=r["usuario_id"] == u["id"]) for r in conn.execute(
            """SELECT po.usuario_id, u.nombre, po.posicion, po.posicion_anterior, po.puntos, po.exacto_estelar,
                      po.distancia, po.provisional, pa.pagado
               FROM posiciones po JOIN usuarios u ON u.id=po.usuario_id
               LEFT JOIN participaciones pa ON pa.quiniela_id=po.quiniela_id AND pa.usuario_id=po.usuario_id
               WHERE po.quiniela_id=? ORDER BY po.posicion, u.nombre""", (qid,))]
        partidos = [dict(r) for r in conn.execute(
            """SELECT p.id, p.estado, p.goles_local_90, p.goles_visitante_90, qp.es_estelar FROM quiniela_partidos qp
               JOIN partidos p ON p.id=qp.partido_id WHERE qp.quiniela_id=?""", (qid,))]
        estados = [p["estado"] for p in partidos]
        # Para leer mejor la tabla (5/12/2026): puntos que van sumando en vivo y hasta cuántos puede llegar cada quien.
        def res(p):
            gl, gv = p["goles_local_90"], p["goles_visitante_90"]
            return None if gl is None or gv is None else ("L" if gl > gv else "V" if gv > gl else "E")
        vivos = {p["id"]: res(p) for p in partidos if p["estado"] == "en_juego"}
        abiertos = {p["id"] for p in partidos if p["estado"] not in ANULADOS and p["estado"] != "final"}
        picks: dict = {}
        for r in conn.execute("SELECT usuario_id, partido_id, pick FROM pronosticos WHERE quiniela_id=?", (qid,)):
            picks.setdefault(r[0], {})[r[1]] = r[2]
        for f in filas:
            mp = picks.get(f["usuario_id"], {})
            f["en_vivo"] = sum(1 for pid, r in vivos.items() if r and mp.get(pid) == r)
            f["maximo"] = f["puntos"] - f["en_vivo"] + sum(1 for pid in abiertos if mp.get(pid))
        es_admin = _rol(conn, q["grupo_id"], u) in ADMINS or bool(u["es_superadmin"])
        ve_pozo = es_admin or _participa(conn, qid, u["id"])
        return {"quiniela": {"id": qid, "nombre": q["nombre"], "estado": q["estado"]},
                "pozo": _pozo(conn, q, es_admin) if ve_pozo else None,
                "con_desempate": any(p["es_estelar"] for p in partidos),
                "terminados": sum(e == "final" for e in estados), "en_juego": sum(e == "en_juego" for e in estados),
                "total": len(estados), "provisional": any(f["provisional"] for f in filas) if filas else True,
                "filas": filas}

    @app.get("/api/quinielas/{qid}/personas/{uid}")
    def picks_de_persona(qid: int, uid: int, conn=Depends(db), u=Depends(usuario)):
        """Picks de un participante, solo de los partidos que ya empezaron (regla: nada antes del pitazo)."""
        q = _quiniela(conn, qid)
        _exigir_miembro(conn, q["grupo_id"], u)
        per = conn.execute("""SELECT u.id, u.nombre FROM participaciones pa JOIN usuarios u ON u.id=pa.usuario_id
                              WHERE pa.quiniela_id=? AND pa.usuario_id=?""", (qid, uid)).fetchone()
        if not per:
            raise HTTPException(404, "Esa persona no participa en esta quiniela.")
        ahora = ahora_utc()
        mios = {r[0]: r[1] for r in conn.execute(
            "SELECT partido_id, pick FROM pronosticos WHERE quiniela_id=? AND usuario_id=?", (qid, uid))}
        lista, ocultos, estelar = [], 0, None
        for p in conn.execute("""SELECT p.*, qp.es_estelar FROM quiniela_partidos qp JOIN partidos p ON p.id=qp.partido_id
                                 WHERE qp.quiniela_id=? ORDER BY p.inicio_utc, p.id""", (qid,)):
            if not _ya_empezo(p, ahora):
                ocultos += 1
                continue
            lista.append(dict(_partido_publico(p), es_estelar=bool(p["es_estelar"]), pick=mios.get(p["id"]),
                              anulado=p["estado"] in ANULADOS))
            if p["es_estelar"]:
                d = conn.execute("SELECT goles_local, goles_visitante FROM desempates WHERE quiniela_id=? AND usuario_id=?",
                                 (qid, uid)).fetchone()
                estelar = {"goles_local": d[0], "goles_visitante": d[1]} if d else None
        pos = conn.execute("SELECT posicion, puntos FROM posiciones WHERE quiniela_id=? AND usuario_id=?",
                           (qid, uid)).fetchone()
        return {"usuario_id": per["id"], "nombre": per["nombre"], "es_yo": per["id"] == u["id"],
                "posicion": pos[0] if pos else None, "puntos": pos[1] if pos else 0,
                "partidos": lista, "por_revelar": ocultos, "desempate": estelar}

    @app.get("/api/quinielas/{qid}/partidos/{pid}")
    def picks_de_partido(qid: int, pid: int, conn=Depends(db), u=Depends(usuario)):
        q = _quiniela(conn, qid)
        _exigir_miembro(conn, q["grupo_id"], u)
        p = conn.execute("""SELECT p.*, qp.es_estelar, c.nombre AS competicion_nombre FROM quiniela_partidos qp
                            JOIN partidos p ON p.id=qp.partido_id JOIN competiciones c ON c.codigo=p.competicion
                            WHERE qp.quiniela_id=? AND qp.partido_id=?""", (qid, pid)).fetchone()
        if not p:
            raise HTTPException(404, "Ese partido no es de esta quiniela.")
        mio = conn.execute("SELECT pick FROM pronosticos WHERE quiniela_id=? AND usuario_id=? AND partido_id=?",
                           (qid, u["id"], pid)).fetchone()
        base = dict(_partido_publico(p), competicion_nombre=p["competicion_nombre"], es_estelar=bool(p["es_estelar"]),
                    mi_pick=mio[0] if mio else None)
        if not _ya_empezo(p, ahora_utc()):
            # Regla: nadie (ni admins) ve picks ajenos antes del pitazo.
            return dict(base, revelado=False)
        picks = [dict(r) for r in conn.execute(
            """SELECT u.id AS usuario_id, u.nombre, pr.pick FROM participaciones pa JOIN usuarios u ON u.id=pa.usuario_id
               LEFT JOIN pronosticos pr ON pr.quiniela_id=pa.quiniela_id AND pr.usuario_id=pa.usuario_id AND pr.partido_id=?
               WHERE pa.quiniela_id=? ORDER BY u.nombre""", (pid, qid))]
        conteo = {k: sum(1 for x in picks if x["pick"] == k) for k in ("L", "E", "V")}
        extra = {}
        if _rol(conn, q["grupo_id"], u) in ADMINS or u["es_superadmin"]:
            # Solo admins y ya después del pitazo: quién puso, cambió o quitó su pick y a qué hora.
            extra["historial"] = [dict(r) for r in conn.execute(
                """SELECT u.nombre, h.antes, h.despues, h.cuando_utc FROM historial_picks h JOIN usuarios u ON u.id=h.usuario_id
                   WHERE h.quiniela_id=? AND h.partido_id=? ORDER BY h.cuando_utc, h.id""", (qid, pid))]
        return dict(base, revelado=True, conteo=conteo, sin_pick=sum(1 for x in picks if not x["pick"]), picks=picks, **extra)

    @app.get("/api/quinielas/{qid}/pagos")
    def pagos(qid: int, conn=Depends(db), u=Depends(usuario)):
        q = _quiniela(conn, qid)
        _exigir_admin(conn, q["grupo_id"], u)
        return [dict(r) for r in conn.execute(
            """SELECT u.id AS usuario_id, u.nombre, pa.pagado FROM participaciones pa JOIN usuarios u ON u.id=pa.usuario_id
               WHERE pa.quiniela_id=? ORDER BY pa.pagado, u.nombre""", (qid,))]

    @app.put("/api/quinielas/{qid}/pagos/{uid}")
    def marcar_pago(qid: int, uid: int, datos: Pago, conn=Depends(db), u=Depends(usuario)):
        q = _quiniela(conn, qid)
        _exigir_admin(conn, q["grupo_id"], u)
        cur = conn.execute("UPDATE participaciones SET pagado=? WHERE quiniela_id=? AND usuario_id=?",
                           (int(datos.pagado), qid, uid))
        if cur.rowcount == 0:
            raise HTTPException(404, "Esa persona no participa en esta quiniela.")
        _bitacora(conn, q["grupo_id"], u["id"], "pago" if datos.pagado else "pago_pendiente", uid, str(qid))
        return {"ok": True}

    @app.put("/api/quinielas/{qid}/pagos")
    def marcar_todos(qid: int, datos: Pago, conn=Depends(db), u=Depends(usuario)):
        q = _quiniela(conn, qid)
        _exigir_admin(conn, q["grupo_id"], u)
        conn.execute("UPDATE participaciones SET pagado=? WHERE quiniela_id=?", (int(datos.pagado), qid))
        _bitacora(conn, q["grupo_id"], u["id"], "pago_todos", None, str(qid))
        return {"ok": True}

    # ---------- en vivo (Server-Sent Events)

    @app.get("/api/quinielas/{qid}/eventos")
    async def eventos(qid: int, request: Request, token: str = Query(...)):
        conn = conectar(request.app.state.ruta_db)
        try:
            u = _usuario_por_token(conn, token)
            if u is None:
                raise HTTPException(401, "Sesión no válida.")
            q = _quiniela(conn, qid)
            _exigir_miembro(conn, q["grupo_id"], u)
        finally:
            conn.close()

        def firma():
            c = conectar(request.app.state.ruta_db)
            try:
                r = c.execute("""SELECT (SELECT MAX(actualizado_utc) FROM posiciones WHERE quiniela_id=?),
                                        (SELECT MAX(p.actualizado_utc) FROM quiniela_partidos qp
                                         JOIN partidos p ON p.id=qp.partido_id WHERE qp.quiniela_id=?)""",
                              (qid, qid)).fetchone()
                return f"{r[0]}|{r[1]}"
            finally:
                c.close()

        async def flujo():
            ultima = firma()
            yield "retry: 5000\n\n"
            for i in range(600):  # ~30 min; el navegador se reconecta solo
                if await request.is_disconnected():
                    break
                await asyncio.sleep(3)
                actual = firma()
                if actual != ultima:
                    ultima = actual
                    yield "event: actualizacion\ndata: {}\n\n"
                elif i % 5 == 4:
                    yield ": ping\n\n"

        return StreamingResponse(flujo(), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    # ---------- súper admin

    def _exigir_super(u):
        if not u["es_superadmin"]:
            raise HTTPException(403, "Solo el administrador de QuiniPro.")

    @app.post("/api/super/codigos")
    def crear_codigo(datos: NuevoCodigo, conn=Depends(db), u=Depends(usuario)):
        _exigir_super(u)
        codigo = nuevo_codigo()
        conn.execute("INSERT INTO codigos_grupo (codigo, nota) VALUES (?,?)", (codigo, datos.nota))
        return {"codigo": codigo}

    @app.get("/api/super/codigos")
    def listar_codigos(conn=Depends(db), u=Depends(usuario)):
        _exigir_super(u)
        # Los enlaces usados solo se muestran mientras exista un grupo de esa persona
        # (así no quedan enlaces de grupos que ya se borraron).
        return [dict(r) for r in conn.execute(
            """SELECT c.codigo, c.nota, c.creado_utc, c.usado_utc, us.nombre AS usado_por FROM codigos_grupo c
               LEFT JOIN usuarios us ON us.id=c.usado_por
               WHERE c.usado_por IS NULL OR EXISTS (SELECT 1 FROM grupos g WHERE g.creado_por=c.usado_por)
               ORDER BY c.creado_utc DESC""")]

    @app.delete("/api/super/codigos/{codigo}")
    def cancelar_codigo(codigo: str, conn=Depends(db), u=Depends(usuario)):
        _exigir_super(u)
        cur = conn.execute("DELETE FROM codigos_grupo WHERE codigo=? AND usado_por IS NULL", (codigo.strip().upper(),))
        if cur.rowcount == 0:
            raise HTTPException(404, "Ese enlace no existe o ya se usó.")
        return {"ok": True}

    @app.get("/api/super/revisar")
    def por_revisar(conn=Depends(db), u=Depends(usuario)):
        _exigir_super(u)
        return [dict(_partido_publico(r), competicion_nombre=r["competicion_nombre"]) for r in conn.execute(
            """SELECT p.*, c.nombre AS competicion_nombre FROM partidos p JOIN competiciones c ON c.codigo=p.competicion
               WHERE p.revisar=1 ORDER BY p.inicio_utc DESC""")]

    @app.get("/api/super/grupos")
    def todos_los_grupos(conn=Depends(db), u=Depends(usuario)):
        _exigir_super(u)
        return [dict(r) for r in conn.execute(
            """SELECT g.id, g.nombre, g.creado_utc, COUNT(m.usuario_id) AS miembros,
                      (SELECT us.nombre FROM miembros d JOIN usuarios us ON us.id=d.usuario_id
                       WHERE d.grupo_id=g.id AND d.rol='dueno') AS dueno
               FROM grupos g LEFT JOIN miembros m ON m.grupo_id=g.id GROUP BY g.id ORDER BY g.id DESC""")]

    @app.post("/api/latido")
    def latido(u=Depends(usuario)):
        """La app abierta avisa cada minuto que sigue ahí (para "En línea" del súper admin)."""
        return {"ok": True}

    @app.get("/api/super/resumen")
    def resumen_super(conn=Depends(db), u=Depends(usuario)):
        _exigir_super(u)
        ahora = ahora_utc()
        hace = lambda **kw: a_iso(ahora - timedelta(**kw))
        q = lambda sql, *a: conn.execute(sql, a).fetchone()[0]
        base = "FROM usuarios WHERE es_superadmin=0 AND EXISTS (SELECT 1 FROM miembros m WHERE m.usuario_id=usuarios.id)"
        return {"grupos": q("SELECT COUNT(*) FROM grupos"),
                "usuarios": q(f"SELECT COUNT(*) {base}"),
                "con_app": q(f"SELECT COUNT(*) {base} AND app_instalada_utc IS NOT NULL"),
                "en_linea": q(f"SELECT COUNT(*) {base} AND ultimo_acceso_utc >= ?", hace(minutes=3)),
                "hoy": q(f"SELECT COUNT(*) {base} AND ultimo_acceso_utc >= ?", hace(hours=24)),
                "semana": q(f"SELECT COUNT(*) {base} AND ultimo_acceso_utc >= ?", hace(days=7))}

    @app.get("/api/super/grupos/{gid}/seguimiento")
    def seguimiento_grupo(gid: int, conn=Depends(db), u=Depends(usuario)):
        """Quién ya llenó, quién está en línea y quién tiene la app instalada. Solo súper admin.
        Solo cuenta picks (nunca dice cuáles), así que no rompe la regla del pitazo."""
        _exigir_super(u)
        g = conn.execute("SELECT id, nombre FROM grupos WHERE id=?", (gid,)).fetchone()
        if not g:
            raise HTTPException(404, "Ese grupo no existe.")
        ahora = ahora_utc()
        miembros = [dict(r) for r in conn.execute(
            """SELECT us.id, us.nombre, m.rol, us.ultimo_acceso_utc, us.app_instalada_utc FROM miembros m
               JOIN usuarios us ON us.id=m.usuario_id WHERE m.grupo_id=? ORDER BY us.nombre COLLATE NOCASE""", (gid,))]
        en_linea = a_iso(ahora - timedelta(minutes=3))
        for m in miembros:
            m["en_linea"] = bool(m["ultimo_acceso_utc"] and m["ultimo_acceso_utc"] >= en_linea)
        quinielas = []
        for q in conn.execute("SELECT id, nombre, estado FROM quinielas WHERE grupo_id=? AND estado!='cerrada' ORDER BY id DESC", (gid,)):
            ps = conn.execute("""SELECT p.id, p.inicio_utc, p.estado, qp.es_estelar FROM quiniela_partidos qp
                                 JOIN partidos p ON p.id=qp.partido_id WHERE qp.quiniela_id=?""", (q["id"],)).fetchall()
            abiertos = [p for p in ps if not _ya_empezo(p, ahora)]
            tiene_estelar = any(p["es_estelar"] for p in ps)
            gente = []
            for r in conn.execute(
                    """SELECT us.id, us.nombre,
                              (SELECT COUNT(*) FROM pronosticos pr WHERE pr.quiniela_id=pa.quiniela_id AND pr.usuario_id=us.id) AS picks,
                              EXISTS (SELECT 1 FROM desempates d WHERE d.quiniela_id=pa.quiniela_id AND d.usuario_id=us.id) AS desempate
                       FROM participaciones pa JOIN usuarios us ON us.id=pa.usuario_id
                       WHERE pa.quiniela_id=? ORDER BY us.nombre COLLATE NOCASE""", (q["id"],)):
                d = dict(r)
                d["faltan"] = len(ps) - d["picks"]
                d["falta_desempate"] = tiene_estelar and not d["desempate"]
                d["completa"] = d["faltan"] == 0 and not d["falta_desempate"]
                gente.append(d)
            quinielas.append({"id": q["id"], "nombre": q["nombre"], "estado": q["estado"], "partidos": len(ps),
                              "con_desempate": tiene_estelar,
                              "cierra_utc": min((p["inicio_utc"] for p in abiertos), default=None),
                              "participantes": gente})
        return {"grupo": dict(g), "miembros": miembros, "quinielas": quinielas}

    @app.put("/api/super/partidos/{pid}")
    def corregir_partido(pid: int, datos: Correccion, conn=Depends(db), u=Depends(usuario)):
        _exigir_super(u)
        if not conn.execute("SELECT 1 FROM partidos WHERE id=?", (pid,)).fetchone():
            raise HTTPException(404, "Ese partido no existe.")
        if datos.estado == "final" and (datos.goles_local_90 is None or datos.goles_visitante_90 is None):
            raise HTTPException(422, "Para un partido final captura el marcador a 90'.")
        gl, gv = (datos.goles_local_90, datos.goles_visitante_90) if datos.estado == "final" else (None, None)
        conn.execute("""UPDATE partidos SET estado=?, goles_local_90=?, goles_visitante_90=?,
                        goles_local=COALESCE(goles_local, ?), goles_visitante=COALESCE(goles_visitante, ?),
                        revisar=0, manual=1, fuente='manual', minuto=NULL, actualizado_utc=? WHERE id=?""",
                     (datos.estado, gl, gv, gl, gv, a_iso(ahora_utc()), pid))
        afectadas = [r[0] for r in conn.execute(
            "SELECT DISTINCT quiniela_id FROM quiniela_partidos WHERE partido_id=?", (pid,))]
        for qid in afectadas:
            recalcular_quiniela(conn, qid)
        _bitacora(conn, None, u["id"], "corregir_partido", pid, f"{datos.estado} {gl}-{gv}")
        return {"ok": True, "quinielas_recalculadas": len(afectadas)}


app = crear_app()
