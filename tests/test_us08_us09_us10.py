"""US-09 rules and HTTP boundaries; US-08/10 exports are covered in the E2E."""
from unittest.mock import patch

from test_us05_us06_us07_layout import _ServidorPropuestaHTTP, TERRENO_BASE, _preferencias
from src.models.revision_dao import RevisionDAO
from src.models.notificacion_dao import NotificacionDAO


class TestRevisionHTTP(_ServidorPropuestaHTTP):
    def setUp(self):
        super().setUp()
        self._preparar_proyecto()
        status, body = self._generar()
        self.assertEqual(status, 201, body)
        self.version = body["version"]
        self.base = f"/api/proyectos/{self.proyecto_id}"

    def aceptar(self):
        status, body, _ = self._request("POST", f"{self.base}/versiones/{self.version['version_id']}/aceptar", {"confirmado": True}, self.duena)
        self.assertEqual(status, 200, body)

    def revisar(self, payload=None, cookie=None):
        return self._request("POST", f"{self.base}/revision", payload or {"decision": "APROBADO"}, cookie or self.arquitecto)

    def ficha(self):
        status, body, _ = self._request("GET", self.base + "/auditoria", cookie=self.arquitecto)
        self.assertEqual(status, 200, body)
        return body

    def test_solo_arquitecto_y_version_aceptada(self):
        self.assertEqual(self.revisar(cookie=self.duena)[0], 403)
        self.assertEqual(self.revisar()[0], 422)
        self.assertEqual(self._request("POST", self.base + "/revision", {"decision": "APROBADO"})[0], 401)
        self.aceptar()
        self.assertEqual(self.revisar({"decision": "APROBADO", "version_id": "otra-version"})[0], 422)
        self.assertEqual(self.ficha()["revisiones"], [])

    def test_validacion_decision_y_observaciones(self):
        self.aceptar()
        for decision in ("aprobado", "BORRADOR", None, [], {}):
            self.assertEqual(self.revisar({"decision": decision})[0], 400)
        for comentario in ("", " " * 25, "x" * 19, 20, None):
            status, body, _ = self.revisar({"decision": "REQUIERE_AJUSTES", "comentarios_tecnicos": comentario})
            self.assertEqual(status, 400, body)
            self.assertIn("comentarios_tecnicos", body["campos"])
        self.assertEqual(self.ficha()["revisiones"], [])
        self.assertEqual(self.revisar({"decision": "REQUIERE_AJUSTES", "comentarios_tecnicos": "x" * 20})[0], 201)

    def test_ficha_historial_estados_y_notificacion_privada(self):
        self.aceptar()
        self.assertEqual(self._request("GET", self.base + "/auditoria", cookie=self.otro)[0], 404)
        self.assertEqual(self._request("GET", self.base + "/auditoria", cookie=self.duena)[0], 200)
        for decision in ("REQUIERE_AJUSTES", "APROBADO"):
            status, body, _ = self.revisar({"decision": decision, "comentarios_tecnicos": "Corregir ventilación de los dormitorios."})
            self.assertEqual(status, 201, body)
        ficha = self.ficha()
        self.assertTrue(ficha["terreno"]["area_construible"] > 0)
        self.assertEqual(len(ficha["espacios"]), 5)
        self.assertIsNotNone(ficha["preferencias"])
        self.assertEqual(ficha["version_aceptada"]["estado"], "ACEPTADA")
        self.assertEqual(ficha["proyecto"]["estado"], "APROBADO")
        self.assertEqual(ficha["propuesta"]["estado"], "APROBADO")
        self.assertEqual([r["decision"] for r in ficha["revisiones"]], ["APROBADO", "REQUIERE_AJUSTES"])
        self.assertEqual(ficha["revisiones"][0]["arquitecto_nombre"], "Arq. Carla")
        self.assertTrue(ficha["revisiones"][0]["fecha_revision"])
        _, body, _ = self._request("GET", "/api/notificaciones", cookie=self.duena)
        self.assertEqual(len(body["notificaciones"]), 2)
        n = body["notificaciones"][0]
        self.assertFalse(n["leida"])
        self.assertIn("APROBADO", n["mensaje"])
        for usuario in (self.otro, self.arquitecto):
            self.assertEqual(self._request("GET", "/api/notificaciones", cookie=usuario)[1]["notificaciones"], [])
            self.assertEqual(self._request("POST", f"/api/notificaciones/{n['notificacion_id']}/leer", {}, usuario)[0], 404)
        for _ in range(2):
            self.assertEqual(self._request("POST", f"/api/notificaciones/{n['notificacion_id']}/leer", {}, self.duena)[0], 200)
        self.assertTrue(self._request("GET", "/api/notificaciones", cookie=self.duena)[1]["notificaciones"][0]["leida"])

    def test_dictamen_preserva_requisitos_y_estado_al_regenerar(self):
        self.aceptar()
        original = self.ficha()
        espacio_id = original["espacios"][0]["espacio_id"]
        for decision in ("REQUIERE_AJUSTES", "APROBADO"):
            with self.subTest(decision=decision):
                self.assertEqual(self.revisar({"decision": decision, "comentarios_tecnicos": "Revisar ventilación natural."})[0], 201)
                for method, path, payload in (
                    ("PUT", "terreno", {**TERRENO_BASE, "orientacion": "SUR"}),
                    ("POST", "espacios", {"tipo": "Cocina", "zona": "servicio", "cantidad": 1, "area_deseada": 12}),
                    ("PUT", f"espacios/{espacio_id}", {"tipo": "Sala", "zona": "social", "cantidad": 1, "area_deseada": 21}),
                    ("DELETE", f"espacios/{espacio_id}", None),
                    ("PUT", "preferencias", {**_preferencias(), "estacionamientos": 2}),
                ):
                    status, body, _ = self._request(method, f"{self.base}/{path}", payload, self.duena)
                    self.assertEqual(status, 422, body)
                status, body, _ = self._request("POST", f"{self.base}/propuesta/regenerar", cookie=self.duena)
                self.assertEqual(status, 201, body)
                self.assertEqual(body["propuesta"]["estado"], decision)
                ficha = self.ficha()
                self.assertEqual(ficha["proyecto"]["estado"], decision)
                self.assertEqual(ficha["propuesta"]["estado"], decision)
                for key in ("terreno", "espacios", "preferencias", "version_aceptada"):
                    self.assertEqual(ficha[key], original[key])

    def test_transaccion_revierte_revision_estados_y_notificacion(self):
        self.aceptar()
        for dao in (RevisionDAO, NotificacionDAO):
            with patch.object(dao, "crear", side_effect=RuntimeError("fallo simulado")):
                self.assertEqual(self.revisar()[0], 500)
            ficha = self.ficha()
            self.assertEqual(ficha["revisiones"], [])
            self.assertEqual(ficha["proyecto"]["estado"], "ACEPTADA_PENDIENTE_REVISION")
            self.assertEqual(ficha["propuesta"]["estado"], "ACEPTADA_PENDIENTE_REVISION")
            self.assertEqual(self._request("GET", "/api/notificaciones", cookie=self.duena)[1]["notificaciones"], [])
