"""Complete US-01 to US-10 journey using a real ephemeral HTTP server."""
import http.client
from tempfile import TemporaryDirectory

from test_us05_us06_us07_layout import _ServidorPropuestaHTTP


class TestWebE2E(_ServidorPropuestaHTTP):
    def test_us01_a_us10_por_http(self):
        # setUp registers both roles and creates the project exclusively over HTTP.
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            c.request("GET", "/")
            res = c.getresponse()
            self.assertEqual(res.status, 200)
            self.assertIn("text/html", res.getheader("Content-Type"))
            self.assertIn(b"Artemus", res.read())
        finally:
            c.close()
        self._preparar_proyecto()  # US-02, US-03, US-04 via PUT/POST.
        base = f"/api/proyectos/{self.proyecto_id}"
        # Consolidated requirements (US-04 summary).
        status, summary, _ = self._request("GET", base + "/auditoria", cookie=self.duena)
        self.assertEqual(status, 200)
        self.assertIsNotNone(summary["terreno"])
        self.assertTrue(summary["espacios"])
        self.assertIsNotNone(summary["preferencias"])
        status, generated = self._generar()  # US-05.
        self.assertEqual(status, 201, generated)
        original = generated["version"]
        self.assertTrue(original["geometria"]["espacios"])
        vid = original["version_id"]
        rooms = original["geometria"]["espacios"]
        changes = [{k: room[k] for k in ("id", "x", "y", "ancho", "alto", "planta")} for room in rooms]
        # Swap the two secondary bedrooms: a real geometric edit with the same areas.
        secondary_ids = [r["id"] for r in rooms if r["tipo"] == "Dormitorio Secundario"]
        self.assertEqual(len(secondary_ids), 2)
        a, b = [c for c in changes if c["id"] in secondary_ids]
        old_a, old_b = dict(a), dict(b)
        for key in ("x", "y", "ancho", "alto"):
            a[key], b[key] = old_b[key], old_a[key]
        status, edited, _ = self._request("POST", f"{base}/versiones/{vid}/editar", {"espacios": changes}, self.duena)
        self.assertEqual(status, 201, edited)
        self.assertNotEqual(edited["version"]["version_id"], vid)
        status, restored, _ = self._request("POST", f"{base}/versiones/{vid}/restaurar", {}, self.duena)
        self.assertEqual(status, 201, restored)
        accepted_id = restored["version"]["version_id"]
        status, accepted, _ = self._request("POST", f"{base}/versiones/{accepted_id}/aceptar", {"confirmado": True}, self.duena)
        self.assertEqual(status, 200, accepted)
        self.assertEqual(accepted["version"]["estado"], "ACEPTADA")
        with TemporaryDirectory() as directory:
            # Export through the same real controller, writing artifacts into the temporary directory.
            controller = self.server.context.frm_generador_layout._exportacion_controller
            from pathlib import Path
            previous = controller._directorio
            controller._directorio = Path(directory)
            try:
                for fmt, mime in (("pdf", "application/pdf"), ("dxf", "application/dxf")):
                    c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
                    try:
                        c.request("GET", f"{base}/exportar/{fmt}?version_id={accepted_id}", headers={"Cookie": f"artemus_session={self.duena}"})
                        res = c.getresponse()
                        data = res.read()
                        self.assertEqual(res.status, 200)
                        self.assertEqual(res.getheader("Content-Type"), mime)
                        self.assertIn("attachment;", res.getheader("Content-Disposition"))
                        self.assertEqual(len(data), int(res.getheader("Content-Length")))
                        self.assertTrue(data.startswith(b"%PDF") if fmt == "pdf" else data.rstrip().endswith(b"EOF"))
                    finally:
                        c.close()
            finally:
                controller._directorio = previous
        status, revision, _ = self._request("POST", base + "/revision", {"decision": "REQUIERE_AJUSTES", "comentarios_tecnicos": "Mejorar la ventilación de los dormitorios.", "version_id": accepted_id}, self.arquitecto)
        self.assertEqual(status, 201, revision)
        _, audit, _ = self._request("GET", base + "/auditoria", cookie=self.arquitecto)
        self.assertEqual(audit["revisiones"][0]["revision_id"], revision["revision"]["revision_id"])
        self.assertEqual(audit["proyecto"]["estado"], "REQUIERE_AJUSTES")
        _, body, _ = self._request("GET", "/api/notificaciones", cookie=self.duena)
        notification = body["notificaciones"][0]
        self.assertFalse(notification["leida"])
        status, _, _ = self._request("POST", f"/api/notificaciones/{notification['notificacion_id']}/leer", {}, self.duena)
        self.assertEqual(status, 200)
        self.assertTrue(self._request("GET", "/api/notificaciones", cookie=self.duena)[1]["notificaciones"][0]["leida"])
