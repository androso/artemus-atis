"""HTTP integration coverage for US-04: housing preferences."""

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
TERRENO_IRREGULAR = {
    "frente": 10,
    "fondo": 20,
    "area_total": 100,
    "orientacion": "NORTE",
    "retiro": 1,
}


class TestUS04PreferenciasHTTP(unittest.TestCase):
    """Exercise preference persistence, validation, ownership and floor assignments."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory(prefix="artemus-us04-")
        self.addCleanup(temp_dir.cleanup)
        self.db_path = str(Path(temp_dir.name) / "us04.sqlite3")
        self.jwt_secret = "us04-preferencias-test-secret-with-at-least-32-bytes"
        self.server: Any = None
        self.server_thread: threading.Thread | None = None
        self._iniciar_servidor()
        self.addCleanup(self._detener_servidor)
        self._esperar_servidor()
        self.duena = self._registrar_usuario("Ana Dueña", "ana@example.com", "PROPIETARIO")
        self.otro = self._registrar_usuario("Beto Vecino", "beto@example.com", "PROPIETARIO")
        self.arquitecto = self._registrar_usuario("Arq. Carla", "carla@example.com", "ARQUITECTO")
        self.proyecto_id = self._crear_proyecto("Casa Ana", self.duena)

    def _iniciar_servidor(self) -> None:
        self.server = create_server(
            host="127.0.0.1",
            port=0,
            db_path=self.db_path,
            jwt_secret=self.jwt_secret,
        )
        self.port = self.server.server_address[1]
        self.server_thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.server_thread.start()

    def _detener_servidor(self) -> None:
        if self.server is not None:
            self.server.shutdown()
            if self.server_thread is not None:
                self.server_thread.join(timeout=5)
            self.server.server_close()
            self.server = None
            self.server_thread = None

    def _reiniciar_servidor(self) -> None:
        self._detener_servidor()
        self._iniciar_servidor()
        self._esperar_servidor()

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
    def _ruta_preferencias(proyecto_id: str) -> str:
        return f"/api/proyectos/{proyecto_id}/preferencias"

    @staticmethod
    def _ruta_espacios(proyecto_id: str) -> str:
        return f"/api/proyectos/{proyecto_id}/espacios"

    def _estilo_valido(self) -> str:
        status, body, _ = self._request(
            "GET", self._ruta_preferencias(self.proyecto_id), cookie=self.duena
        )
        self.assertEqual(status, 200)
        estilos = body["estilos"]
        self.assertTrue(estilos)
        estilo = estilos[0]
        if isinstance(estilo, dict):
            return str(estilo.get("estilo", estilo.get("nombre", estilo.get("valor"))))
        return str(estilo)

    def _preferencia_payload(
        self,
        numero_plantas: int = 1,
        estacionamientos: int = 0,
        distribucion_niveles: dict[str, int] | None = None,
        **overrides: Any,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "estilo": self._estilo_valido(),
            "numero_plantas": numero_plantas,
            "estacionamientos": estacionamientos,
            "ampliacion": False,
            "distribucion_niveles": distribucion_niveles or {},
        }
        payload.update(overrides)
        return payload

    def _guardar_preferencias(
        self,
        proyecto_id: str,
        payload: dict[str, Any],
        cookie: str | None = None,
        expected_status: int = 200,
    ) -> dict[str, Any]:
        status, body, _ = self._request(
            "PUT", self._ruta_preferencias(proyecto_id), payload, cookie or self.duena
        )
        self.assertEqual(status, expected_status, body)
        return body

    def _crear_espacio(
        self,
        proyecto_id: str,
        tipo: str,
        cookie: str | None = None,
        area_deseada: float = 18,
    ) -> str:
        status, body, _ = self._request(
            "POST",
            self._ruta_espacios(proyecto_id),
            {
                "tipo": tipo,
                "zona": "social",
                "cantidad": 1,
                "area_deseada": area_deseada,
                "es_personalizado": True,
            },
            cookie or self.duena,
        )
        self.assertEqual(status, 201, body)
        return str(next(item["espacio_id"] for item in body["espacios"] if item["tipo"] == tipo))

    def _leer_preferencias(self, proyecto_id: str | None = None, cookie: str | None = None) -> dict[str, Any]:
        status, body, _ = self._request(
            "GET",
            self._ruta_preferencias(proyecto_id or self.proyecto_id),
            cookie=cookie or self.duena,
        )
        self.assertEqual(status, 200, body)
        self.assertTrue(body["ok"])
        return body

    def test_preferencias_se_guardan_y_sobreviven_a_reiniciar_el_servidor(self) -> None:
        preferencias = self._preferencia_payload(
            numero_plantas=3,
            estacionamientos=10,
            ampliacion=True,
        )
        guardadas = self._guardar_preferencias(self.proyecto_id, preferencias)
        self.assertTrue(guardadas["ok"])
        self.assertEqual(
            guardadas["preferencias"],
            {
                "estilo": preferencias["estilo"],
                "numero_plantas": 3,
                "estacionamientos": 10,
                "ampliacion": True,
                "distribucion_niveles": {},
            },
        )

        self._reiniciar_servidor()
        recargadas = self._leer_preferencias()
        self.assertEqual(recargadas["preferencias"], guardadas["preferencias"])

    def test_validacion_rechaza_cantidades_fuera_de_rango_y_tipo_invalido_sin_guardar(self) -> None:
        casos = (
            ("plantas por debajo del mínimo", {"numero_plantas": 0}, "numero_plantas"),
            ("plantas por encima del máximo", {"numero_plantas": 4}, "numero_plantas"),
            ("plantas fraccionarias", {"numero_plantas": 1.5}, "numero_plantas"),
            ("estacionamientos negativos", {"estacionamientos": -1}, "estacionamientos"),
            ("estacionamientos sobre el máximo", {"estacionamientos": 11}, "estacionamientos"),
            ("estacionamientos fraccionarios", {"estacionamientos": 1.5}, "estacionamientos"),
            ("plantas nulas", {"numero_plantas": None}, "numero_plantas"),
            ("estacionamientos nulos", {"estacionamientos": None}, "estacionamientos"),
            ("estilo ajeno al catálogo", {"estilo": "Estilo inexistente"}, "estilo"),
            ("ampliación no booleana", {"ampliacion": "sí"}, "ampliacion"),
        )
        for etiqueta, cambios, campo in casos:
            with self.subTest(caso=etiqueta):
                status, body, _ = self._request(
                    "PUT",
                    self._ruta_preferencias(self.proyecto_id),
                    self._preferencia_payload(**cambios),
                    self.duena,
                )
                self.assertEqual(status, 400)
                self.assertFalse(body["ok"])
                self.assertIn(campo, body["campos"])

        for campo in ("numero_plantas", "estacionamientos"):
            with self.subTest(campo_omitido=campo):
                payload = self._preferencia_payload()
                payload.pop(campo)
                status, body, _ = self._request(
                    "PUT",
                    self._ruta_preferencias(self.proyecto_id),
                    payload,
                    self.duena,
                )
                self.assertEqual(status, 400)
                self.assertFalse(body["ok"])
                self.assertIn(campo, body["campos"])

        self.assertIsNone(self._leer_preferencias()["preferencias"])

    def test_preferencias_quedan_aisladas_por_proyecto_y_arquitecto_solo_puede_leer(self) -> None:
        otro_proyecto = self._crear_proyecto("Casa Ana 2", self.duena)
        preferencias_a = self._preferencia_payload(numero_plantas=2, estacionamientos=1)
        preferencias_b = self._preferencia_payload(numero_plantas=3, estacionamientos=3, ampliacion=True)
        self._guardar_preferencias(self.proyecto_id, preferencias_a)
        self._guardar_preferencias(otro_proyecto, preferencias_b)

        leidas_a = self._leer_preferencias(self.proyecto_id)["preferencias"]
        leidas_b = self._leer_preferencias(otro_proyecto)["preferencias"]
        self.assertEqual(leidas_a["numero_plantas"], 2)
        self.assertEqual(leidas_b["numero_plantas"], 3)
        self.assertNotEqual(leidas_a["estacionamientos"], leidas_b["estacionamientos"])

        arquitecto = self._leer_preferencias(self.proyecto_id, self.arquitecto)
        self.assertEqual(arquitecto["preferencias"], leidas_a)
        status, rechazo, _ = self._request(
            "PUT",
            self._ruta_preferencias(self.proyecto_id),
            self._preferencia_payload(numero_plantas=1),
            self.arquitecto,
        )
        self.assertEqual(status, 403)
        self.assertFalse(rechazo["ok"])
        self.assertEqual(self._leer_preferencias(self.proyecto_id)["preferencias"], leidas_a)

        status, ajeno, _ = self._request(
            "GET", self._ruta_preferencias(self.proyecto_id), cookie=self.otro
        )
        self.assertEqual(status, 404)
        self.assertFalse(ajeno["ok"])
        status, ajeno, _ = self._request(
            "PUT",
            self._ruta_preferencias(self.proyecto_id),
            self._preferencia_payload(numero_plantas=1),
            self.otro,
        )
        self.assertEqual(status, 404)
        self.assertFalse(ajeno["ok"])

    def test_asignaciones_se_persisten_para_vivienda_de_varias_plantas(self) -> None:
        sala_id = self._crear_espacio(self.proyecto_id, "Estudio asignable")
        dormitorio_id = self._crear_espacio(self.proyecto_id, "Taller asignable")
        distribucion = {sala_id: 1, dormitorio_id: 2}

        guardadas = self._guardar_preferencias(
            self.proyecto_id,
            self._preferencia_payload(numero_plantas=2, distribucion_niveles=distribucion),
        )
        self.assertEqual(guardadas["preferencias"]["distribucion_niveles"], distribucion)
        recargadas = self._leer_preferencias()["preferencias"]
        self.assertEqual(recargadas["distribucion_niveles"], distribucion)

        for nivel_invalido in (0, 3, 1.5):
            with self.subTest(nivel_invalido=nivel_invalido):
                status, rechazo, _ = self._request(
                    "PUT",
                    self._ruta_preferencias(self.proyecto_id),
                    self._preferencia_payload(
                        numero_plantas=2,
                        distribucion_niveles={sala_id: nivel_invalido},
                    ),
                    self.duena,
                )
                self.assertEqual(status, 400)
                self.assertFalse(rechazo["ok"])
                self.assertEqual(self._leer_preferencias()["preferencias"], recargadas)

    def test_reducir_plantas_exige_reasignacion_explicita_y_falla_sin_cambios(self) -> None:
        sala_id = self._crear_espacio(self.proyecto_id, "Sala nivel alto")
        dormitorio_id = self._crear_espacio(self.proyecto_id, "Dormitorio nivel alto")
        self._guardar_preferencias(
            self.proyecto_id,
            self._preferencia_payload(
                numero_plantas=3,
                estacionamientos=2,
                ampliacion=True,
                distribucion_niveles={sala_id: 3, dormitorio_id: 2},
            ),
        )

        for plantas_actuales, nuevas_plantas, asignacion_inicial, asignacion_nueva in (
            (3, 2, 3, 2),
            (2, 1, 2, 1),
        ):
            with self.subTest(reduccion=f"{plantas_actuales}->{nuevas_plantas}"):
                antes = self._leer_preferencias()["preferencias"]
                requeridos = {
                    espacio_id: asignacion_inicial
                    for espacio_id, nivel in antes["distribucion_niveles"].items()
                    if nivel > nuevas_plantas
                }
                self.assertTrue(requeridos)

                status, body, _ = self._request(
                    "PUT",
                    self._ruta_preferencias(self.proyecto_id),
                    self._preferencia_payload(
                        numero_plantas=nuevas_plantas,
                        estacionamientos=10,
                        ampliacion=False,
                    ),
                    self.duena,
                )
                self.assertEqual(status, 400)
                self.assertFalse(body["ok"])
                despues_del_rechazo = self._leer_preferencias()["preferencias"]
                self.assertEqual(despues_del_rechazo["numero_plantas"], plantas_actuales)
                self.assertEqual(despues_del_rechazo, antes)

                reasignacion = {espacio_id: asignacion_nueva for espacio_id in requeridos}
                actualizadas = self._guardar_preferencias(
                    self.proyecto_id,
                    self._preferencia_payload(
                        numero_plantas=nuevas_plantas,
                        distribucion_niveles=reasignacion,
                    ),
                )
                preferencia_actualizada = actualizadas["preferencias"]
                self.assertEqual(preferencia_actualizada["numero_plantas"], nuevas_plantas)
                mapa_esperado = {
                    espacio_id: reasignacion.get(espacio_id, nivel)
                    for espacio_id, nivel in antes["distribucion_niveles"].items()
                }
                self.assertEqual(preferencia_actualizada["distribucion_niveles"], mapa_esperado)

    def test_rechaza_asignaciones_a_espacios_de_otro_proyecto_sin_alterar_preferencias(self) -> None:
        otro_proyecto = self._crear_proyecto("Casa Ana 2", self.duena)
        espacio_ajeno = self._crear_espacio(otro_proyecto, "Estudio del otro proyecto")
        actuales = self._guardar_preferencias(
            self.proyecto_id,
            self._preferencia_payload(numero_plantas=2, estacionamientos=1),
        )["preferencias"]

        status, rechazo, _ = self._request(
            "PUT",
            self._ruta_preferencias(self.proyecto_id),
            self._preferencia_payload(
                numero_plantas=2,
                estacionamientos=4,
                distribucion_niveles={espacio_ajeno: 1},
            ),
            self.duena,
        )
        self.assertEqual(status, 400)
        self.assertFalse(rechazo["ok"])
        self.assertEqual(self._leer_preferencias()["preferencias"], actuales)

    def test_balance_de_area_multiplica_capacidad_por_plantas_y_es_nulo_sin_terreno(self) -> None:
        self._guardar_preferencias(
            self.proyecto_id,
            self._preferencia_payload(numero_plantas=2),
        )
        ruta_espacios = self._ruta_espacios(self.proyecto_id)
        status, sin_terreno, _ = self._request("GET", ruta_espacios, cookie=self.duena)
        self.assertEqual(status, 200)
        self.assertIsNone(sin_terreno["area_maxima_construible"])

        self._crear_espacio(self.proyecto_id, "Programa de 80 metros", area_deseada=80)

        status, terreno, _ = self._request(
            "PUT",
            f"/api/proyectos/{self.proyecto_id}/terreno",
            TERRENO_IRREGULAR,
            self.duena,
        )
        self.assertEqual(status, 200, terreno)
        status, balance_dos_plantas, _ = self._request("GET", ruta_espacios, cookie=self.duena)
        self.assertEqual(status, 200)
        self.assertEqual(balance_dos_plantas["area_total_solicitada"], 80.0)
        self.assertEqual(balance_dos_plantas["area_maxima_construible"], 144.0)
        self.assertFalse(balance_dos_plantas["sobreocupacion"])

        self._guardar_preferencias(
            self.proyecto_id,
            self._preferencia_payload(numero_plantas=1),
        )
        status, balance_una_planta, _ = self._request("GET", ruta_espacios, cookie=self.duena)
        self.assertEqual(status, 200)
        self.assertEqual(balance_una_planta["area_maxima_construible"], 72.0)
        self.assertTrue(balance_una_planta["sobreocupacion"])
        self.assertEqual(balance_una_planta["exceso_m2"], 8.0)


if __name__ == "__main__":
    unittest.main()
