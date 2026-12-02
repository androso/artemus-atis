"""HTTP and architecture coverage for the US-01 authentication slice."""

from __future__ import annotations

import ast
import http.client
import json
import re
import tempfile
import threading
import time
import unittest
from http.cookies import SimpleCookie
from pathlib import Path
from typing import Any

from src.views.web_server import create_server


ROOT = Path(__file__).resolve().parent.parent
AUTH_COOKIE = "artemus_session"
AUTH_SOURCE_FILES = (
    ROOT / "src/models/usuario_dao.py",
    ROOT / "src/controllers/auth_controller.py",
    ROOT / "src/views/frm_login.py",
    ROOT / "src/views/web_server.py",
)
SQL_PATTERN = re.compile(
    r"\b(SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+TABLE)\b",
    re.IGNORECASE | re.DOTALL,
)


class MutableClock:
    """A deterministic clock used to exercise the sliding idle window."""

    def __init__(self, now: float = 1_700_000_000.0) -> None:
        self.now = now

    def __call__(self) -> float:
        return self.now


class TestUS01AuthHTTP(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory(prefix="artemus-auth-")
        self.addCleanup(self.temp_dir.cleanup)
        self.db_path = str(Path(self.temp_dir.name) / "auth.sqlite3")
        self.clock = MutableClock()
        self.cookies: dict[str, str] = {}
        self._start_server()

    def tearDown(self) -> None:
        self._stop_server()

    def _start_server(self) -> None:
        self.server = create_server(
            host="127.0.0.1",
            port=0,
            db_path=self.db_path,
            jwt_secret="us01-auth-test-secret-with-at-least-32-bytes",
            reloj=self.clock,
        )
        self.port = self.server.server_address[1]
        self.server_thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.server_thread.start()
        self._wait_until_ready()

    def _stop_server(self) -> None:
        server = getattr(self, "server", None)
        thread = getattr(self, "server_thread", None)
        if server is not None and thread is not None and thread.is_alive():
            server.shutdown()
            thread.join(timeout=5)
        if server is not None:
            server.server_close()
        self.server = None
        self.server_thread = None

    def _wait_until_ready(self) -> None:
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            try:
                self._request("GET", "/api/auth/me", cookie_values={})
                return
            except OSError:
                time.sleep(0.01)
        self.fail("The local HTTP server did not start within five seconds.")

    def _request(
        self,
        method: str,
        path: str,
        payload: dict[str, Any] | None = None,
        *,
        cookie_values: dict[str, str] | None = None,
        raw_body: bytes | None = None,
    ) -> tuple[int, dict[str, Any], dict[str, str]]:
        body = raw_body
        if body is None and payload is not None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        request_headers: dict[str, str] = {}
        if body is not None:
            request_headers["Content-Type"] = "application/json"

        cookies = self.cookies if cookie_values is None else cookie_values
        cookie_header = "; ".join(f"{name}={value}" for name, value in cookies.items() if value)
        if cookie_header:
            request_headers["Cookie"] = cookie_header

        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            connection.request(method, path, body=body, headers=request_headers)
            response = connection.getresponse()
            raw_body = response.read()
            response_headers = response.getheaders()
            headers = {name.lower(): value for name, value in response_headers}
        finally:
            connection.close()

        for name, value in response_headers:
            if name.lower() != "set-cookie":
                continue
            parsed_cookie = SimpleCookie()
            parsed_cookie.load(value)
            for cookie_name, morsel in parsed_cookie.items():
                self.cookies[cookie_name] = morsel.value

        try:
            decoded_body = json.loads(raw_body.decode("utf-8")) if raw_body else {}
        except (UnicodeDecodeError, json.JSONDecodeError):
            decoded_body = {"_raw": raw_body.decode("utf-8", errors="replace")}
        if not isinstance(decoded_body, dict):
            decoded_body = {"_value": decoded_body}
        return response.status, decoded_body, headers

    def _assert_auth_error(self, response: dict[str, Any]) -> None:
        self.assertEqual(response.get("ok"), False)
        self.assertIsInstance(response.get("error"), str)
        self.assertEqual(set(response), {"ok", "error"})
        self.assertNotIn("traceback", response["error"].casefold())

    def _assert_validation_fields(
        self,
        response: dict[str, Any],
        expected_fields: set[str],
    ) -> None:
        self.assertEqual(response.get("ok"), False)
        self.assertEqual(response.get("error"), "Revise los datos de registro.")
        self.assertEqual(set(response), {"ok", "error", "campos"})
        fields = response["campos"]
        self.assertIsInstance(fields, dict)
        assert isinstance(fields, dict)
        self.assertEqual(set(fields), expected_fields)
        self.assertTrue(all(isinstance(message, str) and message for message in fields.values()))

    def _assert_session_cookie(self, headers: dict[str, str]) -> str:
        self.assertIn("set-cookie", headers)
        parsed_cookie = SimpleCookie()
        parsed_cookie.load(headers["set-cookie"])
        self.assertIn(AUTH_COOKIE, parsed_cookie)
        morsel = parsed_cookie[AUTH_COOKIE]
        self.assertTrue(morsel["httponly"])
        self.assertEqual(morsel["path"], "/")
        self.assertEqual(morsel["samesite"].casefold(), "strict")
        self.assertTrue(morsel.value)
        return morsel.value

    def _assert_user_response(
        self,
        response: dict[str, Any],
        *,
        name: str,
        email: str,
        role: str,
        redirect: str,
    ) -> None:
        self.assertTrue(response.get("ok"))
        self.assertEqual(response.get("redireccion"), redirect)
        user = response.get("usuario")
        self.assertIsInstance(user, dict)
        assert isinstance(user, dict)
        self.assertEqual(
            set(user),
            {"usuario_id", "nombre_completo", "correo", "rol"},
        )
        self.assertTrue(user["usuario_id"])
        self.assertEqual(user["nombre_completo"], name)
        self.assertEqual(user["correo"], email)
        self.assertEqual(user["rol"], role)
        self.assertNotIn("token", response)
        self.assertNotIn("password_hash", user)

    def test_registration_validates_email_and_password_strength(self) -> None:
        weak_passwords = (
            "Aa1!",
            "lowercase1!",
            "NoNumber!",
            "NoSymbol123",
        )
        invalid_emails = (
            "plain-address",
            "local@localhost",
            f"{'a' * 243}@example.com",
        )

        cases = [
            ("invalid email", "Test User", email, "Artemus2026!", "PROPIETARIO", {"correo"})
            for email in invalid_emails
        ] + [
            ("weak password", "Test User", "valid@example.com", password, "PROPIETARIO", {"contrasena"})
            for password in weak_passwords
        ] + [
            ("invalid role", "Test User", "valid@example.com", "Artemus2026!", "ADMIN", {"rol"}),
        ]

        for label, name, email, password, role, expected_fields in cases:
            with self.subTest(case=label, value=email if label == "invalid email" else password):
                status, response, _ = self._request(
                    "POST",
                    "/api/auth/register",
                    {
                        "nombre_completo": name,
                        "correo": email,
                        "contrasena": password,
                        "rol": role,
                    },
                    cookie_values={},
                )
                self.assertEqual(status, 400)
                self._assert_validation_fields(response, expected_fields)

    def test_duplicate_email_is_rejected_case_insensitively(self) -> None:
        status, _, _ = self._request(
            "POST",
            "/api/auth/register",
            {
                "nombre_completo": "First User",
                "correo": "duplicate@example.com",
                "contrasena": "Artemus2026!",
                "rol": "PROPIETARIO",
            },
            cookie_values={},
        )
        self.assertEqual(status, 201)

        status, response, _ = self._request(
            "POST",
            "/api/auth/register",
            {
                "nombre_completo": "Second User",
                "correo": "DUPLICATE@EXAMPLE.COM",
                "contrasena": "Artemus2026!",
                "rol": "ARQUITECTO",
            },
            cookie_values={},
        )
        self.assertEqual(status, 400)
        self.assertEqual(
            response,
            {
                "ok": False,
                "error": "Ese correo ya está registrado.",
                "campos": {"correo": "Ese correo ya está registrado."},
            },
        )

    def test_malformed_json_returns_a_client_error(self) -> None:
        status, response, _ = self._request(
            "POST", "/api/auth/login", cookie_values={}, raw_body=b"{"
        )
        self.assertEqual(status, 400)
        self._assert_auth_error(response)

    def test_current_user_requires_a_session(self) -> None:
        status, response, _ = self._request("GET", "/api/auth/me", cookie_values={})
        self.assertEqual(status, 401)
        self._assert_auth_error(response)

    def test_registration_and_login_redirect_by_role(self) -> None:
        accounts = (
            ("Owner Example", "owner@example.com", "PROPIETARIO", "/propietario"),
            ("Architect Example", "architect@example.com", "ARQUITECTO", "/arquitecto"),
        )
        for name, email, role, redirect in accounts:
            with self.subTest(role=role):
                status, registered, headers = self._request(
                    "POST",
                    "/api/auth/register",
                    {
                        "nombre_completo": name,
                        "correo": email.upper(),
                        "contrasena": "Artemus2026!",
                        "rol": role,
                    },
                    cookie_values={},
                )
                self.assertEqual(status, 201)
                self._assert_user_response(
                    registered,
                    name=name,
                    email=email,
                    role=role,
                    redirect=redirect,
                )
                original_cookie = self._assert_session_cookie(headers)

                status, current_user, _ = self._request("GET", "/api/auth/me")
                self.assertEqual(status, 200)
                self._assert_user_response(
                    current_user,
                    name=name,
                    email=email,
                    role=role,
                    redirect=redirect,
                )

                logout_status, logout_response, _ = self._request(
                    "POST", "/api/auth/logout", {}, cookie_values={AUTH_COOKIE: original_cookie}
                )
                self.assertEqual(logout_status, 200)
                self.assertIn(logout_response, ({}, {"ok": True}))

                status, logged_in, login_headers = self._request(
                    "POST",
                    "/api/auth/login",
                    {"correo": email.upper(), "contrasena": "Artemus2026!"},
                    cookie_values={},
                )
                self.assertEqual(status, 200)
                self._assert_user_response(
                    logged_in,
                    name=name,
                    email=email,
                    role=role,
                    redirect=redirect,
                )
                self._assert_session_cookie(login_headers)

    def test_invalid_credentials_return_one_generic_401(self) -> None:
        status, _, _ = self._request(
            "POST",
            "/api/auth/register",
            {
                "nombre_completo": "Existing User",
                "correo": "existing@example.com",
                "contrasena": "Artemus2026!",
                "rol": "PROPIETARIO",
            },
            cookie_values={},
        )
        self.assertEqual(status, 201)

        attempts = (
            {"correo": "existing@example.com", "contrasena": "WrongPass2026!"},
            {"correo": "missing@example.com", "contrasena": "Artemus2026!"},
        )
        for credentials in attempts:
            with self.subTest(email=credentials["correo"]):
                status, response, _ = self._request(
                    "POST", "/api/auth/login", credentials, cookie_values={}
                )
                self.assertEqual(status, 401)
                self.assertEqual(response, {"ok": False, "error": "Credenciales inválidas"})

    def test_tampered_cookie_is_rejected_logout_revokes_and_idle_window_slides(self) -> None:
        status, registered, headers = self._request(
            "POST",
            "/api/auth/register",
            {
                "nombre_completo": "Session Owner",
                "correo": "session@example.com",
                "contrasena": "Artemus2026!",
                "rol": "PROPIETARIO",
            },
            cookie_values={},
        )
        self.assertEqual(status, 201)
        original_cookie = self._assert_session_cookie(headers)

        token_parts = original_cookie.split(".")
        self.assertEqual(len(token_parts), 3)
        signature = token_parts[2]
        token_parts[2] = ("A" if signature[0] != "A" else "B") + signature[1:]
        tampered_cookie = ".".join(token_parts)
        status, invalid_session, _ = self._request(
            "GET", "/api/auth/me", cookie_values={AUTH_COOKIE: tampered_cookie}
        )
        self.assertEqual(status, 401)
        self._assert_auth_error(invalid_session)

        # A failed signature check must not invalidate the untampered session.
        self.clock.now += 30 * 60
        status, current_user, _ = self._request(
            "GET", "/api/auth/me", cookie_values={AUTH_COOKIE: original_cookie}
        )
        self.assertEqual(status, 200)
        self.assertEqual(current_user["usuario"]["correo"], "session@example.com")

        # A request before the 60-minute idle boundary slides the session window.
        self.clock.now += 50 * 60
        status, _, _ = self._request("GET", "/api/auth/me", cookie_values={AUTH_COOKIE: original_cookie})
        self.assertEqual(status, 200)

        logout_status, logout_response, _ = self._request(
            "POST", "/api/auth/logout", {}, cookie_values={AUTH_COOKIE: original_cookie}
        )
        self.assertEqual(logout_status, 200)
        self.assertIn(logout_response, ({}, {"ok": True}))
        status, revoked_session, _ = self._request(
            "GET", "/api/auth/me", cookie_values={AUTH_COOKIE: original_cookie}
        )
        self.assertEqual(status, 401)
        self._assert_auth_error(revoked_session)

    def test_session_expires_at_one_hour_idle(self) -> None:
        status, _, headers = self._request(
            "POST",
            "/api/auth/register",
            {
                "nombre_completo": "Idle Session",
                "correo": "idle@example.com",
                "contrasena": "Artemus2026!",
                "rol": "ARQUITECTO",
            },
            cookie_values={},
        )
        self.assertEqual(status, 201)
        session_cookie = self._assert_session_cookie(headers)

        self.clock.now += 30 * 60
        status, _, _ = self._request("GET", "/api/auth/me", cookie_values={AUTH_COOKIE: session_cookie})
        self.assertEqual(status, 200)

        self.clock.now += 50 * 60
        status, _, _ = self._request("GET", "/api/auth/me", cookie_values={AUTH_COOKIE: session_cookie})
        self.assertEqual(status, 200)

        self.clock.now += 60 * 60
        status, expired_session, _ = self._request(
            "GET", "/api/auth/me", cookie_values={AUTH_COOKIE: session_cookie}
        )
        self.assertEqual(status, 401)
        self._assert_auth_error(expired_session)

    def test_session_and_logout_revocation_survive_server_restart(self) -> None:
        status, _, headers = self._request(
            "POST",
            "/api/auth/register",
            {
                "nombre_completo": "Persistent Session",
                "correo": "persistent@example.com",
                "contrasena": "Artemus2026!",
                "rol": "PROPIETARIO",
            },
            cookie_values={},
        )
        self.assertEqual(status, 201)
        session_cookie = self._assert_session_cookie(headers)

        self._stop_server()
        self._start_server()
        status, current_user, _ = self._request(
            "GET", "/api/auth/me", cookie_values={AUTH_COOKIE: session_cookie}
        )
        self.assertEqual(status, 200)
        self.assertEqual(current_user["usuario"]["correo"], "persistent@example.com")

        status, logout_response, _ = self._request(
            "POST", "/api/auth/logout", {}, cookie_values={AUTH_COOKIE: session_cookie}
        )
        self.assertEqual(status, 200)
        self.assertIn(logout_response, ({}, {"ok": True}))

        self._stop_server()
        self._start_server()
        status, revoked_session, _ = self._request(
            "GET", "/api/auth/me", cookie_values={AUTH_COOKIE: session_cookie}
        )
        self.assertEqual(status, 401)
        self._assert_auth_error(revoked_session)


class TestUS01AuthArchitecture(unittest.TestCase):
    """Check the three-layer boundary only for files in the auth slice."""

    @staticmethod
    def _tree(path: Path) -> ast.Module:
        return ast.parse(path.read_text(encoding="utf-8"), filename=str(path))

    @classmethod
    def _imports(cls, path: Path) -> list[str]:
        imports: list[str] = []
        for node in ast.walk(cls._tree(path)):
            if isinstance(node, ast.Import):
                imports.extend(alias.name for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                imports.append(node.module)
        return imports

    @classmethod
    def _string_literals(cls, path: Path) -> list[str]:
        return [
            node.value
            for node in ast.walk(cls._tree(path))
            if isinstance(node, ast.Constant) and isinstance(node.value, str)
        ]

    def test_auth_files_exist_and_keep_sql_in_the_model_layer(self) -> None:
        for path in AUTH_SOURCE_FILES:
            with self.subTest(file=path.name):
                self.assertTrue(path.is_file(), f"Missing auth-slice file: {path}")

        dao, controller, login_view, web_view = AUTH_SOURCE_FILES

        for path in (controller,):
            for module in self._imports(path):
                self.assertFalse(
                    module.startswith("src.views") or module == "sqlite3",
                    f"{path.name} has an upward or direct database import: {module}",
                )

        for path in (login_view, web_view):
            for module in self._imports(path):
                self.assertFalse(
                    module.startswith("src.models") or module == "sqlite3",
                    f"{path.name} reaches directly into the data layer: {module}",
                )

        for path in (controller, login_view, web_view):
            for literal in self._string_literals(path):
                self.assertIsNone(
                    SQL_PATTERN.search(literal),
                    f"{path.name} contains SQL outside src/models/.",
                )

        for module in self._imports(dao):
            self.assertFalse(
                module.startswith("src.controllers") or module.startswith("src.views"),
                f"{dao.name} has an upward dependency: {module}",
            )


if __name__ == "__main__":
    unittest.main()
