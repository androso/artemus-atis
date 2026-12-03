"""HTTP integration coverage for US-10: consolidated project requirements."""

from __future__ import annotations

import http.client
import json
import tempfile
import threading
import time
import unittest
from collections import Counter
from http.cookies import SimpleCookie
from pathlib import Path
from typing import Any

from src.views.web_server import create_server


AUTH_COOKIE = "artemus_session"
PASSWORD = "Artemus2026!"
RESUMEN_KEYS = {
    "ok",
    "proyecto",
    "terreno",
    "espacios",
    "preferencias",
    "totales",
    "alertas",
    "listo_para_generar",
    "enlaces_edicion",
}
TERRENO_REGULAR = {
    "frente": 10,
    "fondo": 20,
    "area_total": 200,
    "orientacion": "NORTE",
    "retiro": 1,
}
TERRENO_AREA_REAL_MENOR = {
    "frente": 10,
    "fondo": 20,
    "area_total": 100,
    "orientacion": "NORTE",
    "retiro": 1,
}


class TestUS10ResumenHTTP(unittest.TestCase):
    """Exercise summary completeness, readiness, area totals, and access over HTTP."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory(prefix="artemus-us10-")
        self.addCleanup(temp_dir.cleanup)
        self.db_path = str(Path(temp_dir.name) / "us10.sqlite3")
        self.server = create_server(
            host="127.0.0.1",
            port=0,
            db_path=self.db_path,
            jwt_secret="us10-resumen-test-secret-with-at-least-32-bytes",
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
        self.duena = self._registrar_usuario("Ana Dueña", "ana@example.com", "PROPIETARIO")
        self.otro = self._registrar_usuario("Beto Vecino", "beto@example.com", "PROPIETARIO")
        self.arquitecto = self._registrar_usuario("Arq. Carla", "carla@example.com", "ARQUITECTO")
        self.proyecto_id = self._crear_proyecto("Casa Ana", self.duena)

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
        payload: dict[str, Any] | None = None,
        cookie: str | None = None,
    ) -> tuple[int, dict[str, Any], str | None]:
        headers: dict[str, str] = {}
        body = None
        if payload is not None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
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
        decoded = json.loads(raw.decode("utf-8")) if raw else {}
        self.assertIsInstance(decoded, dict)
        return response.status, decoded, nueva_cookie

    def _registrar_usuario(self, nombre: str, correo: str, rol: str) -> str:
        status, _, cookie = self._request(
            "POST",
            "/api/auth/register",
            {"nombre_completo": nombre, "correo": correo, "contrasena": PASSWORD, "rol": rol},
        )
        self.assertEqual(status, 201)
        self.assertIsNotNone(cookie)
        return str(cookie)

    def _crear_proyecto(self, nombre: str, cookie: str) -> str:
        status, body, _ = self._request("POST", "/api/proyectos", {"nombre": nombre}, cookie)
        self.assertEqual(status, 201)
        return str(body["proyecto"]["proyecto_id"])

    @staticmethod
    def _ruta_resumen(proyecto_id: str) -> str:
        return f"/api/proyectos/{proyecto_id}/resumen"

    @staticmethod
    def _ruta_terreno(proyecto_id: str) -> str:
        return f"/api/proyectos/{proyecto_id}/terreno"

    @staticmethod
    def _ruta_espacios(proyecto_id: str) -> str:
        return f"/api/proyectos/{proyecto_id}/espacios"

    @staticmethod
    def _ruta_preferencias(proyecto_id: str) -> str:
        return f"/api/proyectos/{proyecto_id}/preferencias"

    def _assert_summary(self, body: dict[str, Any]) -> None:
        self.assertEqual(set(body), RESUMEN_KEYS)
        self.assertTrue(body["ok"])
        self.assertIsInstance(body["espacios"], list)
        self.assertIsInstance(body["alertas"], list)
        self.assertIsInstance(body["totales"], dict)

    def _guardar_terreno(
        self,
        proyecto_id: str,
        datos: dict[str, Any],
    ) -> dict[str, Any]:
        status, body, _ = self._request(
            "PUT", self._ruta_terreno(proyecto_id), datos, self.duena
        )
        self.assertEqual(status, 200, body)
        return body

    def _crear_espacio(
        self,
        proyecto_id: str,
        tipo: str,
        zona: str,
        area_deseada: float,
        *,
        cantidad: int = 1,
        personalizado: bool = False,
    ) -> dict[str, Any]:
        status, body, _ = self._request(
            "POST",
            self._ruta_espacios(proyecto_id),
            {
                "tipo": tipo,
                "zona": zona,
                "cantidad": cantidad,
                "area_deseada": area_deseada,
                "es_personalizado": personalizado,
            },
            self.duena,
        )
        self.assertEqual(status, 201, body)
        return next(espacio for espacio in body["espacios"] if espacio["tipo"] == tipo)

    def _guardar_preferencias(self, proyecto_id: str, plantas: int = 1) -> dict[str, Any]:
        status, catalogo, _ = self._request(
            "GET", self._ruta_preferencias(proyecto_id), cookie=self.duena
        )
        self.assertEqual(status, 200, catalogo)
        estilo = catalogo["estilos"][0]
        if isinstance(estilo, dict):
            estilo = estilo.get("estilo", estilo.get("nombre", estilo.get("valor")))
        status, body, _ = self._request(
            "PUT",
            self._ruta_preferencias(proyecto_id),
            {
                "estilo": estilo,
                "numero_plantas": plantas,
                "estacionamientos": 0,
                "ampliacion": False,
                "distribucion_niveles": {},
            },
            self.duena,
        )
        self.assertEqual(status, 200, body)
        return body

    def _snapshot_domain_tables(self) -> dict[str, list[tuple[Any, ...]]]:
        connection = self.server.context.conexion_bd.obtener_conexion()
        table_names = [
            row[0]
            for row in connection.execute(
                "SELECT name FROM sqlite_master "
                "WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'auth_sessions'"
            )
        ]
        return {
            table: [
                tuple(row)
                for row in connection.execute(f'SELECT * FROM "{table}" ORDER BY rowid')
            ]
            for table in table_names
        }

    def test_incomplete_summary_highlights_missing_sections_and_get_does_not_write(self) -> None:
        before = self._snapshot_domain_tables()
        status, body, _ = self._request(
            "GET", self._ruta_resumen(self.proyecto_id), cookie=self.duena
        )
        after = self._snapshot_domain_tables()

        self.assertEqual(status, 200)
        self._assert_summary(body)
        self.assertEqual(body["proyecto"]["proyecto_id"], self.proyecto_id)
        self.assertIsNone(body["terreno"])
        self.assertEqual(body["espacios"], [])
        self.assertIsNone(body["preferencias"])
        self.assertEqual(
            body["totales"],
            {
                "total_espacios": 0,
                "area_solicitada": 0.0,
                "area_construible_planta": None,
                "area_construible_total": None,
                "porcentaje_ocupacion": None,
            },
        )
        self.assertFalse(body["listo_para_generar"])
        self.assertEqual(
            body["enlaces_edicion"],
            {"terreno": "terreno", "espacios": "espacios", "preferencias": "preferencias"},
        )
        self.assertTrue({"terreno", "espacios", "preferencias"}.issubset(
            {alerta["seccion"] for alerta in body["alertas"]}
        ))
        self.assertEqual(before, after, "Reading the summary must not change project data.")

    def test_complete_project_has_consolidated_totals_and_is_ready_for_generation(self) -> None:
        self._guardar_terreno(self.proyecto_id, TERRENO_REGULAR)
        self._crear_espacio(self.proyecto_id, "Sala", "social", 18)
        self._crear_espacio(self.proyecto_id, "Dormitorio Principal", "privada", 16)
        self._crear_espacio(self.proyecto_id, "Baño Completo", "servicio", 5)
        self._guardar_preferencias(self.proyecto_id, plantas=1)

        status, body, _ = self._request(
            "GET", self._ruta_resumen(self.proyecto_id), cookie=self.duena
        )

        self.assertEqual(status, 200)
        self._assert_summary(body)
        self.assertEqual(body["proyecto"]["proyecto_id"], self.proyecto_id)
        self.assertEqual(body["terreno"]["area_construible_planta"], 144.0)
        self.assertEqual(len(body["espacios"]), 3)
        self.assertIsNotNone(body["preferencias"])
        self.assertEqual(body["totales"]["total_espacios"], 3)
        self.assertEqual(body["totales"]["area_solicitada"], 39.0)
        self.assertEqual(body["totales"]["area_construible_planta"], 144.0)
        self.assertEqual(body["totales"]["area_construible_total"], 144.0)
        self.assertAlmostEqual(body["totales"]["porcentaje_ocupacion"], 27.08, places=2)
        self.assertTrue(body["listo_para_generar"])
        self.assertEqual(body["alertas"], [])

    def test_summary_uses_real_terrain_area_and_reports_exact_overcapacity(self) -> None:
        self._guardar_terreno(self.proyecto_id, TERRENO_AREA_REAL_MENOR)
        self._crear_espacio(
            self.proyecto_id,
            "Sala de lectura",
            "social",
            80,
            personalizado=True,
        )

        status, body, _ = self._request(
            "GET", self._ruta_resumen(self.proyecto_id), cookie=self.duena
        )

        self.assertEqual(status, 200)
        self._assert_summary(body)
        self.assertEqual(body["terreno"]["area_construible_planta"], 72.0)
        self.assertEqual(body["totales"]["total_espacios"], 1)
        self.assertEqual(body["totales"]["area_solicitada"], 80.0)
        self.assertEqual(body["totales"]["area_construible_planta"], 72.0)
        self.assertEqual(body["totales"]["area_construible_total"], 72.0)
        self.assertAlmostEqual(body["totales"]["porcentaje_ocupacion"], 111.11, places=2)
        self.assertFalse(body["listo_para_generar"])
        exceso = next(
            alerta
            for alerta in body["alertas"]
            if alerta["seccion"] == "espacios" and alerta["nivel"] == "error"
        )
        self.assertRegex(exceso["mensaje"], r"(?<!\d)8(?:[.,]0{1,2})?(?!\d)")

    def test_architect_can_read_summary_but_another_owner_cannot(self) -> None:
        self._guardar_terreno(self.proyecto_id, TERRENO_REGULAR)
        self._crear_espacio(self.proyecto_id, "Sala", "social", 18)

        status, architect_body, _ = self._request(
            "GET", self._ruta_resumen(self.proyecto_id), cookie=self.arquitecto
        )
        self.assertEqual(status, 200)
        self._assert_summary(architect_body)
        self.assertEqual(architect_body["proyecto"]["proyecto_id"], self.proyecto_id)

        status, denied, _ = self._request(
            "GET", self._ruta_resumen(self.proyecto_id), cookie=self.otro
        )
        self.assertEqual(status, 404)
        self.assertFalse(denied["ok"])


if __name__ == "__main__":
    unittest.main()
