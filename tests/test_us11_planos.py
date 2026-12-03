"""HTTP integration coverage for account-owned and shared free plans (US-11)."""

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
from urllib.parse import urlencode

from src.views.web_server import create_server


AUTH_COOKIE = "artemus_session"
PASSWORD = "Artemus2026!"
PLAN_RECORD_KEYS = {
    "id",
    "name",
    "planType",
    "units",
    "pinned",
    "gridStepCm",
    "activeFloorId",
    "layers",
    "floors",
    "createdAt",
    "updatedAt",
    "access",
    "revision",
}
PLAN_LAYERS = {
    "walls": True,
    "openings": True,
    "sillHeights": False,
    "furniture": True,
    "roomLabels": True,
    "roomAreas": True,
    "dimensions": True,
    "wallMeasureLines": True,
    "spacingGuides": True,
    "grid": True,
}


def plan_data(
    imported_id: str,
    name: str,
    plan_type: str = "single",
    units: str = "m",
) -> dict[str, Any]:
    """Return a complete valid Plan, suitable for importing through the API."""
    floor_id = f"floor-{imported_id}"
    return {
        "id": imported_id,
        "name": name,
        "planType": plan_type,
        "units": units,
        "pinned": True,
        "gridStepCm": 50,
        "activeFloorId": floor_id,
        "layers": dict(PLAN_LAYERS),
        "floors": [
            {
                "id": floor_id,
                "name": "Ground floor",
                "elevationCm": 0,
                "walls": [],
                "rooms": [],
                "openings": [],
                "furniture": [],
                "dimensions": [],
            }
        ],
        "createdAt": "2000-01-01T08:00:00.000Z",
        "updatedAt": "2000-01-01T08:00:00.000Z",
    }


class TestUS11PlanosHTTP(unittest.TestCase):
    """Exercise persistence, filtering, CRUD, sharing, and access over HTTP."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory(prefix="artemus-us11-")
        self.addCleanup(temp_dir.cleanup)
        self.auth_db_path = str(Path(temp_dir.name) / "users.sqlite3")
        self.plans_db_path = str(Path(temp_dir.name) / "plans.sqlite3")
        self.jwt_secret = "us11-planos-test-secret-with-at-least-32-bytes"
        self.server: Any = None
        self.server_thread: threading.Thread | None = None
        self._start_server(seed_plans=False)
        self.addCleanup(self._stop_server)
        self.owner = self._register_user("Ana Dueña", "ana@example.com")
        self.other_owner = self._register_user("Beto Vecino", "beto@example.com")
        self.reader = self._register_user("Caro Lectora", "caro@example.com")
        self.editor = self._register_user("Dani Editor", "dani@example.com")

    def test_plan_deep_links_return_application_html(self) -> None:
        for path in ("/", "/propietario?plan=demo-plan", "/arquitecto?plan=demo-plan"):
            with self.subTest(path=path):
                conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
                try:
                    conn.request("GET", path)
                    response = conn.getresponse()
                    body = response.read()
                    self.assertEqual(response.status, 200)
                    self.assertIn("text/html", response.getheader("Content-Type"))
                    self.assertIn(b"html", body.lower())
                finally:
                    conn.close()

    def test_spaceplanner_pdf_requires_session_and_valid_snapshot(self) -> None:
        path = "/api/export/pdf"
        plan = plan_data("export", "Plano de prueba")
        plan["floors"][0]["dimensions"] = [{
            "id": "dim-1", "a": {"x": 0, "y": 0}, "b": {"x": 350, "y": 0}, "offsetCm": 18,
        }]
        self.assertEqual(self._request("POST", path, {"plan": plan})[0], 401)
        cookie = self._register_user("Exportador", "exportador@example.test")
        self.assertEqual(self._request("POST", path, {"plan": {}}, cookie)[0], 400)
        self.assertEqual(self._request("POST", path, {"plan": plan, "options": {"includeDimensions": "false"}}, cookie)[0], 400)
        self.assertEqual(self._request("POST", path, {"plan": plan, "options": {"floorId": "missing"}}, cookie)[0], 400)

        for paper, media_box in [("A4", b"841.89 595.28"), ("letter", b"792.00 612.00")]:
            for include_dims in (True, False):
                connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
                try:
                    connection.request("POST", path, body=json.dumps({
                        "plan": plan, "options": {"paperSize": paper, "blackAndWhite": True, "includeDimensions": include_dims}
                    }), headers={"Content-Type": "application/json", "Cookie": f"{AUTH_COOKIE}={cookie}"})
                    response = connection.getresponse()
                    pdf = response.read()
                    self.assertEqual(response.status, 200)
                    self.assertEqual(response.getheader("Content-Type"), "application/pdf")
                    self.assertTrue(pdf.startswith(b"%PDF-1.4"))
                    self.assertIn(media_box, pdf)
                    self.assertEqual(b"3.50 m" in pdf, include_dims)
                    self.assertNotIn(b"/Subtype /Image", pdf)
                finally:
                    connection.close()

    def _start_server(self, *, seed_plans: bool) -> None:
        self.server = create_server(
            host="127.0.0.1",
            port=0,
            db_path=self.auth_db_path,
            jwt_secret=self.jwt_secret,
            plans_db_path=self.plans_db_path,
            seed_plans=seed_plans,
        )
        self.port = self.server.server_address[1]
        self.server_thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.server_thread.start()
        self._wait_until_ready()

    def _stop_server(self) -> None:
        if self.server is not None:
            self.server.shutdown()
            if self.server_thread is not None:
                self.server_thread.join(timeout=5)
            self.server.server_close()
            self.server = None
            self.server_thread = None

    def _restart_server(self, *, seed_plans: bool) -> None:
        self._stop_server()
        self._start_server(seed_plans=seed_plans)

    def _wait_until_ready(self) -> None:
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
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

    def _register_user(self, name: str, email: str) -> str:
        status, _, cookie = self._request(
            "POST",
            "/api/auth/register",
            {
                "nombre_completo": name,
                "correo": email,
                "contrasena": PASSWORD,
                "rol": "PROPIETARIO",
            },
        )
        self.assertEqual(status, 201)
        self.assertIsNotNone(cookie)
        return str(cookie)

    @staticmethod
    def _plan_path(plan_id: str | None = None, action: str | None = None) -> str:
        path = "/api/plans" if plan_id is None else f"/api/plans/{plan_id}"
        return f"{path}/{action}" if action else path

    def _create_plan(
        self,
        name: str,
        *,
        plan_type: str = "single",
        units: str = "m",
        cookie: str | None = None,
        data: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"name": name, "planType": plan_type, "units": units}
        if data is None:
            imported_id = "source-" + "-".join(name.casefold().split())
            data = plan_data(imported_id, name, plan_type, units)
        payload["data"] = data
        status, body, _ = self._request("POST", self._plan_path(), payload, cookie or self.owner)
        self.assertEqual(status, 201, body)
        self.assertEqual(set(body), {"ok", "plan"})
        self.assertTrue(body["ok"])
        return body["plan"]

    def _list_plans(
        self,
        cookie: str,
        *,
        search: str = "",
        plan_type: str = "all",
        sort: str = "updated",
    ) -> list[dict[str, Any]]:
        query = urlencode({"search": search, "type": plan_type, "sort": sort})
        status, body, _ = self._request("GET", f"{self._plan_path()}?{query}", cookie=cookie)
        self.assertEqual(status, 200, body)
        self.assertEqual(set(body), {"ok", "plans"})
        self.assertTrue(body["ok"])
        self.assertIsInstance(body["plans"], list)
        return body["plans"]

    def _get_plan(self, plan_id: str, cookie: str) -> dict[str, Any]:
        status, body, _ = self._request("GET", self._plan_path(plan_id), cookie=cookie)
        self.assertEqual(status, 200, body)
        self.assertEqual(set(body), {"ok", "plan"})
        self.assertTrue(body["ok"])
        return body["plan"]

    def _save_plan(
        self,
        plan_id: str,
        method: str,
        cookie: str,
        **changes: Any,
    ) -> tuple[int, dict[str, Any]]:
        status, body, _ = self._request(method, self._plan_path(plan_id), changes, cookie)
        return status, body

    def _permissions(self, plan_id: str, cookie: str) -> list[dict[str, str]]:
        status, body, _ = self._request(
            "GET", self._plan_path(plan_id, "permissions"), cookie=cookie
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(set(body), {"ok", "permissions"})
        self.assertTrue(body["ok"])
        return body["permissions"]

    def _set_permission(
        self,
        plan_id: str,
        cookie: str,
        email: str,
        permission: str | None,
    ) -> list[dict[str, str]]:
        status, body, _ = self._request(
            "PUT",
            self._plan_path(plan_id, "permissions"),
            {"email": email, "permission": permission},
            cookie,
        )
        self.assertEqual(status, 200, body)
        self.assertEqual(set(body), {"ok", "permissions"})
        self.assertTrue(body["ok"])
        return body["permissions"]

    def _assert_plan_record(self, plan: dict[str, Any], *, access: str) -> None:
        self.assertEqual(set(plan), PLAN_RECORD_KEYS)
        self.assertTrue(plan["id"])
        self.assertEqual(plan["access"], access)
        self.assertIsInstance(plan["revision"], int)
        self.assertGreater(plan["revision"], 0)

    def test_validated_import_persists_across_restart_and_replaces_client_metadata(self) -> None:
        invalid = plan_data("invalid-source", "Invalid Plan")
        invalid["activeFloorId"] = "missing-floor"
        status, invalid_body, _ = self._request(
            "POST",
            self._plan_path(),
            {"name": "Invalid Plan", "planType": "single", "units": "m", "data": invalid},
            self.owner,
        )
        self.assertEqual(status, 400)
        self.assertFalse(invalid_body["ok"])
        self.assertEqual(self._list_plans(self.owner), [])

        imported = plan_data("client-plan-123", "Imported Cottage", "project", "ft-in")
        imported["pinned"] = True
        status, created_body, _ = self._request(
            "POST",
            self._plan_path(),
            {
                "name": "Imported Cottage",
                "planType": "project",
                "units": "ft-in",
                "data": imported,
            },
            self.owner,
        )
        self.assertEqual(status, 201, created_body)
        self.assertEqual(set(created_body), {"ok", "plan"})
        imported_plan = created_body["plan"]
        self._assert_plan_record(imported_plan, access="owner")
        self.assertNotEqual(imported_plan["id"], imported["id"])
        self.assertNotEqual(imported_plan["createdAt"], imported["createdAt"])
        self.assertNotEqual(imported_plan["updatedAt"], imported["updatedAt"])
        self.assertEqual(imported_plan["name"], "Imported Cottage")
        self.assertEqual(imported_plan["planType"], "project")
        self.assertEqual(imported_plan["units"], "ft-in")
        self.assertFalse(imported_plan["pinned"])
        self.assertEqual(imported_plan["revision"], 1)
        self.assertEqual(imported_plan["floors"], imported["floors"])
        plan_id = imported_plan["id"]

        self._restart_server(seed_plans=False)
        persisted = self._get_plan(plan_id, self.owner)
        self._assert_plan_record(persisted, access="owner")
        self.assertEqual(persisted["name"], "Imported Cottage")
        self.assertEqual(persisted["planType"], "project")
        self.assertEqual(persisted["units"], "ft-in")
        self.assertEqual(persisted["floors"], imported["floors"])
        self.assertEqual(persisted["layers"], imported["layers"])

    def test_seeded_plans_are_per_account_idempotent_even_after_all_are_deleted(self) -> None:
        self._restart_server(seed_plans=True)
        owner_plans = self._list_plans(self.owner)
        self.assertEqual(len(owner_plans), 2)
        self.assertTrue(all(plan["floors"] for plan in owner_plans))
        for plan in owner_plans:
            self._assert_plan_record(plan, access="owner")

        self.assertEqual(len(self._list_plans(self.owner)), 2)
        other_plans = self._list_plans(self.other_owner)
        self.assertEqual(len(other_plans), 2)
        self.assertTrue({plan["id"] for plan in owner_plans}.isdisjoint(
            {plan["id"] for plan in other_plans}
        ))

        for plan in owner_plans:
            status, body, _ = self._request(
                "DELETE", self._plan_path(plan["id"]), cookie=self.owner
            )
            self.assertEqual(status, 200, body)
            self.assertEqual(body, {"ok": True})
        self.assertEqual(self._list_plans(self.owner), [])

        self._restart_server(seed_plans=True)
        self.assertEqual(self._list_plans(self.owner), [])
        self.assertEqual(len(self._list_plans(self.other_owner)), 2)

    def test_list_filters_owner_crud_duplicate_and_optimistic_conflict(self) -> None:
        self._create_plan("Cedar Cabin", plan_type="single", units="m")
        plan = self._create_plan("Birch Studio", plan_type="single", units="ft")
        self._create_plan("Aster House", plan_type="project", units="m")

        by_name = self._list_plans(self.owner, sort="name")
        self.assertEqual([item["name"] for item in by_name], ["Aster House", "Birch Studio", "Cedar Cabin"])
        self.assertEqual(
            [item["name"] for item in self._list_plans(self.owner, search="cedar", sort="name")],
            ["Cedar Cabin"],
        )
        self.assertEqual(
            {item["name"] for item in self._list_plans(self.owner, plan_type="single")},
            {"Birch Studio", "Cedar Cabin"},
        )
        for sort in ("updated", "created"):
            with self.subTest(sort=sort):
                self.assertEqual(len(self._list_plans(self.owner, sort=sort)), 3)

        self._assert_plan_record(plan, access="owner")
        self.assertEqual(plan["revision"], 1)
        status, renamed = self._save_plan(
            plan["id"],
            "PUT",
            self.owner,
            revision=1,
            name="Birch Studio Renamed",
            units="cm",
            pinned=True,
        )
        self.assertEqual(status, 200, renamed)
        self._assert_plan_record(renamed["plan"], access="owner")
        self.assertEqual(renamed["plan"]["revision"], 2)
        self.assertEqual(renamed["plan"]["name"], "Birch Studio Renamed")
        self.assertEqual(renamed["plan"]["units"], "cm")
        self.assertTrue(renamed["plan"]["pinned"])

        status, patched = self._save_plan(
            plan["id"], "PATCH", self.owner, revision=2, name="Birch Studio Patched"
        )
        self.assertEqual(status, 200, patched)
        self.assertEqual(patched["plan"]["revision"], 3)
        self.assertEqual(patched["plan"]["name"], "Birch Studio Patched")
        self.assertTrue(patched["plan"]["pinned"])

        status, conflict = self._save_plan(
            plan["id"], "PUT", self.owner, revision=2, name="Stale Update"
        )
        self.assertEqual(status, 409)
        self.assertFalse(conflict["ok"])
        current = self._get_plan(plan["id"], self.owner)
        self.assertEqual((current["name"], current["revision"]), ("Birch Studio Patched", 3))

        status, duplicate_body, _ = self._request(
            "POST", self._plan_path(plan["id"], "duplicate"), {}, self.owner
        )
        self.assertEqual(status, 201, duplicate_body)
        self.assertEqual(set(duplicate_body), {"ok", "plan"})
        duplicate = duplicate_body["plan"]
        self._assert_plan_record(duplicate, access="owner")
        self.assertNotEqual(duplicate["id"], current["id"])
        self.assertNotEqual(duplicate["name"], current["name"])
        self.assertEqual(duplicate["floors"], current["floors"])

        status, deleted, _ = self._request(
            "DELETE", self._plan_path(duplicate["id"]), cookie=self.owner
        )
        self.assertEqual(status, 200)
        self.assertEqual(deleted, {"ok": True})
        status, missing, _ = self._request("GET", self._plan_path(duplicate["id"]), cookie=self.owner)
        self.assertEqual(status, 404)
        self.assertFalse(missing["ok"])

        status, deleted, _ = self._request(
            "DELETE", self._plan_path(plan["id"]), cookie=self.owner
        )
        self.assertEqual(status, 200)
        self.assertEqual(deleted, {"ok": True})
        self.assertNotIn("Birch Studio Patched", {item["name"] for item in self._list_plans(self.owner)})

    def test_account_isolation_shares_read_edit_revoke_and_owner_only_admin(self) -> None:
        plan = self._create_plan("Shared Plan")

        self.assertEqual(self._list_plans(self.other_owner), [])
        status, hidden, _ = self._request("GET", self._plan_path(plan["id"]), cookie=self.other_owner)
        self.assertEqual(status, 404)
        self.assertFalse(hidden["ok"])

        self.assertEqual(self._permissions(plan["id"], self.owner), [])
        permissions = self._set_permission(
            plan["id"], self.owner, "  CARO@EXAMPLE.COM ", "read"
        )
        self.assertEqual(permissions, [{"email": "caro@example.com", "permission": "read"}])
        permissions = self._set_permission(
            plan["id"], self.owner, "dani@example.com", "edit"
        )
        self.assertEqual(
            {item["email"]: item["permission"] for item in permissions},
            {"caro@example.com": "read", "dani@example.com": "edit"},
        )

        reader_plans = self._list_plans(self.reader)
        self.assertEqual(len(reader_plans), 1)
        self.assertEqual(reader_plans[0]["access"], "read")
        self.assertEqual(self._get_plan(plan["id"], self.reader)["access"], "read")
        status, read_denied = self._save_plan(
            plan["id"], "PUT", self.reader, revision=1, name="Reader Change"
        )
        self.assertEqual(status, 403)
        self.assertFalse(read_denied["ok"])

        editor_plan = self._get_plan(plan["id"], self.editor)
        self.assertEqual(editor_plan["access"], "edit")
        status, saved_by_editor = self._save_plan(
            plan["id"], "PUT", self.editor, revision=1, name="Edited by collaborator"
        )
        self.assertEqual(status, 200, saved_by_editor)
        self.assertEqual(saved_by_editor["plan"]["access"], "edit")
        self.assertEqual(saved_by_editor["plan"]["revision"], 2)

        status, pin_denied = self._save_plan(
            plan["id"], "PATCH", self.editor, revision=2, pinned=True
        )
        self.assertEqual(status, 403)
        self.assertFalse(pin_denied["ok"])
        status, delete_denied, _ = self._request(
            "DELETE", self._plan_path(plan["id"]), cookie=self.editor
        )
        self.assertEqual(status, 403)
        self.assertFalse(delete_denied["ok"])
        for method in ("GET", "PUT"):
            with self.subTest(editor_admin_method=method):
                status, denied, _ = self._request(
                    method,
                    self._plan_path(plan["id"], "permissions"),
                    {"email": "caro@example.com", "permission": None} if method == "PUT" else None,
                    self.editor,
                )
                self.assertEqual(status, 403)
                self.assertFalse(denied["ok"])

        owner_plan = self._get_plan(plan["id"], self.owner)
        self.assertEqual(owner_plan["name"], "Edited by collaborator")
        self.assertEqual(owner_plan["revision"], 2)
        self.assertFalse(owner_plan["pinned"])
        status, pinned = self._save_plan(
            plan["id"], "PATCH", self.owner, revision=2, pinned=True
        )
        self.assertEqual(status, 200, pinned)
        self.assertTrue(pinned["plan"]["pinned"])
        self.assertEqual(pinned["plan"]["revision"], 3)

        self._set_permission(plan["id"], self.owner, "caro@example.com", None)
        self._set_permission(plan["id"], self.owner, "dani@example.com", None)
        for cookie in (self.reader, self.editor):
            with self.subTest(revoked=cookie):
                self.assertEqual(self._list_plans(cookie), [])
                status, revoked, _ = self._request("GET", self._plan_path(plan["id"]), cookie=cookie)
                self.assertEqual(status, 404)
                self.assertFalse(revoked["ok"])

        status, deleted, _ = self._request(
            "DELETE", self._plan_path(plan["id"]), cookie=self.owner
        )
        self.assertEqual(status, 200)
        self.assertEqual(deleted, {"ok": True})


if __name__ == "__main__":
    unittest.main()
