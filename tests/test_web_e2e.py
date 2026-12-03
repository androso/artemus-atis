"""Prueba integral End-to-End sobre el servidor HTTP real de Artemus App."""

from __future__ import annotations

import json
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from src.bootstrap import crear_aplicacion
from src.views.web_server import crear_servidor_http


class TestArtemusWebE2E(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.ctx = crear_aplicacion(
            db_path=":memory:",
            directorio_exportacion=self.tmpdir.name,
            jwt_secret="e2e-secret",
        )
        self.server = crear_servidor_http(self.ctx.views, host="127.0.0.1", port=0)
        self.port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.ctx.cerrar()
        self.tmpdir.cleanup()

    def _req(
        self,
        method: str,
        path: str,
        body: dict | None = None,
        token: str | None = None,
    ) -> tuple[int, bytes, dict[str, str]]:
        headers = {}
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        if token:
            headers["Authorization"] = f"Bearer {token}"
        req = Request(f"{self.base_url}{path}", data=data, headers=headers, method=method)
        try:
            with urlopen(req, timeout=5) as resp:
                return resp.status, resp.read(), dict(resp.headers)
        except HTTPError as err:
            try:
                return err.code, err.read(), dict(err.headers)
            finally:
                err.close()

    def test_flujo_completo_us01_a_us10_via_http(self) -> None:
        # 0. HTML principal y estáticos cargan correctamente
        st_html, html_bytes, _ = self._req("GET", "/")
        self.assertEqual(st_html, 200)
        self.assertIn(b"Artemus App", html_bytes)

        # 1. US-01: Registro propietario y arquitecto
        st, raw, _ = self._req(
            "POST",
            "/api/auth/register",
            {
                "nombre_completo": "Steisy Benítez",
                "correo": "steisy.e2e@artemus.app",
                "contrasena": "Artemus2026!",
                "rol": "PROPIETARIO",
            },
        )
        self.assertEqual(st, 201)
        owner_token = json.loads(raw)["token"]

        st, raw, _ = self._req(
            "POST",
            "/api/auth/register",
            {
                "nombre_completo": "Arq. Isaac Medrano",
                "correo": "isaac.e2e@artemus.app",
                "contrasena": "Artemus2026!",
                "rol": "ARQUITECTO",
            },
        )
        self.assertEqual(st, 201)
        arch_token = json.loads(raw)["token"]

        # 2. Crear proyecto
        st, raw, _ = self._req(
            "POST",
            "/api/proyectos",
            {"nombre": "Villa Oriente", "descripcion": "Casa conceptual 2D"},
            token=owner_token,
        )
        self.assertEqual(st, 201)
        pid = json.loads(raw)["proyecto"]["id"]

        # 3. US-02: Terreno
        st, raw, _ = self._req(
            "POST",
            f"/api/proyectos/{pid}/terreno",
            {"frente": 12, "fondo": 18, "area_total": 216, "retiro": 1, "orientacion": "NORTE"},
            token=owner_token,
        )
        self.assertEqual(st, 200)

        # 4. US-03: Espacios
        for esp in [
            {"tipo": "Sala-Comedor", "zona": "social", "cantidad": 1, "area_deseada": 26},
            {"tipo": "Cocina", "zona": "servicio", "cantidad": 1, "area_deseada": 12},
            {"tipo": "Dormitorio Principal", "zona": "privada", "cantidad": 1, "area_deseada": 16},
            {"tipo": "Dormitorio Secundario", "zona": "privada", "cantidad": 1, "area_deseada": 12},
            {"tipo": "Baño Completo", "zona": "servicio", "cantidad": 1, "area_deseada": 5},
        ]:
            st, _, _ = self._req("POST", f"/api/proyectos/{pid}/espacios", esp, token=owner_token)
            self.assertEqual(st, 201)

        # 5. US-04: Preferencias
        st, _, _ = self._req(
            "POST",
            f"/api/proyectos/{pid}/preferencias",
            {"estilo": "Moderno", "numero_plantas": 1, "estacionamientos": 2, "ampliacion": True},
            token=owner_token,
        )
        self.assertEqual(st, 200)

        # 6. US-10: Resumen
        st, raw, _ = self._req("GET", f"/api/proyectos/{pid}/resumen", token=owner_token)
        self.assertEqual(st, 200)
        self.assertTrue(json.loads(raw)["resumen"]["requisitos_completos"])

        # 7. US-05: Generar propuesta v1
        st, raw, _ = self._req("POST", f"/api/proyectos/{pid}/propuesta/generar", {}, token=owner_token)
        self.assertEqual(st, 201)
        v1 = json.loads(raw)["version"]
        self.assertEqual(v1["numero"], 1)

        # 8. US-06: Regenerar v2
        st, raw, _ = self._req("POST", f"/api/proyectos/{pid}/propuesta/regenerar", {}, token=owner_token)
        self.assertEqual(st, 201)
        v2 = json.loads(raw)["version"]
        self.assertEqual(v2["numero"], 2)

        # 9. US-07: Aceptar v2
        st, raw, _ = self._req(
            "POST",
            f"/api/proyectos/{pid}/versiones/{v2['id']}/aceptar",
            {"confirmado": True},
            token=owner_token,
        )
        self.assertEqual(st, 200)

        # 10. US-08: Descargar PDF y DXF
        st_pdf, pdf_bytes, pdf_hdrs = self._req("GET", f"/api/proyectos/{pid}/exportar/pdf", token=owner_token)
        self.assertEqual(st_pdf, 200)
        self.assertTrue(pdf_bytes.startswith(b"%PDF-1.4"))
        self.assertIn(".pdf", pdf_hdrs.get("Content-Disposition", ""))

        st_dxf, dxf_bytes, dxf_hdrs = self._req("GET", f"/api/proyectos/{pid}/exportar/dxf", token=owner_token)
        self.assertEqual(st_dxf, 200)
        self.assertIn(b"MUROS", dxf_bytes)
        self.assertIn(".dxf", dxf_hdrs.get("Content-Disposition", ""))

        # 11. US-09: Arquitecto revisa y aprueba
        st, raw, _ = self._req("GET", "/api/proyectos", token=arch_token)
        self.assertEqual(st, 200)
        self.assertEqual(len(json.loads(raw)["proyectos"]), 1)

        st, raw, _ = self._req(
            "POST",
            f"/api/proyectos/{pid}/revision",
            {"decision": "APROBADO", "comentarios_tecnicos": "Distribución funcional correcta."},
            token=arch_token,
        )
        self.assertEqual(st, 201)

        # Propietario ve la notificación
        st, raw, _ = self._req("GET", "/api/notificaciones", token=owner_token)
        self.assertEqual(st, 200)
        self.assertEqual(json.loads(raw)["no_leidas"], 1)

        # Logout invalida sesión inmediatamente
        st, _, _ = self._req("POST", "/api/auth/logout", {}, token=owner_token)
        self.assertEqual(st, 200)
        st, _, _ = self._req("GET", "/api/auth/me", token=owner_token)
        self.assertEqual(st, 401)


if __name__ == "__main__":
    unittest.main()
