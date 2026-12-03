"""Coverage for US-05: conceptual 2D proposal (layout engine and HTTP API)."""

from __future__ import annotations

import http.client
import itertools
import json
import sqlite3
import tempfile
import threading
import time
import unittest
from http.cookies import SimpleCookie
from pathlib import Path
from typing import Any

from src.controllers.layout_engine import (
    ANCHO_CIRCULACION,
    LayoutImposible,
    generar_layout,
    rectangulo_construible,
)
from src.controllers.propuesta_controller import es_bano, es_dormitorio
from src.controllers.terreno_controller import TerrenoController
from src.views.web_server import create_server


AUTH_COOKIE = "artemus_session"
PASSWORD = "Artemus2026!"
TOL = 0.011  # one centimeter of rounding, plus float noise

TERRENO_BASE = {"frente": 10.0, "fondo": 20.0, "area_total": 200.0, "orientacion": "NORTE", "retiro": 1.0}


def _espacio(i: int, tipo: str, zona: str, cantidad: int, area: float, planta: int = 1) -> dict[str, Any]:
    return {
        "espacio_id": f"e{i}",
        "tipo": tipo,
        "zona": zona,
        "cantidad": cantidad,
        "area_deseada": area,
        "planta_preferida": planta,
    }


ESPACIOS_CASA = [
    _espacio(1, "Sala", "social", 1, 18),
    _espacio(2, "Comedor", "social", 1, 14),
    _espacio(3, "Cocina", "servicio", 1, 11),
    _espacio(4, "Baño Completo", "servicio", 2, 5),
    _espacio(5, "Lavandería", "servicio", 1, 3),
    _espacio(6, "Dormitorio Principal", "privada", 1, 16),
    _espacio(7, "Dormitorio Secundario", "privada", 2, 12),
]


def _solapan(a: dict[str, Any], b: dict[str, Any]) -> bool:
    return (
        min(a["x"] + a["ancho"], b["x"] + b["ancho"]) - max(a["x"], b["x"]) > TOL
        and min(a["y"] + a["alto"], b["y"] + b["alto"]) - max(a["y"], b["y"]) > TOL
    )


def _contiguos(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """True when the rectangles share a stretch of edge (not just a corner)."""
    traslape_x = min(a["x"] + a["ancho"], b["x"] + b["ancho"]) - max(a["x"], b["x"])
    traslape_y = min(a["y"] + a["alto"], b["y"] + b["alto"]) - max(a["y"], b["y"])
    return (abs(traslape_x) <= TOL and traslape_y > TOL) or (abs(traslape_y) <= TOL and traslape_x > TOL)


class TestMotorLayout(unittest.TestCase):
    """The pure engine: no overlaps, inside the setbacks, connected circulation."""

    def _verificar_geometria(self, terreno: dict[str, Any], layout: dict[str, Any]) -> None:
        construible = rectangulo_construible(
            terreno["frente"], terreno["fondo"], terreno["area_total"], terreno["retiro"]
        )
        x_min, y_min = construible["origen_x"], construible["origen_y"]
        x_max, y_max = x_min + construible["ancho"], y_min + construible["fondo"]
        self.assertGreaterEqual(x_min, terreno["retiro"] - 1e-9)
        self.assertLessEqual(x_max, terreno["frente"] - terreno["retiro"] + 1e-9)
        self.assertLessEqual(y_max, terreno["fondo"] - terreno["retiro"] + 1e-9)

        plantas = {e["planta"] for e in layout["elementos"]}
        for planta in plantas:
            elementos = [e for e in layout["elementos"] if e["planta"] == planta]
            for elemento in elementos:
                self.assertGreater(elemento["ancho"], 0)
                self.assertGreater(elemento["alto"], 0)
                self.assertGreaterEqual(elemento["x"], x_min - 1e-9, elemento)
                self.assertGreaterEqual(elemento["y"], y_min - 1e-9, elemento)
                self.assertLessEqual(elemento["x"] + elemento["ancho"], x_max + 1e-6, elemento)
                self.assertLessEqual(elemento["y"] + elemento["alto"], y_max + 1e-6, elemento)
            for a, b in itertools.combinations(elementos, 2):
                self.assertFalse(_solapan(a, b), f"{a['nombre']} se superpone con {b['nombre']}")

            circulacion = [e for e in elementos if e["categoria"] != "RECINTO"]
            recintos = [e for e in elementos if e["categoria"] == "RECINTO"]
            self.assertTrue(circulacion, "cada planta necesita circulación")
            # All circulation pieces form one connected network.
            conectados = {0}
            cambio = True
            while cambio:
                cambio = False
                for i, pieza in enumerate(circulacion):
                    if i not in conectados and any(_contiguos(pieza, circulacion[j]) for j in conectados):
                        conectados.add(i)
                        cambio = True
            self.assertEqual(len(conectados), len(circulacion), "la circulación debe estar conectada")
            # Every room opens onto circulation, or onto a room that does (a stacked pair).
            con_acceso = [r for r in recintos if any(_contiguos(r, c) for c in circulacion)]
            for recinto in recintos:
                self.assertTrue(
                    recinto in con_acceso or any(_contiguos(recinto, otro) for otro in con_acceso),
                    f"{recinto['nombre']} no tiene acceso",
                )

    def test_casa_tipica_cabe_con_las_areas_solicitadas(self) -> None:
        layout = generar_layout(TERRENO_BASE, ESPACIOS_CASA, 1)

        self._verificar_geometria(TERRENO_BASE, layout)
        self.assertEqual(layout["factor_escala"], 1.0)
        recintos = [e for e in layout["elementos"] if e["categoria"] == "RECINTO"]
        self.assertEqual(len(recintos), 9)  # cantidades expandidas: 2 baños y 2 dormitorios secundarios
        for recinto in recintos:
            self.assertAlmostEqual(recinto["area_obtenida"], recinto["area_solicitada"], delta=0.1)
        nombres = {r["nombre"] for r in recintos}
        self.assertIn("Dormitorio Secundario 1", nombres)
        self.assertIn("Dormitorio Secundario 2", nombres)

    def test_zonas_ordenadas_desde_la_calle(self) -> None:
        layout = generar_layout(TERRENO_BASE, ESPACIOS_CASA, 1)
        recintos = [e for e in layout["elementos"] if e["categoria"] == "RECINTO"]

        def fondo_maximo(zona: str) -> float:
            return max(r["y"] + r["alto"] for r in recintos if r["zona"] == zona)

        def frente_minimo(zona: str) -> float:
            return min(r["y"] for r in recintos if r["zona"] == zona)

        self.assertLessEqual(fondo_maximo("social"), frente_minimo("servicio") + TOL)
        self.assertLessEqual(fondo_maximo("servicio"), frente_minimo("privada") + TOL)

    def test_geometria_valida_en_terrenos_variados(self) -> None:
        terrenos = [
            {"frente": 6, "fondo": 30, "area_total": 180, "retiro": 0.5},
            {"frente": 25, "fondo": 12, "area_total": 300, "retiro": 2},
            {"frente": 10, "fondo": 20, "area_total": 100, "retiro": 1},  # irregular: área menor
            {"frente": 8, "fondo": 12, "area_total": 96, "retiro": 1},  # demasiado pequeño
            {"frente": 40, "fondo": 40, "area_total": 1600, "retiro": 3},
        ]
        for terreno, plantas in itertools.product(terrenos, (1, 2, 3)):
            espacios = [
                {**e, "planta_preferida": min(plantas, 1 + i % plantas)} for i, e in enumerate(ESPACIOS_CASA)
            ]
            with self.subTest(terreno=terreno, plantas=plantas):
                self._verificar_geometria(terreno, generar_layout(terreno, espacios, plantas))

    def test_reduce_todos_los_recintos_por_igual_si_no_caben(self) -> None:
        terreno = {"frente": 8, "fondo": 12, "area_total": 96, "retiro": 1}
        layout = generar_layout(terreno, ESPACIOS_CASA, 1)

        self.assertLess(layout["factor_escala"], 1)
        recintos = [e for e in layout["elementos"] if e["categoria"] == "RECINTO"]
        obtenida = sum(r["area_obtenida"] for r in recintos)
        solicitada = sum(r["area_solicitada"] for r in recintos)
        self.assertAlmostEqual(obtenida / solicitada, layout["factor_escala"], delta=0.02)
        for recinto in recintos:
            self.assertAlmostEqual(
                recinto["area_obtenida"], recinto["area_solicitada"] * layout["factor_escala"], delta=0.1
            )

    def test_escalera_alineada_en_todas_las_plantas(self) -> None:
        espacios = [
            {**e, "planta_preferida": 2} if e["zona"] == "privada" else e for e in ESPACIOS_CASA
        ]
        layout = generar_layout(TERRENO_BASE, espacios, 2)

        escaleras = [e for e in layout["elementos"] if e["categoria"] == "ESCALERA"]
        self.assertEqual(sorted(e["planta"] for e in escaleras), [1, 2])
        posiciones = {(e["x"], e["y"], e["ancho"], e["alto"]) for e in escaleras}
        self.assertEqual(len(posiciones), 1)
        self.assertEqual(
            {r["planta"] for r in layout["elementos"] if r["zona"] == "privada"}, {2}
        )

    def test_sin_escalera_si_todo_esta_en_una_planta(self) -> None:
        layout = generar_layout(TERRENO_BASE, ESPACIOS_CASA, 2)

        self.assertFalse([e for e in layout["elementos"] if e["categoria"] == "ESCALERA"])
        self.assertEqual({e["planta"] for e in layout["elementos"]}, {1})

    def test_es_determinista(self) -> None:
        self.assertEqual(
            generar_layout(TERRENO_BASE, ESPACIOS_CASA, 1),
            generar_layout(TERRENO_BASE, ESPACIOS_CASA, 1),
        )

    def test_area_construible_coincide_con_us02(self) -> None:
        for terreno in ({"frente": 10, "fondo": 20, "area_total": 200, "retiro": 1},
                        {"frente": 10, "fondo": 20, "area_total": 100, "retiro": 1}):
            construible = rectangulo_construible(**terreno)
            esperado = TerrenoController.calcular_area_construible(**terreno)
            self.assertAlmostEqual(construible["ancho"] * construible["fondo"], esperado, delta=0.3)

    def test_terreno_demasiado_angosto(self) -> None:
        terreno = {"frente": 4, "fondo": 30, "area_total": 120, "retiro": 0.5}
        with self.assertRaises(LayoutImposible):
            generar_layout(terreno, ESPACIOS_CASA, 1)

    def test_terreno_sin_fondo_para_pasillos(self) -> None:
        terreno = {"frente": 30, "fondo": 3.5, "area_total": 105, "retiro": 0.5}
        with self.assertRaises(LayoutImposible):
            generar_layout(terreno, ESPACIOS_CASA, 1)

    def test_detecta_dormitorios_y_banos(self) -> None:
        for tipo in ("Dormitorio Principal", "Habitación de huéspedes", "Cuarto de niños", "Recámara"):
            self.assertTrue(es_dormitorio(tipo), tipo)
        for tipo in ("Baño Completo", "Medio Baño", "bano social", "Aseo"):
            self.assertTrue(es_bano(tipo), tipo)
        for tipo in ("Sala", "Cocina", "Bodega"):
            self.assertFalse(es_dormitorio(tipo) or es_bano(tipo), tipo)


class TestUS05PropuestaHTTP(unittest.TestCase):
    """Prerequisites, generation, versioning and permissions over HTTP."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory(prefix="artemus-us05-")
        self.addCleanup(temp_dir.cleanup)
        self.db_path = str(Path(temp_dir.name) / "us05.sqlite3")
        self.server = create_server(
            host="127.0.0.1",
            port=0,
            db_path=self.db_path,
            jwt_secret="us05-propuesta-test-secret-with-at-least-32-bytes",
        )
        self.port = self.server.server_address[1]
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()

        def detener() -> None:
            self.server.shutdown()
            thread.join(timeout=5)
            self.server.server_close()

        self.addCleanup(detener)
        self._esperar_servidor()
        self.duena = self._registrar("Ana Dueña", "ana@example.com", "PROPIETARIO")
        self.otro = self._registrar("Beto Vecino", "beto@example.com", "PROPIETARIO")
        self.arquitecto = self._registrar("Arq. Carla", "carla@example.com", "ARQUITECTO")
        status, body, _ = self._request("POST", "/api/proyectos", {"nombre": "Casa Ana"}, self.duena)
        self.assertEqual(status, 201)
        self.proyecto_id = body["proyecto"]["proyecto_id"]
        self.ruta = f"/api/proyectos/{self.proyecto_id}/propuestas"

    def _esperar_servidor(self) -> None:
        limite = time.monotonic() + 5
        while time.monotonic() < limite:
            try:
                self._request("GET", "/api/auth/me")
                return
            except OSError:
                time.sleep(0.01)
        self.fail("The local HTTP server did not start within five seconds.")

    def _request(
        self,
        method: str,
        path: str,
        payload: Any = None,
        cookie: str | None = None,
        raw_body: bytes | None = None,
    ) -> tuple[int, dict[str, Any], str | None]:
        headers: dict[str, str] = {}
        body = raw_body
        if payload is not None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        if body is not None:
            headers["Content-Type"] = "application/json"
        if cookie:
            headers["Cookie"] = f"{AUTH_COOKIE}={cookie}"
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            connection.request(method, path, body=body, headers=headers)
            response = connection.getresponse()
            raw = response.read()
            set_cookie = response.getheader("Set-Cookie")
        finally:
            connection.close()
        nueva_cookie = None
        if set_cookie:
            parsed = SimpleCookie()
            parsed.load(set_cookie)
            if AUTH_COOKIE in parsed:
                nueva_cookie = parsed[AUTH_COOKIE].value
        return response.status, json.loads(raw.decode("utf-8")) if raw else {}, nueva_cookie

    def _registrar(self, nombre: str, correo: str, rol: str) -> str:
        status, _, cookie = self._request(
            "POST",
            "/api/auth/register",
            {"nombre_completo": nombre, "correo": correo, "contrasena": PASSWORD, "rol": rol},
        )
        self.assertEqual(status, 201)
        return str(cookie)

    def _guardar_terreno(self, datos: dict[str, Any] | None = None) -> None:
        status, body, _ = self._request(
            "PUT", f"/api/proyectos/{self.proyecto_id}/terreno", datos or TERRENO_BASE, self.duena
        )
        self.assertEqual(status, 200, body)

    def _agregar_espacio(self, tipo: str, zona: str, area: float, cantidad: int = 1, planta: int = 1) -> str:
        status, body, _ = self._request(
            "POST",
            f"/api/proyectos/{self.proyecto_id}/espacios",
            {"tipo": tipo, "zona": zona, "cantidad": cantidad, "area_deseada": area, "planta_preferida": planta},
            self.duena,
        )
        self.assertEqual(status, 201, body)
        return next(e["espacio_id"] for e in body["espacios"] if e["tipo"] == tipo)

    def _preparar_proyecto(self) -> None:
        self._guardar_terreno()
        self._agregar_espacio("Sala", "social", 18)
        self._agregar_espacio("Cocina", "servicio", 11)
        self._agregar_espacio("Baño Completo", "servicio", 5)
        self._agregar_espacio("Dormitorio Principal", "privada", 16)
        self._agregar_espacio("Dormitorio Secundario", "privada", 12, cantidad=2)

    def _generar(self, cookie: str | None = None) -> tuple[int, dict[str, Any]]:
        status, body, _ = self._request("POST", self.ruta, cookie=cookie or self.duena)
        return status, body

    def test_proyecto_vacio_lista_todos_los_pendientes(self) -> None:
        status, body, _ = self._request("GET", self.ruta, cookie=self.duena)

        self.assertEqual(status, 200)
        self.assertEqual(set(body["pendientes"]), {"terreno", "zona_social", "dormitorio", "bano"})
        self.assertEqual(body["versiones"], [])
        self.assertIsNone(body["propuesta"])

    def test_generar_bloqueado_con_pendientes(self) -> None:
        self._guardar_terreno()
        self._agregar_espacio("Sala", "social", 18)

        status, body = self._generar()

        self.assertEqual(status, 400)
        self.assertEqual(set(body["campos"]), {"dormitorio", "bano"})
        _, consulta, _ = self._request("GET", self.ruta, cookie=self.duena)
        self.assertEqual(consulta["versiones"], [])

    def test_generar_crea_v1_con_balance(self) -> None:
        self._preparar_proyecto()

        status, body = self._generar()

        self.assertEqual(status, 201, body)
        propuesta = body["propuesta"]
        self.assertEqual(propuesta["etiqueta"], "v1.0")
        self.assertEqual(propuesta["estado"], "BORRADOR")
        self.assertEqual(propuesta["origen"], "GENERADA")
        self.assertEqual(propuesta["numero_plantas"], 1)
        self.assertIsNone(propuesta["advertencia"])
        self.assertEqual(propuesta["terreno"]["frente"], 10.0)
        self.assertEqual(propuesta["area_solicitada"], 74.0)
        self.assertAlmostEqual(propuesta["area_obtenida"], 74.0, delta=0.3)
        self.assertGreater(propuesta["area_circulacion"], 0)

        recintos = [e for e in propuesta["elementos"] if e["categoria"] == "RECINTO"]
        self.assertEqual(len(recintos), 6)
        for a, b in itertools.combinations(propuesta["elementos"], 2):
            self.assertFalse(_solapan(a, b), f"{a['nombre']} / {b['nombre']}")

        balance = {fila["tipo"]: fila for fila in propuesta["balance"]}
        self.assertEqual(balance["Dormitorio Secundario"]["cantidad"], 2)
        self.assertEqual(balance["Dormitorio Secundario"]["area_solicitada"], 24.0)
        self.assertAlmostEqual(balance["Dormitorio Secundario"]["diferencia"], 0, delta=0.2)
        self.assertEqual([v["etiqueta"] for v in body["versiones"]], ["v1.0"])

    def test_regenerar_crea_version_mayor_sin_tocar_la_anterior(self) -> None:
        self._preparar_proyecto()
        _, primera = self._generar()
        v1 = primera["propuesta"]

        espacio_id = self._agregar_espacio("Estudio", "social", 10)
        status, segunda = self._generar()

        self.assertEqual(status, 201)
        self.assertEqual(segunda["propuesta"]["etiqueta"], "v2.0")
        self.assertEqual([v["etiqueta"] for v in segunda["versiones"]], ["v1.0", "v2.0"])

        # Deleting a space afterwards changes neither version.
        status, _, _ = self._request(
            "DELETE", f"/api/proyectos/{self.proyecto_id}/espacios/{espacio_id}", cookie=self.duena
        )
        self.assertEqual(status, 200)
        status, releida, _ = self._request("GET", f"{self.ruta}/{v1['version_id']}", cookie=self.duena)
        self.assertEqual(status, 200)
        self.assertEqual(releida["propuesta"], v1)

        _, consulta, _ = self._request("GET", self.ruta, cookie=self.duena)
        self.assertEqual(consulta["propuesta"]["etiqueta"], "v2.0")
        self.assertIn("Estudio", {e["tipo"] for e in consulta["propuesta"]["elementos"]})

    def test_la_base_de_datos_impide_modificar_una_version(self) -> None:
        self._preparar_proyecto()
        _, body = self._generar()
        version_id = body["propuesta"]["version_id"]

        conn = sqlite3.connect(self.db_path)
        self.addCleanup(conn.close)
        with self.assertRaises(sqlite3.IntegrityError):
            conn.execute("UPDATE espacios_colocados SET pos_x = 0 WHERE version_id = ?", (version_id,))
        with self.assertRaises(sqlite3.IntegrityError):
            conn.execute("UPDATE versiones_layout SET area_obtenida = 0 WHERE version_id = ?", (version_id,))
        # US-07 only changes the state.
        conn.execute("UPDATE versiones_layout SET estado = 'ACEPTADA' WHERE version_id = ?", (version_id,))
        conn.commit()

    def test_terreno_pequeno_genera_con_advertencia(self) -> None:
        self._guardar_terreno({"frente": 8, "fondo": 12, "area_total": 96, "orientacion": "SUR", "retiro": 1})
        self._agregar_espacio("Sala-Comedor", "social", 26)
        self._agregar_espacio("Cocina", "servicio", 11)
        self._agregar_espacio("Baño Completo", "servicio", 5)
        self._agregar_espacio("Dormitorio Principal", "privada", 16)
        self._agregar_espacio("Dormitorio Secundario", "privada", 12, cantidad=2)

        status, body = self._generar()

        self.assertEqual(status, 201, body)
        propuesta = body["propuesta"]
        self.assertLess(propuesta["factor_escala"], 1)
        self.assertIn("se redujeron", propuesta["advertencia"])
        self.assertLess(propuesta["area_obtenida"], propuesta["area_solicitada"])

    def test_terreno_sin_espacio_util_responde_error_de_terreno(self) -> None:
        self._guardar_terreno({"frente": 4, "fondo": 30, "area_total": 120, "orientacion": "SUR", "retiro": 0.5})
        self._agregar_espacio("Sala", "social", 18)
        self._agregar_espacio("Baño Completo", "servicio", 5)
        self._agregar_espacio("Dormitorio Principal", "privada", 16)

        status, body = self._generar()

        self.assertEqual(status, 400)
        self.assertIn("terreno", body["campos"])

    def test_varias_plantas_segun_preferencias(self) -> None:
        self._preparar_proyecto()
        _, prefs, _ = self._request("GET", f"/api/proyectos/{self.proyecto_id}/preferencias", cookie=self.duena)
        distribucion = {
            e["espacio_id"]: 2 if e["zona"] == "privada" else 1 for e in prefs["espacios"]
        }
        status, body, _ = self._request(
            "PUT",
            f"/api/proyectos/{self.proyecto_id}/preferencias",
            {
                "estilo": "Moderno",
                "numero_plantas": 2,
                "estacionamientos": 1,
                "ampliacion": False,
                "distribucion_niveles": distribucion,
            },
            self.duena,
        )
        self.assertEqual(status, 200, body)

        status, body = self._generar()

        self.assertEqual(status, 201, body)
        propuesta = body["propuesta"]
        self.assertEqual(propuesta["numero_plantas"], 2)
        plantas_privadas = {e["planta"] for e in propuesta["elementos"] if e["zona"] == "privada"}
        self.assertEqual(plantas_privadas, {2})
        self.assertEqual(
            sorted(e["planta"] for e in propuesta["elementos"] if e["categoria"] == "ESCALERA"), [1, 2]
        )

    def test_arquitecto_consulta_pero_no_genera(self) -> None:
        self._preparar_proyecto()
        _, body = self._generar()

        status, consulta, _ = self._request("GET", self.ruta, cookie=self.arquitecto)
        self.assertEqual(status, 200)
        self.assertEqual(consulta["propuesta"]["version_id"], body["propuesta"]["version_id"])

        status, _ = self._generar(self.arquitecto)
        self.assertEqual(status, 403)

    def test_otro_propietario_no_ve_el_proyecto(self) -> None:
        self._preparar_proyecto()
        _, body = self._generar()
        version_id = body["propuesta"]["version_id"]

        for method, path in (("GET", self.ruta), ("POST", self.ruta), ("GET", f"{self.ruta}/{version_id}")):
            with self.subTest(method=method, path=path):
                status, _, _ = self._request(method, path, cookie=self.otro)
                self.assertEqual(status, 404)

    def test_version_de_otro_proyecto_no_se_encuentra(self) -> None:
        self._preparar_proyecto()
        _, body = self._generar()
        version_id = body["propuesta"]["version_id"]
        _, otro_proyecto, _ = self._request("POST", "/api/proyectos", {"nombre": "Casa 2"}, self.duena)

        status, _, _ = self._request(
            "GET",
            f"/api/proyectos/{otro_proyecto['proyecto']['proyecto_id']}/propuestas/{version_id}",
            cookie=self.duena,
        )
        self.assertEqual(status, 404)

    def test_requiere_sesion(self) -> None:
        status, _, _ = self._request("GET", self.ruta)
        self.assertEqual(status, 401)
        status, _, _ = self._request("POST", self.ruta)
        self.assertEqual(status, 401)

    def test_cuerpo_de_generacion_debe_estar_vacio(self) -> None:
        self._preparar_proyecto()

        status, _, _ = self._request("POST", self.ruta, {"frente": 99}, self.duena)
        self.assertEqual(status, 400)
        status, _, _ = self._request("POST", self.ruta, {}, self.duena)
        self.assertEqual(status, 201)

    def test_metodos_no_permitidos(self) -> None:
        for method, path in (("PUT", self.ruta), ("DELETE", self.ruta), ("POST", f"{self.ruta}/abc")):
            with self.subTest(method=method, path=path):
                status, _, _ = self._request(method, path, cookie=self.duena)
                self.assertEqual(status, 405)

    def test_eliminar_proyecto_borra_sus_versiones(self) -> None:
        self._preparar_proyecto()
        self._generar()

        status, _, _ = self._request("DELETE", f"/api/proyectos/{self.proyecto_id}", cookie=self.duena)

        self.assertEqual(status, 200)
        conn = sqlite3.connect(self.db_path)
        self.addCleanup(conn.close)
        self.assertEqual(conn.execute("SELECT COUNT(*) FROM versiones_layout").fetchone()[0], 0)
        self.assertEqual(conn.execute("SELECT COUNT(*) FROM espacios_colocados").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
