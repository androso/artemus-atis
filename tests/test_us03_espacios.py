"""HTTP integration coverage for US-03: required project spaces."""

from __future__ import annotations

import http.client
import json
import tempfile
import threading
import time
import unittest
from http.cookies import SimpleCookie
from pathlib import Path
from typing import Any

from src.views.web_server import create_server


AUTH_COOKIE = "artemus_session"
PASSWORD = "Artemus2026!"
SPACE_RESPONSE_KEYS = {
    "ok",
    "espacios",
    "catalogo",
    "area_total_solicitada",
    "area_maxima_construible",
    "sobreocupacion",
    "exceso_m2",
    "advertencia",
}
TERRENO_IRREGULAR = {
    "frente": 10,
    "fondo": 20,
    "area_total": 100,
    "orientacion": "NORTE",
    "retiro": 1,
}


class TestUS03EspaciosHTTP(unittest.TestCase):
    """Exercise catalog, CRUD, validation, and project permissions over HTTP."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory(prefix="artemus-us03-")
        self.addCleanup(temp_dir.cleanup)
        self.server = create_server(
            host="127.0.0.1",
            port=0,
            db_path=str(Path(temp_dir.name) / "us03.sqlite3"),
            jwt_secret="us03-espacios-test-secret-with-at-least-32-bytes",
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
    def _ruta_espacios(proyecto_id: str, espacio_id: str | None = None) -> str:
        ruta = f"/api/proyectos/{proyecto_id}/espacios"
        return f"{ruta}/{espacio_id}" if espacio_id is not None else ruta

    def _assert_envelope(self, body: dict[str, Any]) -> None:
        self.assertEqual(set(body), SPACE_RESPONSE_KEYS)
        self.assertTrue(body["ok"])
        self.assertIsInstance(body["espacios"], list)
        self.assertIsInstance(body["catalogo"], list)

    def _catalogo(self, body: dict[str, Any]) -> dict[str, dict[str, Any]]:
        self.assertIsInstance(body["catalogo"], list)
        return {entry["tipo"]: entry for entry in body["catalogo"]}

    def _guardar_espacio(
        self,
        proyecto_id: str,
        payload: dict[str, Any],
        cookie: str | None = None,
    ) -> dict[str, Any]:
        status, body, _ = self._request(
            "POST", self._ruta_espacios(proyecto_id), payload, cookie or self.duena
        )
        self.assertEqual(status, 201, body)
        self._assert_envelope(body)
        return body

    def _espacio_por_tipo(self, body: dict[str, Any], tipo: str) -> dict[str, Any]:
        return next(espacio for espacio in body["espacios"] if espacio["tipo"] == tipo)

    def test_catalogo_esta_zonificado_y_expone_minimos_del_espacio_estandar(self) -> None:
        status, body, _ = self._request(
            "GET", self._ruta_espacios(self.proyecto_id), cookie=self.duena
        )

        self.assertEqual(status, 200)
        self._assert_envelope(body)
        catalogo = self._catalogo(body)
        self.assertEqual(set(catalogo["Sala"]), {"tipo", "zona", "area_minima", "area_sugerida"})
        self.assertEqual(catalogo["Sala"], {
            "tipo": "Sala",
            "zona": "social",
            "area_minima": 12.0,
            "area_sugerida": 18.0,
        })
        self.assertTrue({"social", "privada", "servicio"}.issubset(
            {entry["zona"] for entry in body["catalogo"]}
        ))
        self.assertEqual(body["area_total_solicitada"], 0.0)
        self.assertIsNone(body["area_maxima_construible"])
        self.assertFalse(body["sobreocupacion"])
        self.assertEqual(body["exceso_m2"], 0.0)

    def test_propietaria_crea_consulta_edita_y_elimina_espacios_estandar_y_personalizados(self) -> None:
        status, inicial, _ = self._request(
            "GET", self._ruta_espacios(self.proyecto_id), cookie=self.duena
        )
        self.assertEqual(status, 200)
        self._assert_envelope(inicial)
        self.assertEqual(inicial["espacios"], [])

        estandar = self._guardar_espacio(
            self.proyecto_id,
            {"tipo": "Sala", "zona": "social", "cantidad": 1, "area_deseada": 18},
        )
        sala = self._espacio_por_tipo(estandar, "Sala")
        self.assertEqual(sala["zona"], "social")
        self.assertFalse(sala["es_personalizado"])
        self.assertEqual((sala["cantidad"], sala["area_deseada"]), (1, 18.0))
        sala_id = sala["espacio_id"]

        personalizado = self._guardar_espacio(
            self.proyecto_id,
            {
                "tipo": "Estudio de música",
                "zona": "privada",
                "cantidad": 1,
                "area_deseada": 10,
                "es_personalizado": True,
            },
        )
        estudio = self._espacio_por_tipo(personalizado, "Estudio de música")
        self.assertTrue(estudio["es_personalizado"])
        self.assertEqual(estudio["zona"], "privada")
        estudio_id = estudio["espacio_id"]

        status, consultados, _ = self._request(
            "GET", self._ruta_espacios(self.proyecto_id), cookie=self.duena
        )
        self.assertEqual(status, 200)
        self._assert_envelope(consultados)
        self.assertEqual({item["espacio_id"] for item in consultados["espacios"]}, {sala_id, estudio_id})

        status, editados, _ = self._request(
            "PUT",
            self._ruta_espacios(self.proyecto_id, sala_id),
            {"tipo": "Sala", "zona": "social", "cantidad": 2, "area_deseada": 20},
            self.duena,
        )
        self.assertEqual(status, 200)
        self._assert_envelope(editados)
        sala_editada = self._espacio_por_tipo(editados, "Sala")
        self.assertEqual(sala_editada["espacio_id"], sala_id)
        self.assertEqual((sala_editada["cantidad"], sala_editada["area_deseada"]), (2, 20.0))

        status, editado_personalizado, _ = self._request(
            "PUT",
            self._ruta_espacios(self.proyecto_id, estudio_id),
            {
                "tipo": "Estudio de música",
                "zona": "servicio",
                "cantidad": 2,
                "area_deseada": 12,
                "es_personalizado": True,
            },
            self.duena,
        )
        self.assertEqual(status, 200)
        self._assert_envelope(editado_personalizado)
        estudio_editado = self._espacio_por_tipo(editado_personalizado, "Estudio de música")
        self.assertEqual(estudio_editado["espacio_id"], estudio_id)
        self.assertEqual((estudio_editado["zona"], estudio_editado["cantidad"]), ("servicio", 2))
        self.assertEqual(estudio_editado["area_deseada"], 12.0)

        for espacio_id in (sala_id, estudio_id):
            with self.subTest(espacio_id=espacio_id):
                status, eliminado, _ = self._request(
                    "DELETE", self._ruta_espacios(self.proyecto_id, espacio_id), cookie=self.duena
                )
                self.assertEqual(status, 200)
                self._assert_envelope(eliminado)
        status, final, _ = self._request(
            "GET", self._ruta_espacios(self.proyecto_id), cookie=self.duena
        )
        self.assertEqual(status, 200)
        self.assertEqual(final["espacios"], [])
        self.assertEqual(final["area_total_solicitada"], 0.0)

    def test_validacion_exige_area_minima_y_cantidad_entera_de_uno_a_diez(self) -> None:
        casos = (
            (
                "mínimo del catálogo",
                {"tipo": "Sala", "zona": "social", "cantidad": 1, "area_deseada": 11.99},
                "area_deseada",
            ),
            (
                "mínimo personalizado",
                {
                    "tipo": "Despensa",
                    "zona": "servicio",
                    "cantidad": 1,
                    "area_deseada": 1.99,
                    "es_personalizado": True,
                },
                "area_deseada",
            ),
            (
                "cantidad cero",
                {"tipo": "Sala", "zona": "social", "cantidad": 0, "area_deseada": 12},
                "cantidad",
            ),
            (
                "cantidad mayor al máximo",
                {"tipo": "Sala", "zona": "social", "cantidad": 11, "area_deseada": 12},
                "cantidad",
            ),
            (
                "cantidad fraccionaria",
                {"tipo": "Sala", "zona": "social", "cantidad": 1.5, "area_deseada": 12},
                "cantidad",
            ),
        )
        for etiqueta, payload, campo in casos:
            with self.subTest(caso=etiqueta):
                status, body, _ = self._request(
                    "POST", self._ruta_espacios(self.proyecto_id), payload, self.duena
                )
                self.assertEqual(status, 400)
                self.assertFalse(body["ok"])
                self.assertIn(campo, body["campos"])

        status, sin_cambios, _ = self._request(
            "GET", self._ruta_espacios(self.proyecto_id), cookie=self.duena
        )
        self.assertEqual(status, 200)
        self.assertEqual(sin_cambios["espacios"], [])

    def test_borrador_sin_terreno_permite_espacio_y_calcula_exceso_al_guardar_terreno(self) -> None:
        ruta_espacios = self._ruta_espacios(self.proyecto_id)
        status, inicial, _ = self._request("GET", ruta_espacios, cookie=self.duena)
        self.assertEqual(status, 200)
        self.assertIsNone(inicial["area_maxima_construible"])
        self.assertFalse(inicial["sobreocupacion"])
        self.assertEqual(inicial["exceso_m2"], 0.0)

        guardado = self._guardar_espacio(
            self.proyecto_id,
            {
                "tipo": "Programa de usos múltiples",
                "zona": "social",
                "cantidad": 1,
                "area_deseada": 80,
                "es_personalizado": True,
            },
        )
        self.assertEqual(guardado["area_total_solicitada"], 80.0)
        self.assertIsNone(guardado["area_maxima_construible"])
        self.assertFalse(guardado["sobreocupacion"])
        self.assertEqual(guardado["exceso_m2"], 0.0)

        status, terreno, _ = self._request(
            "PUT",
            f"/api/proyectos/{self.proyecto_id}/terreno",
            TERRENO_IRREGULAR,
            self.duena,
        )
        self.assertEqual(status, 200)
        self.assertEqual(terreno["terreno"]["area_construible_planta"], 72.0)

        status, actualizado, _ = self._request("GET", ruta_espacios, cookie=self.duena)
        self.assertEqual(status, 200)
        self._assert_envelope(actualizado)
        self.assertEqual(actualizado["area_total_solicitada"], 80.0)
        self.assertEqual(actualizado["area_maxima_construible"], 72.0)
        self.assertTrue(actualizado["sobreocupacion"])
        self.assertEqual(actualizado["exceso_m2"], 8.0)
        self.assertTrue(actualizado["advertencia"])

    def test_arquitecto_puede_consultar_espacios_pero_no_mutarlos(self) -> None:
        creado = self._guardar_espacio(
            self.proyecto_id,
            {"tipo": "Sala", "zona": "social", "cantidad": 1, "area_deseada": 18},
        )
        sala_id = self._espacio_por_tipo(creado, "Sala")["espacio_id"]

        status, consultados, _ = self._request(
            "GET", self._ruta_espacios(self.proyecto_id), cookie=self.arquitecto
        )
        self.assertEqual(status, 200)
        self._assert_envelope(consultados)
        self.assertEqual([item["espacio_id"] for item in consultados["espacios"]], [sala_id])

        status, alta, _ = self._request(
            "POST",
            self._ruta_espacios(self.proyecto_id),
            {"tipo": "Baño", "zona": "servicio", "cantidad": 1, "area_deseada": 4},
            self.arquitecto,
        )
        self.assertEqual(status, 403)
        self.assertFalse(alta["ok"])

        status, edicion, _ = self._request(
            "PUT",
            self._ruta_espacios(self.proyecto_id, sala_id),
            {"tipo": "Sala", "zona": "social", "cantidad": 2, "area_deseada": 20},
            self.arquitecto,
        )
        self.assertEqual(status, 403)
        self.assertFalse(edicion["ok"])

        status, eliminacion, _ = self._request(
            "DELETE", self._ruta_espacios(self.proyecto_id, sala_id), cookie=self.arquitecto
        )
        self.assertEqual(status, 403)
        self.assertFalse(eliminacion["ok"])

        status, propietario, _ = self._request(
            "GET", self._ruta_espacios(self.proyecto_id), cookie=self.duena
        )
        self.assertEqual(status, 200)
        self.assertEqual(self._espacio_por_tipo(propietario, "Sala")["cantidad"], 1)

    def test_espacio_de_otro_proyecto_no_se_puede_editar_ni_eliminar_por_su_id(self) -> None:
        otro_proyecto_id = self._crear_proyecto("Casa Ana 2", self.duena)
        creado = self._guardar_espacio(
            otro_proyecto_id,
            {"tipo": "Sala", "zona": "social", "cantidad": 1, "area_deseada": 18},
        )
        sala = self._espacio_por_tipo(creado, "Sala")
        sala_id = sala["espacio_id"]

        for method, payload in (
            (
                "PUT",
                {"tipo": "Sala", "zona": "social", "cantidad": 3, "area_deseada": 30},
            ),
            ("DELETE", None),
        ):
            with self.subTest(method=method):
                status, body, _ = self._request(
                    method,
                    self._ruta_espacios(self.proyecto_id, sala_id),
                    payload,
                    self.duena,
                )
                self.assertEqual(status, 404)
                self.assertFalse(body["ok"])

        status, lista_original, _ = self._request(
            "GET", self._ruta_espacios(otro_proyecto_id), cookie=self.duena
        )
        self.assertEqual(status, 200)
        sala_original = self._espacio_por_tipo(lista_original, "Sala")
        self.assertEqual(sala_original["espacio_id"], sala_id)
        self.assertEqual((sala_original["cantidad"], sala_original["area_deseada"]), (1, 18.0))

        status, ajeno, _ = self._request(
            "GET", self._ruta_espacios(otro_proyecto_id), cookie=self.otro
        )
        self.assertEqual(status, 404)
        self.assertFalse(ajeno["ok"])


if __name__ == "__main__":
    unittest.main()
