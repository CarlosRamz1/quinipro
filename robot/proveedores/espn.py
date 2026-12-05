"""Adaptador ESPN: JSON público de marcadores, gratis y sin llave (no oficial).

URL: https://site.api.espn.com/apis/site/v2/sports/soccer/<codigo>/scoreboard[?dates=AAAAMMDD]
"""
from __future__ import annotations

import json
import logging
import socket
import threading
import time
import urllib.error
import urllib.request
from datetime import date, timedelta

from . import ErrorFuente
from ..tiempo import a_iso, de_iso

BASE = "https://site.api.espn.com/apis/site/v2/sports/soccer/{codigo}/scoreboard"
# Ojo: ESPN responde 403 si el User-Agent contiene "Bot".
# 2/12/2026: desde el VPS, ESPN empezó a responder 403 a "quiniela/1.0"; se usa un navegador común.
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "es-MX,es;q=0.9,en;q=0.8",
}

log = logging.getLogger(__name__)

# Si ESPN bloquea la ruta normal (403), se prueban otras: forzar IPv4 y el otro servidor de ESPN.
# La primera que funcione se recuerda para las siguientes consultas.
HOST_ALT = "site.web.api.espn.com"
_RUTAS = [("normal", False, None), ("ipv4", True, None), ("alterno", False, HOST_ALT), ("alterno-ipv4", True, HOST_ALT)]
_ruta_buena: list = []
_candado_ipv4 = threading.Lock()


PAUSA = 0.5  # segundos mínimos entre consultas, para no hacer ráfagas
_ultima_consulta = [0.0]
_candado_pausa = threading.Lock()


def _esperar_turno():
    with _candado_pausa:
        falta = _ultima_consulta[0] + PAUSA - time.monotonic()
        if falta > 0:
            time.sleep(falta)
        _ultima_consulta[0] = time.monotonic()


def _abrir(url: str, timeout: int) -> dict:
    orden = _ruta_buena + [r for r in _RUTAS if r not in _ruta_buena]
    ultimo = None
    for ruta in orden:
        nombre, ipv4, host = ruta
        u = url.replace("site.api.espn.com", host) if host else url
        if host:
            # 5/12/2026: el servidor alterno puede dar una copia vieja guardada en caché; pedimos una fresca.
            u += ("&" if "?" in u else "?") + f"_={int(time.time() // 30)}"
        req = urllib.request.Request(u, headers=HEADERS)
        _esperar_turno()
        try:
            if ipv4:
                with _candado_ipv4:
                    original = socket.getaddrinfo
                    socket.getaddrinfo = lambda h, *a, **k: original(h, a[0] if a else k.get("port"), socket.AF_INET,
                                                                     *a[2:] if len(a) > 2 else ())
                    try:
                        with urllib.request.urlopen(req, timeout=timeout) as r:
                            data = json.load(r)
                    finally:
                        socket.getaddrinfo = original
            else:
                with urllib.request.urlopen(req, timeout=timeout) as r:
                    data = json.load(r)
            if _ruta_buena != [ruta]:
                if nombre != "normal":
                    log.warning("ESPN respondió por la ruta '%s'", nombre)
                _ruta_buena[:] = [ruta]
            return data
        except urllib.error.HTTPError as e:
            ultimo = e
            if e.code != 403:
                raise
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            ultimo = e
    raise ultimo


_ANULADOS = {
    "STATUS_POSTPONED": "pospuesto",
    # STATUS_DELAYED (pitazo retrasado) NO anula: el partido sigue "programado" (5/12/2026).
    "STATUS_SUSPENDED": "suspendido",
    "STATUS_ABANDONED": "suspendido",
    "STATUS_CANCELED": "cancelado",
    "STATUS_CANCELLED": "cancelado",
}


def descargar(codigo: str, dia: date | None = None, timeout: int = 15) -> dict:
    url = BASE.format(codigo=codigo)
    if dia:
        url += f"?dates={dia:%Y%m%d}"
    try:
        return _abrir(url, timeout)
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        raise ErrorFuente(f"ESPN {codigo} {dia or 'hoy'}: {e}") from e


def info_liga(data: dict) -> dict:
    """Nombre, temporada, fase y (si ESPN lo da por día) los días con partidos."""
    ligas = data.get("leagues") or []
    if not ligas:
        return {}
    lg = ligas[0]
    season = lg.get("season") or {}
    cal = lg.get("calendar") or []
    dias = None
    if lg.get("calendarType") == "day" and cal and isinstance(cal[0], str):
        dias = sorted({date.fromisoformat(x[:10]) for x in cal})
    return {
        "nombre": lg.get("name"),
        "temporada": season.get("displayName"),
        "fase": (season.get("type") or {}).get("name"),
        "dias_con_partidos": dias,  # None = ESPN no lo da por día; hay que revisar cada día
    }


def _int(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def _goles_90(competidor: dict):
    """Suma de los dos primeros periodos (90'). None si no hay desglose."""
    ls = competidor.get("linescores") or []
    if len(ls) < 2:
        return None
    vals = [_int(x.get("value", x.get("displayValue"))) for x in ls[:2]]
    return None if None in vals else sum(vals)


RESUMEN = "https://site.api.espn.com/apis/site/v2/sports/soccer/{codigo}/summary?event={id}"


def descargar_resumen(codigo: str, id_evento: str, timeout: int = 15) -> dict:
    try:
        return _abrir(RESUMEN.format(codigo=codigo, id=id_evento), timeout)
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        raise ErrorFuente(f"ESPN resumen {codigo}/{id_evento}: {e}") from e


def completar_90(p: dict, resumidor=descargar_resumen) -> dict:
    """El scoreboard no trae goles por tiempo. Si el partido se fue a prórroga,
    el resumen del partido sí los trae: de ahí sacamos el marcador a 90'."""
    if not p["revisar"] or p["estado"] != "final" or resumidor is None:
        return p
    try:
        res = resumidor(p["competicion"], p["id_espn"])
        comps = (((res.get("header") or {}).get("competitions") or [{}])[0]).get("competitors") or []
        lados = {c.get("homeAway"): c for c in comps}
        gl90, gv90 = _goles_90(lados.get("home", {})), _goles_90(lados.get("away", {}))
        if gl90 is not None and gv90 is not None:
            p.update(goles_local_90=gl90, goles_visitante_90=gv90, revisar=False)
    except ErrorFuente:
        pass  # se queda "por revisar"
    return p


def normalizar_evento(ev: dict, codigo: str) -> dict:
    comp = (ev.get("competitions") or [{}])[0]
    st = ev.get("status") or comp.get("status") or {}
    tipo = st.get("type") or {}
    nombre_st = tipo.get("name", "")
    state = tipo.get("state", "pre")
    periodo = _int(st.get("period")) or 0

    lados = {c.get("homeAway"): c for c in comp.get("competitors", [])}
    loc, vis = lados.get("home", {}), lados.get("away", {})
    tl, tv = loc.get("team") or {}, vis.get("team") or {}

    if nombre_st in _ANULADOS:
        estado = _ANULADOS[nombre_st]
    elif state == "in":
        estado = "en_juego"
    elif state == "post":
        estado = "final"
    else:
        estado = "programado"

    gl = gv = gl90 = gv90 = None
    revisar = False
    if estado in ("en_juego", "final"):
        gl, gv = _int(loc.get("score")), _int(vis.get("score"))
        hubo_extra = periodo > 2 or any(k in nombre_st for k in ("AET", "PEN", "EXTRA", "SHOOTOUT"))
        if hubo_extra:
            gl90, gv90 = _goles_90(loc), _goles_90(vis)
            if estado == "final" and (gl90 is None or gv90 is None):
                revisar = True
        else:
            gl90, gv90 = gl, gv
        if estado == "final" and (gl is None or gv is None):
            revisar = True

    minuto = None
    if estado == "en_juego":
        minuto = tipo.get("shortDetail") or st.get("displayClock")

    return {
        "competicion": codigo,
        "id_espn": str(ev.get("id")),
        "fuente": "espn",
        "inicio_utc": a_iso(de_iso(ev.get("date") or comp.get("date"))),
        "local": tl.get("displayName") or tl.get("name") or "?",
        "visitante": tv.get("displayName") or tv.get("name") or "?",
        "local_abrev": tl.get("abbreviation"),
        "visitante_abrev": tv.get("abbreviation"),
        "local_logo": tl.get("logo"),
        "visitante_logo": tv.get("logo"),
        "estado": estado,
        "minuto": minuto,
        "goles_local": gl,
        "goles_visitante": gv,
        "goles_local_90": gl90,
        "goles_visitante_90": gv90,
        "revisar": revisar,
    }


def partidos_de(data: dict, codigo: str, resumidor=None) -> list[dict]:
    return [completar_90(normalizar_evento(ev, codigo), resumidor) for ev in data.get("events") or []]


_AVANCE = {"en_juego": 1, "final": 2}


def _avance(p: dict):
    return (_AVANCE.get(p["estado"], 0), (p.get("goles_local") or 0) + (p.get("goles_visitante") or 0))


def juntar(partidos: list) -> list:
    """El mismo partido llega en varias consultas (hoy y por fecha) y alguna puede venir atrasada.
    Se queda la versión más avanzada; si empatan, la primera (5/12/2026: una copia vieja con
    "Delayed" pisaba el marcador en vivo)."""
    vistos: dict = {}
    for p in partidos:
        clave = p.get("id_espn") or id(p)
        if clave not in vistos or _avance(p) > _avance(vistos[clave]):
            vistos[clave] = p
    return list(vistos.values())


def partidos_en_rango(codigo: str, desde: date, hasta: date, descargador=descargar,
                      resumidor=descargar_resumen):
    """Regresa (info_liga, partidos) entre dos fechas, consultando solo días con partidos."""
    base = descargador(codigo, None)
    info = info_liga(base)
    todos = list(partidos_de(base, codigo, resumidor))

    dias = [desde + timedelta(days=i) for i in range((hasta - desde).days + 1)]
    if info.get("dias_con_partidos") is not None:
        con_partido = set(info["dias_con_partidos"])
        dias = [d for d in dias if d in con_partido]
    for d in dias:
        todos += partidos_de(descargador(codigo, d), codigo, resumidor)

    return info, sorted(juntar(todos), key=lambda p: p["inicio_utc"])
