"""End-to-end tests for SpacePlanner 2D Python + SQLite API and vector PDF exporter."""

from __future__ import annotations

import json
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path

from backend.db import PlanDatabase
from backend.export_pdf import generate_plan_pdf
from backend.seed import seed_initial_plans
from backend.server import create_server


class SpacePlannerBackendTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.db = PlanDatabase(Path(self._tmp.name) / "test.db")
        seed_initial_plans(self.db)
        self.server = create_server(self.db, host="127.0.0.1", port=0)
        self.port = self.server.server_address[1]
        self._thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self._thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.db.close()
        self._tmp.cleanup()

    def _req(self, method: str, path: str, payload: dict | None = None) -> tuple[int, bytes, str]:
        url = f"http://127.0.0.1:{self.port}{path}"
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers = {"Content-Type": "application/json"} if data is not None else {}
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        with urllib.request.urlopen(req) as resp:
            return resp.status, resp.read(), resp.headers.get("Content-Type", "")

    def test_seeded_plans_and_crud_lifecycle(self) -> None:
        status, body, _ = self._req("GET", "/api/plans")
        self.assertEqual(status, 200)
        plans = json.loads(body)["plans"]
        self.assertEqual(len(plans), 2)
        names = {p["name"] for p in plans}
        self.assertIn("Demo studio", names)
        self.assertIn("Mi primer plano", names)

        # Create a new plan
        status, body, _ = self._req(
            "POST",
            "/api/plans",
            {"name": "Casa moderna", "planType": "project", "units": "m"},
        )
        self.assertEqual(status, 201)
        created = json.loads(body)
        self.assertEqual(created["name"], "Casa moderna")
        self.assertEqual(created["units"], "m")

        # Update plan
        created["name"] = "Casa moderna v2"
        created["pinned"] = True
        status, body, _ = self._req("PUT", f"/api/plans/{created['id']}", created)
        self.assertEqual(status, 200)
        updated = json.loads(body)
        self.assertEqual(updated["name"], "Casa moderna v2")
        self.assertTrue(updated["pinned"])

        # Duplicate plan
        status, body, _ = self._req("POST", f"/api/plans/{created['id']}/duplicate", {})
        self.assertEqual(status, 201)
        dup = json.loads(body)
        self.assertIn("(copia)", dup["name"])

        # Delete created & duplicate
        status, _, _ = self._req("DELETE", f"/api/plans/{created['id']}")
        self.assertEqual(status, 200)
        status, _, _ = self._req("DELETE", f"/api/plans/{dup['id']}")
        self.assertEqual(status, 200)

    def test_vector_pdf_export_endpoint(self) -> None:
        _, body, _ = self._req("GET", "/api/plans")
        demo = json.loads(body)["plans"][0]
        status, pdf_bytes, content_type = self._req(
            "POST",
            "/api/export/pdf",
            {
                "plan": demo,
                "options": {
                    "paperSize": "A4",
                    "blackAndWhite": False,
                    "includeDimensions": True,
                    "includeLabels": True,
                    "includeSchedule": True,
                },
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(content_type, "application/pdf")
        self.assertTrue(pdf_bytes.startswith(b"%PDF-1.4"))
        self.assertIn(b"%%EOF", pdf_bytes)
        self.assertGreater(len(pdf_bytes), 1500)

        # Direct B&W Letter check
        bw_pdf = generate_plan_pdf(demo, {"paperSize": "letter", "blackAndWhite": True})
        self.assertTrue(bw_pdf.startswith(b"%PDF-1.4"))


if __name__ == "__main__":
    unittest.main()
