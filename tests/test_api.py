"""Pruebas de la API (sin internet).  python -m unittest -v"""
import os
import tempfile
import unittest
from datetime import timedelta

_tmp = tempfile.mkdtemp()
os.environ.setdefault("QUINIELA_DB", os.path.join(_tmp, "import.db"))

from fastapi.testclient import TestClient  # noqa: E402

from app import admin  # noqa: E402
from app.main import crear_app  # noqa: E402
from robot.db import conectar, guardar_partido, recalcular_quiniela  # noqa: E402
from robot.tiempo import a_iso, ahora_utc  # noqa: E402


def _partido(n, horas, estado="programado", gl=None, gv=None):
    return {"competicion": "mex.1", "id_espn": f"t{n}", "fuente": "espn",
            "inicio_utc": a_iso(ahora_utc() + timedelta(hours=horas)), "local": f"Local {n}", "visitante": f"Visita {n}",
            "local_abrev": "LOC", "visitante_abrev": "VIS", "local_logo": None, "visitante_logo": None,
            "estado": estado, "minuto": None, "goles_local": gl, "goles_visitante": gv,
            "goles_local_90": gl, "goles_visitante_90": gv, "revisar": False}


class TestFlujoCompleto(unittest.TestCase):
    def setUp(self):
        import app.main as _m
        _m._intentos_canje.clear()
        self.ruta = os.path.join(tempfile.mkdtemp(), "q.db")
        self.app = crear_app(self.ruta)
        self.c = TestClient(self.app)
        self.conn = conectar(self.ruta)
        self.sup_id, self.sup_tok = admin.crear_super(self.conn, "Admin")
        self.pids = [guardar_partido(self.conn, _partido(i, 24 + i))[0] for i in range(4)]
        self.conn.commit()

    def tearDown(self):
        self.conn.close()

    def h(self, tok):
        return {"Authorization": f"Bearer {tok}"}

    def _grupo_con_quiniela(self):
        codigo = admin.crear_codigo(self.conn, "prueba")
        r = self.c.post("/api/grupos", json={"codigo": codigo, "nombre": "Los Compas", "tu_nombre": "Ana López"})
        self.assertEqual(r.status_code, 200, r.text)
        dueno = r.json()["token"]
        gid = r.json()["id"]
        r = self.c.post(f"/api/grupos/{gid}/quinielas", headers=self.h(dueno),
                        json={"nombre": "Fin de semana", "partidos": self.pids, "estelar": self.pids[0]})
        self.assertEqual(r.status_code, 200, r.text)
        return gid, r.json()["id"], dueno

    def test_crear_grupo_requiere_codigo(self):
        r = self.c.post("/api/grupos", json={"nombre": "Grupo X", "tu_nombre": "Pepe"})
        self.assertEqual(r.status_code, 403)
        r = self.c.post("/api/grupos", json={"nombre": "Grupo del jefe"}, headers=self.h(self.sup_tok))
        self.assertEqual(r.status_code, 200)  # el súper admin no necesita código

    def test_codigo_de_un_solo_uso(self):
        codigo = admin.crear_codigo(self.conn, None)
        self.assertEqual(self.c.post("/api/grupos", json={"codigo": codigo, "nombre": "A", "tu_nombre": "Uno"}).status_code, 422)
        self.assertEqual(self.c.post("/api/grupos", json={"codigo": codigo, "nombre": "Grupo A", "tu_nombre": "Uno"}).status_code, 200)
        self.assertEqual(self.c.post("/api/grupos", json={"codigo": codigo, "nombre": "Grupo B", "tu_nombre": "Dos"}).status_code, 403)

    def test_flujo_de_juego(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        inv = self.c.get(f"/api/grupos/{gid}", headers=self.h(dueno)).json()["codigo_invitacion"]
        self.assertEqual(self.c.get(f"/api/invitacion/{inv}").json()["grupo"], "Los Compas")
        beto = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Beto Pérez"}).json()["token"]

        # Un participante no ve el código de invitación ni puede administrar
        g = self.c.get(f"/api/grupos/{gid}", headers=self.h(beto)).json()
        self.assertIsNone(g["codigo_invitacion"])
        self.assertEqual(self.c.get(f"/api/quinielas/{qid}/pagos", headers=self.h(beto)).status_code, 403)

        for pid, pick in zip(self.pids, "LEVL"):
            self.assertEqual(self.c.put(f"/api/quinielas/{qid}/picks", headers=self.h(beto),
                                        json={"partido_id": pid, "pick": pick}).status_code, 200)
        self.c.put(f"/api/quinielas/{qid}/desempate", headers=self.h(beto), json={"goles_local": 2, "goles_visitante": 1})
        q = self.c.get(f"/api/quinielas/{qid}", headers=self.h(beto)).json()
        self.assertEqual(q["llenos"], 4)
        self.assertEqual(q["mi_desempate"], {"goles_local": 2, "goles_visitante": 1})

        # Antes del pitazo nadie ve picks ajenos, ni el dueño
        r = self.c.get(f"/api/quinielas/{qid}/partidos/{self.pids[0]}", headers=self.h(dueno)).json()
        self.assertFalse(r["revelado"])
        self.assertNotIn("picks", r)

        # Arranca el partido 0 y termina 2-1: se bloquea, se revela y Beto suma
        self.conn.execute("UPDATE partidos SET estado='final', inicio_utc=?, goles_local_90=2, goles_visitante_90=1 WHERE id=?",
                          (a_iso(ahora_utc() - timedelta(hours=2)), self.pids[0]))
        recalcular_quiniela(self.conn, qid)
        self.conn.commit()
        r = self.c.put(f"/api/quinielas/{qid}/picks", headers=self.h(beto), json={"partido_id": self.pids[0], "pick": "V"})
        self.assertEqual(r.status_code, 409)
        r = self.c.get(f"/api/quinielas/{qid}/partidos/{self.pids[0]}", headers=self.h(dueno)).json()
        self.assertTrue(r["revelado"])
        self.assertEqual(r["conteo"]["L"], 1)
        t = self.c.get(f"/api/quinielas/{qid}/tabla", headers=self.h(beto)).json()
        self.assertEqual(t["filas"][0]["nombre"], "Beto Pérez")
        self.assertEqual(t["filas"][0]["puntos"], 1)
        self.assertTrue(t["filas"][0]["exacto_estelar"])

        # Pagos
        self.assertEqual(self.c.put(f"/api/quinielas/{qid}/pagos", headers=self.h(dueno), json={"pagado": True}).status_code, 200)
        self.assertTrue(all(p["pagado"] for p in self.c.get(f"/api/quinielas/{qid}/pagos", headers=self.h(dueno)).json()))

    def test_historial_de_picks(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        inv = self.c.get(f"/api/grupos/{gid}", headers=self.h(dueno)).json()["codigo_invitacion"]
        beto = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Beto Pérez"}).json()["token"]
        pid = self.pids[1]
        for pick in ("L", "L", "V", None):  # repetir el mismo pick no se registra
            self.c.put(f"/api/quinielas/{qid}/picks", headers=self.h(beto), json={"partido_id": pid, "pick": pick})
        self.conn.execute("UPDATE partidos SET estado='en_juego', inicio_utc=? WHERE id=?",
                          (a_iso(ahora_utc() - timedelta(minutes=5)), pid))
        self.conn.commit()
        r = self.c.get(f"/api/quinielas/{qid}/partidos/{pid}", headers=self.h(dueno)).json()
        self.assertEqual([(h["antes"], h["despues"]) for h in r["historial"]], [(None, "L"), ("L", "V"), ("V", None)])
        # Un participante no ve el historial
        self.assertNotIn("historial", self.c.get(f"/api/quinielas/{qid}/partidos/{pid}", headers=self.h(beto)).json())

    def test_tabla_en_vivo_maximo_y_picks_de_persona(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        inv = self.c.get(f"/api/grupos/{gid}", headers=self.h(dueno)).json()["codigo_invitacion"]
        beto = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Beto Pérez"}).json()["token"]
        for pid, pick in zip(self.pids, "LEVL"):
            self.c.put(f"/api/quinielas/{qid}/picks", headers=self.h(beto), json={"partido_id": pid, "pick": pick})
        self.c.put(f"/api/quinielas/{qid}/desempate", headers=self.h(beto), json={"goles_local": 2, "goles_visitante": 1})
        uid = self.c.get("/api/yo", headers=self.h(beto)).json()["usuario"]["id"]
        # Antes del pitazo: nada revelado
        r = self.c.get(f"/api/quinielas/{qid}/personas/{uid}", headers=self.h(dueno)).json()
        self.assertEqual((r["partidos"], r["por_revelar"], r["desempate"]), ([], 4, None))
        # Partido 0 (estelar) en juego 1-0: Beto va acertando
        self.conn.execute("UPDATE partidos SET estado='en_juego', inicio_utc=?, goles_local=1, goles_visitante=0, "
                          "goles_local_90=1, goles_visitante_90=0 WHERE id=?",
                          (a_iso(ahora_utc() - timedelta(minutes=20)), self.pids[0]))
        recalcular_quiniela(self.conn, qid)
        self.conn.commit()
        t = self.c.get(f"/api/quinielas/{qid}/tabla", headers=self.h(dueno)).json()
        b = next(f for f in t["filas"] if f["usuario_id"] == uid)
        a = next(f for f in t["filas"] if f["usuario_id"] != uid)
        self.assertEqual((b["puntos"], b["en_vivo"], b["maximo"]), (1, 1, 4))
        self.assertEqual((a["puntos"], a["en_vivo"], a["maximo"]), (0, 0, 0))  # sin picks no puede sumar
        r = self.c.get(f"/api/quinielas/{qid}/personas/{uid}", headers=self.h(dueno)).json()
        self.assertEqual([(p["id"], p["pick"]) for p in r["partidos"]], [(self.pids[0], "L")])
        self.assertEqual((r["por_revelar"], r["desempate"]), (3, {"goles_local": 2, "goles_visitante": 1}))
        self.assertEqual(self.c.get(f"/api/quinielas/{qid}/personas/99999", headers=self.h(dueno)).status_code, 404)

    def test_quiniela_sin_desempate(self):
        gid, _, dueno = self._grupo_con_quiniela()
        h = self.h(dueno)
        r = self.c.post(f"/api/grupos/{gid}/quinielas", headers=h, json={"nombre": "Sin estelar", "partidos": self.pids[:2]})
        self.assertEqual(r.status_code, 200, r.text)
        qid = r.json()["id"]
        q = self.c.get(f"/api/quinielas/{qid}", headers=h).json()
        self.assertFalse(any(p["es_estelar"] for p in q["partidos"]))
        self.assertFalse(q["desempate_editable"])
        self.assertFalse(self.c.get(f"/api/quinielas/{qid}/tabla", headers=h).json()["con_desempate"])
        # Activarlo antes del pitazo
        r = self.c.put(f"/api/quinielas/{qid}", headers=h, json={"nombre": "Sin estelar", "partidos": self.pids[:2], "estelar": self.pids[1]})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertTrue(self.c.get(f"/api/quinielas/{qid}/tabla", headers=h).json()["con_desempate"])
        # Quitarlo antes del pitazo
        r = self.c.put(f"/api/quinielas/{qid}", headers=h, json={"nombre": "Sin estelar", "partidos": self.pids[:2], "estelar": None})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertIn("se quitó el desempate", r.json()["cambios"][0])
        # Ya arrancada: no se puede activar
        self.conn.execute("UPDATE partidos SET estado='en_juego', inicio_utc=? WHERE id=?",
                          (a_iso(ahora_utc() - timedelta(minutes=5)), self.pids[0]))
        self.conn.commit()
        r = self.c.put(f"/api/quinielas/{qid}", headers=h, json={"nombre": "Sin estelar", "partidos": self.pids[:2], "estelar": self.pids[1]})
        self.assertEqual(r.status_code, 409)

    def test_seguimiento_solo_super(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        inv = self.c.get(f"/api/grupos/{gid}", headers=self.h(dueno)).json()["codigo_invitacion"]
        beto = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Beto"}).json()["token"]
        for pid in self.pids:
            self.c.put(f"/api/quinielas/{qid}/picks", headers=self.h(beto), json={"partido_id": pid, "pick": "L"})
        self.c.put(f"/api/quinielas/{qid}/desempate", headers=self.h(beto), json={"goles_local": 1, "goles_visitante": 0})
        # Beto abre la app desde el ícono instalado
        self.c.post("/api/latido", headers={**self.h(beto), "X-QP-Modo": "app"})
        # El dueño (no súper) no puede verlo
        self.assertEqual(self.c.get(f"/api/super/grupos/{gid}/seguimiento", headers=self.h(dueno)).status_code, 403)
        self.assertEqual(self.c.get("/api/super/resumen", headers=self.h(dueno)).status_code, 403)
        d = self.c.get(f"/api/super/grupos/{gid}/seguimiento", headers=self.h(self.sup_tok)).json()
        q = d["quinielas"][0]
        por_nombre = {p["nombre"]: p for p in q["participantes"]}
        self.assertTrue(por_nombre["Beto"]["completa"])
        self.assertFalse(any(p["completa"] for n, p in por_nombre.items() if n != "Beto"))
        self.assertNotIn("pick", str(q["participantes"][0].keys()).replace("picks", ""))  # nunca dice cuáles
        m = {x["nombre"]: x for x in d["miembros"]}
        self.assertTrue(m["Beto"]["en_linea"] and m["Beto"]["app_instalada_utc"])
        r = self.c.get("/api/super/resumen", headers=self.h(self.sup_tok)).json()
        self.assertEqual(r["con_app"], 1)
        self.assertGreaterEqual(r["en_linea"], 2)

    def test_nombre_repetido_y_rescate(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        inv = self.c.get(f"/api/grupos/{gid}", headers=self.h(dueno)).json()["codigo_invitacion"]
        beto = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "José Pérez"}).json()["token"]
        self.c.put(f"/api/quinielas/{qid}/picks", headers=self.h(beto), json={"partido_id": self.pids[0], "pick": "L"})
        # Mismo nombre con otras mayúsculas/acentos/espacios: no se duplica
        r = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "jose  perez"})
        self.assertEqual(r.status_code, 409)
        self.assertEqual(len(self.c.get(f"/api/grupos/{gid}/miembros", headers=self.h(dueno)).json()), 2)
        # Si ya tiene sesión, volver a abrir la invitación no lo duplica
        self.assertEqual(self.c.post("/api/unirse", headers=self.h(beto), json={"codigo": inv}).status_code, 200)
        # El dueño le genera un nuevo acceso: misma cuenta y picks; el token viejo deja de servir
        uid = next(m["id"] for m in self.c.get(f"/api/grupos/{gid}/miembros", headers=self.h(dueno)).json() if m["rol"] == "participante")
        r = self.c.post(f"/api/grupos/{gid}/miembros/{uid}/acceso", headers=self.h(dueno))
        self.assertEqual(r.status_code, 200, r.text)
        nuevo = r.json()["token"]
        self.assertEqual(self.c.get("/api/yo", headers=self.h(beto)).status_code, 401)
        q = self.c.get(f"/api/quinielas/{qid}", headers=self.h(nuevo)).json()
        self.assertEqual(q["llenos"], 1)
        # Un participante no puede generar accesos, y nadie puede para el dueño (salvo súper admin)
        self.assertEqual(self.c.post(f"/api/grupos/{gid}/miembros/{uid}/acceso", headers=self.h(nuevo)).status_code, 403)
        dueno_id = next(m["id"] for m in self.c.get(f"/api/grupos/{gid}/miembros", headers=self.h(dueno)).json() if m["rol"] == "dueno")
        self.c.put(f"/api/grupos/{gid}/miembros/{uid}/rol", headers=self.h(dueno), json={"rol": "coadmin"})
        self.assertEqual(self.c.post(f"/api/grupos/{gid}/miembros/{dueno_id}/acceso", headers=self.h(nuevo)).status_code, 403)
        self.assertEqual(self.c.post(f"/api/grupos/{gid}/miembros/{dueno_id}/acceso", headers=self.h(self.sup_tok)).status_code, 200)

    def test_cuota_y_pozo(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        inv = self.c.get(f"/api/grupos/{gid}", headers=self.h(dueno)).json()["codigo_invitacion"]
        self.assertIsNone(self.c.get(f"/api/invitacion/{inv}").json()["quinielas"][0]["pozo"])
        self.assertEqual(self.c.put(f"/api/quinielas/{qid}/cuota", headers=self.h(dueno), json={"cuota": 50}).status_code, 200)
        beto = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Beto Pérez"}).json()["token"]
        self.assertEqual(self.c.put(f"/api/quinielas/{qid}/cuota", headers=self.h(beto), json={"cuota": 1}).status_code, 403)
        self.c.put(f"/api/quinielas/{qid}/pagos", headers=self.h(dueno), json={"pagado": True})
        pozo = self.c.get(f"/api/quinielas/{qid}", headers=self.h(beto)).json()["pozo"]
        self.assertEqual((pozo["cuota"], pozo["pagados"], pozo["participantes"], pozo["total"]), (50, 2, 2, 100))
        self.assertEqual(self.c.get(f"/api/invitacion/{inv}").json()["quinielas"][0]["pozo"]["total"], 100)
        self.assertEqual(self.c.get(f"/api/quinielas/{qid}/tabla", headers=self.h(beto)).json()["pozo"]["total"], 100)
        # Pozo oculto: los participantes solo ven la entrada; el admin sí ve el total
        self.c.put(f"/api/quinielas/{qid}/cuota", headers=self.h(dueno), json={"cuota": 50, "mostrar_pozo": False})
        self.assertNotIn("total", self.c.get(f"/api/quinielas/{qid}", headers=self.h(beto)).json()["pozo"])
        self.assertEqual(self.c.get(f"/api/quinielas/{qid}", headers=self.h(dueno)).json()["pozo"]["total"], 100)

    def test_llegar_tarde_y_elegir_participantes(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        inv = self.c.get(f"/api/grupos/{gid}", headers=self.h(dueno)).json()["codigo_invitacion"]
        beto = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Beto Pérez"}).json()["token"]
        self.assertTrue(self.c.get(f"/api/quinielas/{qid}", headers=self.h(beto)).json()["participa"])  # a tiempo
        # Arranca el primer partido: quien llega ya no entra a esta quiniela
        self.conn.execute("UPDATE partidos SET estado='en_juego', inicio_utc=? WHERE id=?",
                          (a_iso(ahora_utc() - timedelta(minutes=5)), self.pids[0]))
        self.conn.commit()
        self.assertTrue(self.c.get(f"/api/invitacion/{inv}").json()["quinielas"][0]["arrancada"])
        caro = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Caro Ruiz"}).json()["token"]
        q = self.c.get(f"/api/quinielas/{qid}", headers=self.h(caro)).json()
        self.assertFalse(q["participa"])
        self.assertIsNone(q["pozo"])
        self.assertFalse(any(p["editable"] for p in q["partidos"]))
        r = self.c.put(f"/api/quinielas/{qid}/picks", headers=self.h(caro), json={"partido_id": self.pids[2], "pick": "L"})
        self.assertEqual(r.status_code, 403)
        self.assertEqual(self.c.get(f"/api/quinielas/{qid}/tabla", headers=self.h(caro)).status_code, 200)  # sí ve la tabla
        self.assertEqual(len(self.c.get(f"/api/quinielas/{qid}/tabla", headers=self.h(dueno)).json()["filas"]), 2)
        # Siguiente quiniela: Caro sale como "nuevo" y el admin decide
        ms = self.c.get(f"/api/grupos/{gid}/miembros", headers=self.h(dueno)).json()
        caro_id = next(m["id"] for m in ms if m["nombre"] == "Caro Ruiz")
        self.assertEqual([m["nombre"] for m in ms if m["nuevo"]], ["Caro Ruiz"])
        sin_caro = [m["id"] for m in ms if m["id"] != caro_id]
        r = self.c.post(f"/api/grupos/{gid}/quinielas", headers=self.h(dueno),
                        json={"nombre": "Siguiente", "partidos": self.pids[2:], "estelar": self.pids[2], "participantes": sin_caro})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertFalse(self.c.get(f"/api/quinielas/{r.json()['id']}", headers=self.h(caro)).json()["participa"])
        r = self.c.post(f"/api/grupos/{gid}/quinielas", headers=self.h(dueno),
                        json={"nombre": "Otra", "partidos": self.pids[2:], "estelar": self.pids[2]})
        self.assertTrue(self.c.get(f"/api/quinielas/{r.json()['id']}", headers=self.h(caro)).json()["participa"])

    def test_codigo_de_acceso(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        inv = self.c.get(f"/api/grupos/{gid}", headers=self.h(dueno)).json()["codigo_invitacion"]
        beto = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Beto Pérez"}).json()["token"]
        self.c.put(f"/api/quinielas/{qid}/picks", headers=self.h(beto), json={"partido_id": self.pids[0], "pick": "L"})
        cod = self.c.post("/api/acceso/codigo", headers=self.h(beto)).json()["codigo"]
        self.assertEqual(len(cod), 6)
        # En la app instalada (sin sesión) escribe el código: misma cuenta y picks
        r = self.c.post("/api/acceso/canjear", json={"codigo": cod.lower()[:3] + " " + cod.lower()[3:]})
        self.assertEqual(r.status_code, 200, r.text)
        app_tok = r.json()["token"]
        self.assertEqual(self.c.get(f"/api/quinielas/{qid}", headers=self.h(app_tok)).json()["llenos"], 1)
        # Un solo uso
        self.assertEqual(self.c.post("/api/acceso/canjear", json={"codigo": cod}).status_code, 404)
        # El rescate del admin también da código
        uid = next(m["id"] for m in self.c.get(f"/api/grupos/{gid}/miembros", headers=self.h(dueno)).json() if m["nombre"] == "Beto Pérez")
        cod2 = self.c.post(f"/api/grupos/{gid}/miembros/{uid}/acceso", headers=self.h(dueno)).json()["codigo"]
        self.assertEqual(self.c.post("/api/acceso/canjear", json={"codigo": cod2}).json()["nombre"], "Beto Pérez")
        # Muchos intentos fallidos se frenan
        for _ in range(15):
            self.c.post("/api/acceso/canjear", json={"codigo": "ZZZZZZ"})
        self.assertEqual(self.c.post("/api/acceso/canjear", json={"codigo": "ZZZZZZ"}).status_code, 429)

    def test_editar_quiniela(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        inv = self.c.get(f"/api/grupos/{gid}", headers=self.h(dueno)).json()["codigo_invitacion"]
        beto = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Beto Pérez"}).json()["token"]
        q = self.c.get(f"/api/quinielas/{qid}", headers=self.h(dueno)).json()
        ids = [p["id"] for p in q["partidos"]]
        est = next(p["id"] for p in q["partidos"] if p["es_estelar"])
        otro = next(i for i in ids if i != est)
        self.c.put(f"/api/quinielas/{qid}/picks", headers=self.h(beto), json={"partido_id": otro, "pick": "L"})
        self.c.put(f"/api/quinielas/{qid}/desempate", headers=self.h(beto), json={"goles_local": 2, "goles_visitante": 1})
        # Un participante no puede editar
        r = self.c.put(f"/api/quinielas/{qid}", headers=self.h(beto), json={"nombre": "X", "partidos": ids, "estelar": est})
        self.assertEqual(r.status_code, 403)
        # Cambiar estelar: se borran los marcadores de desempate y queda aviso
        r = self.c.put(f"/api/quinielas/{qid}", headers=self.h(dueno), json={"nombre": "Jornada editada", "partidos": ids, "estelar": otro})
        self.assertEqual(r.status_code, 200, r.text)
        q = self.c.get(f"/api/quinielas/{qid}", headers=self.h(beto)).json()
        self.assertEqual(q["nombre"], "Jornada editada")
        self.assertIsNone(q["mi_desempate"])
        self.assertIn("estelar", q["aviso"])
        self.assertTrue(next(p for p in q["partidos"] if p["id"] == otro)["es_estelar"])
        # Quitar un partido (no empezado) borra sus picks; no se puede quitar el estelar sin cambiarlo
        r = self.c.put(f"/api/quinielas/{qid}", headers=self.h(dueno), json={"nombre": "Jornada editada", "partidos": [est], "estelar": otro})
        self.assertEqual(r.status_code, 422)
        r = self.c.put(f"/api/quinielas/{qid}", headers=self.h(dueno), json={"nombre": "Jornada editada", "partidos": [est], "estelar": est})
        self.assertEqual(r.status_code, 200, r.text)
        q = self.c.get(f"/api/quinielas/{qid}", headers=self.h(beto)).json()
        self.assertEqual([p["id"] for p in q["partidos"]], [est])
        self.assertEqual(q["llenos"], 0)
        # Partido que ya empezó: no se puede quitar
        self.conn.execute("UPDATE partidos SET estado='en_juego', inicio_utc=? WHERE id=?",
                          (a_iso(ahora_utc() - timedelta(minutes=5)), est))
        self.conn.commit()
        nuevo = next(i for i in self.pids if i not in (est,))
        r = self.c.put(f"/api/quinielas/{qid}", headers=self.h(dueno), json={"nombre": "Jornada editada", "partidos": [nuevo], "estelar": nuevo})
        self.assertEqual(r.status_code, 409)

    def test_codigo_en_el_campo_de_nombre(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        inv = self.c.get(f"/api/grupos/{gid}", headers=self.h(dueno)).json()["codigo_invitacion"]
        beto = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Beto Pérez"}).json()["token"]
        n_miembros = len(self.c.get(f"/api/grupos/{gid}/miembros", headers=self.h(dueno)).json())
        cod = self.c.post("/api/acceso/codigo", headers=self.h(beto)).json()["codigo"]
        self.assertTrue(any(ch.isdigit() for ch in cod))
        # Escribe su código (en minúsculas) en "Tu nombre": entra a su cuenta, no se crea nadie nuevo
        r = self.c.post("/api/unirse", json={"codigo": inv, "nombre": cod.lower()})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(self.c.get("/api/yo", headers=self.h(r.json()["token"])).json()["usuario"]["nombre"], "Beto Pérez")
        # Algo con forma de código que no es válido: se rechaza con un mensaje claro
        r = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Whg9za"})
        self.assertEqual(r.status_code, 422)
        self.assertIn("código", r.json()["detail"])
        # Un nombre normal de 6 letras sigue funcionando
        self.assertEqual(self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Carmen"}).status_code, 200)
        self.assertEqual(len(self.c.get(f"/api/grupos/{gid}/miembros", headers=self.h(dueno)).json()), n_miembros + 1)

    def test_roles(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        inv = self.c.get(f"/api/grupos/{gid}", headers=self.h(dueno)).json()["codigo_invitacion"]
        r = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Carmen"})
        carmen = r.json()["token"]
        cid = self.c.get("/api/yo", headers=self.h(carmen)).json()["usuario"]["id"]
        dueno_id = self.c.get("/api/yo", headers=self.h(dueno)).json()["usuario"]["id"]
        # Carmen no puede hacerse admin sola
        self.assertEqual(self.c.put(f"/api/grupos/{gid}/miembros/{cid}/rol", headers=self.h(carmen),
                                    json={"rol": "coadmin"}).status_code, 403)
        self.assertEqual(self.c.put(f"/api/grupos/{gid}/miembros/{cid}/rol", headers=self.h(dueno),
                                    json={"rol": "coadmin"}).status_code, 200)
        # Co-admin puede ver pagos pero no puede sacar al dueño
        self.assertEqual(self.c.get(f"/api/quinielas/{qid}/pagos", headers=self.h(carmen)).status_code, 200)
        self.assertEqual(self.c.delete(f"/api/grupos/{gid}/miembros/{dueno_id}", headers=self.h(carmen)).status_code, 409)
        # Si el dueño se va, el grupo pasa a la co-admin
        self.c.post(f"/api/grupos/{gid}/salir", headers=self.h(dueno))
        self.assertEqual(self.c.get(f"/api/grupos/{gid}", headers=self.h(carmen)).json()["rol"], "dueno")

    def test_correccion_solo_super(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        body = {"estado": "final", "goles_local_90": 1, "goles_visitante_90": 1}
        self.assertEqual(self.c.put(f"/api/super/partidos/{self.pids[1]}", headers=self.h(dueno), json=body).status_code, 403)
        r = self.c.put(f"/api/super/partidos/{self.pids[1]}", headers=self.h(self.sup_tok), json=body)
        self.assertEqual(r.json()["quinielas_recalculadas"], 1)
        self.assertEqual(self.conn.execute("SELECT manual FROM partidos WHERE id=?", (self.pids[1],)).fetchone()[0], 1)

    def test_no_elegir_partidos_ya_empezados(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        viejo = guardar_partido(self.conn, _partido(9, -1, "en_juego", 0, 0))[0]
        self.conn.commit()
        r = self.c.post(f"/api/grupos/{gid}/quinielas", headers=self.h(dueno),
                        json={"nombre": "Otra", "partidos": [viejo, self.pids[2]], "estelar": self.pids[2]})
        self.assertEqual(r.status_code, 422)

    def test_varias_quinielas_y_borrar(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        r = self.c.post(f"/api/grupos/{gid}/quinielas", headers=self.h(dueno),
                        json={"nombre": "Champions", "partidos": self.pids[2:], "estelar": self.pids[2]})
        q2 = r.json()["id"]
        g = self.c.get("/api/yo", headers=self.h(dueno)).json()["grupos"][0]
        self.assertEqual({q["id"] for q in g["quinielas"]}, {qid, q2})  # las dos activas a la vez
        inv = self.c.get(f"/api/grupos/{gid}", headers=self.h(dueno)).json()["codigo_invitacion"]
        beto = self.c.post("/api/unirse", json={"codigo": inv, "nombre": "Beto"}).json()["token"]
        self.assertEqual(self.c.delete(f"/api/quinielas/{q2}", headers=self.h(beto)).status_code, 403)
        self.assertEqual(self.c.delete(f"/api/quinielas/{q2}", headers=self.h(dueno)).status_code, 200)
        self.assertEqual(self.c.delete(f"/api/grupos/{gid}", headers=self.h(beto)).status_code, 403)
        # El súper admin puede borrar cualquier grupo; se va todo en cascada
        self.assertEqual(self.c.delete(f"/api/grupos/{gid}", headers=self.h(self.sup_tok)).status_code, 200)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM quinielas").fetchone()[0], 0)
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM pronosticos").fetchone()[0], 0)
        self.assertEqual(self.c.get("/api/yo", headers=self.h(beto)).json()["grupos"], [])

    def test_enlaces_de_creacion(self):
        gid, qid, dueno = self._grupo_con_quiniela()
        sin_usar = admin.crear_codigo(self.conn, "para nadie")
        cods = self.c.get("/api/super/codigos", headers=self.h(self.sup_tok)).json()
        self.assertEqual(len(cods), 2)
        # cancelar uno sin usar
        self.assertEqual(self.c.delete(f"/api/super/codigos/{sin_usar}", headers=self.h(self.sup_tok)).status_code, 200)
        # al borrar el grupo, su enlace de creación desaparece
        self.c.delete(f"/api/grupos/{gid}", headers=self.h(self.sup_tok))
        self.assertEqual(self.c.get("/api/super/codigos", headers=self.h(self.sup_tok)).json(), [])
        self.assertEqual(self.conn.execute("SELECT COUNT(*) FROM codigos_grupo").fetchone()[0], 0)

    def test_sin_sesion(self):
        self.assertEqual(self.c.get("/api/yo").status_code, 401)
        self.assertEqual(self.c.get("/api/yo", headers=self.h("falso")).status_code, 401)


if __name__ == "__main__":
    unittest.main()
