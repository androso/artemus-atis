"""HTTP API + SPA static file server for SpacePlanner 2D."""

from __future__ import annotations

import json
import mimetypes
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from backend.db import PlanDatabase
from backend.export_pdf import generate_plan_pdf


def create_server(
    db: PlanDatabase,
    host: str = "127.0.0.1",
    port: int = 8000,
    static_dir: Path | None = None,
) -> ThreadingHTTPServer:
    dist_path = static_dir or (Path(__file__).resolve().parent.parent / "frontend" / "dist")

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_cors_headers(self) -> None:
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

        def _send_json(self, data: Any, status: int = HTTPStatus.OK) -> None:
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self._send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _send_bytes(
            self,
            payload: bytes,
            content_type: str,
            status: int = HTTPStatus.OK,
            extra_headers: dict[str, str] | None = None,
        ) -> None:
            self.send_response(status)
            self._send_cors_headers()
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(payload)))
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.end_headers()
            self.wfile.write(payload)

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                return {}
            raw = self.rfile.read(length)
            return json.loads(raw.decode("utf-8"))

        def do_OPTIONS(self) -> None:
            self.send_response(HTTPStatus.NO_CONTENT)
            self._send_cors_headers()
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path

            if path == "/api/health":
                self._send_json({"status": "ok", "plans": db.count_plans()})
                return

            if path == "/api/plans":
                qs = parse_qs(parsed.query)
                search = qs.get("search", [""])[0]
                plan_type = qs.get("type", ["all"])[0]
                sort = qs.get("sort", ["updated"])[0]
                self._send_json({"plans": db.list_plans(search=search, plan_type=plan_type, sort=sort)})
                return

            if path.startswith("/api/plans/"):
                plan_id = unquote(path[len("/api/plans/") :].strip("/"))
                plan = db.get_plan(plan_id)
                if not plan:
                    self._send_json({"error": "Plano no encontrado"}, HTTPStatus.NOT_FOUND)
                    return
                self._send_json(plan)
                return

            # Serve built SPA from frontend/dist
            self._serve_static(path)

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path

            try:
                body = self._read_json()
            except json.JSONDecodeError:
                self._send_json({"error": "JSON inválido"}, HTTPStatus.BAD_REQUEST)
                return

            if path == "/api/plans":
                plan = db.create_plan(
                    name=str(body.get("name", "Mi primer plano")),
                    plan_type=str(body.get("planType", "single")),
                    units=str(body.get("units", "ft-in")),
                    data=body.get("data"),
                    pinned=bool(body.get("pinned", False)),
                )
                self._send_json(plan, HTTPStatus.CREATED)
                return

            if path.startswith("/api/plans/") and path.endswith("/duplicate"):
                plan_id = unquote(path[len("/api/plans/") : -len("/duplicate")].strip("/"))
                dup = db.duplicate_plan(plan_id)
                if not dup:
                    self._send_json({"error": "Plano no encontrado"}, HTTPStatus.NOT_FOUND)
                    return
                self._send_json(dup, HTTPStatus.CREATED)
                return

            if path == "/api/export/pdf":
                plan_payload = body.get("plan")
                if not isinstance(plan_payload, dict) and body.get("planId"):
                    plan_payload = db.get_plan(str(body["planId"]))
                if not isinstance(plan_payload, dict):
                    self._send_json({"error": "Falta el plano para exportar"}, HTTPStatus.BAD_REQUEST)
                    return
                pdf_bytes = generate_plan_pdf(plan_payload, body.get("options"))
                filename = str(plan_payload.get("name", "plano")).strip().replace(" ", "_") or "plano"
                self._send_bytes(
                    pdf_bytes,
                    content_type="application/pdf",
                    extra_headers={"Content-Disposition": f'attachment; filename="{filename}.pdf"'},
                )
                return

            self._send_json({"error": "Ruta no encontrada"}, HTTPStatus.NOT_FOUND)

        def do_PUT(self) -> None:
            self._handle_update()

        def do_PATCH(self) -> None:
            self._handle_update()

        def _handle_update(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            if not path.startswith("/api/plans/"):
                self._send_json({"error": "Ruta no encontrada"}, HTTPStatus.NOT_FOUND)
                return
            plan_id = unquote(path[len("/api/plans/") :].strip("/"))
            try:
                body = self._read_json()
            except json.JSONDecodeError:
                self._send_json({"error": "JSON inválido"}, HTTPStatus.BAD_REQUEST)
                return
            updated = db.update_plan(plan_id, body)
            if not updated:
                self._send_json({"error": "Plano no encontrado"}, HTTPStatus.NOT_FOUND)
                return
            self._send_json(updated)

        def do_DELETE(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            if not path.startswith("/api/plans/"):
                self._send_json({"error": "Ruta no encontrada"}, HTTPStatus.NOT_FOUND)
                return
            plan_id = unquote(path[len("/api/plans/") :].strip("/"))
            deleted = db.delete_plan(plan_id)
            if not deleted:
                self._send_json({"error": "Plano no encontrado"}, HTTPStatus.NOT_FOUND)
                return
            self._send_json({"deleted": True, "id": plan_id})

        def _serve_static(self, req_path: str) -> None:
            if not dist_path.exists():
                self._send_json(
                    {"message": "Frontend aún no compilado. Ejecuta `npm --prefix frontend run build`."},
                    HTTPStatus.NOT_FOUND,
                )
                return
            rel = req_path.lstrip("/")
            candidate = (dist_path / rel).resolve()
            if rel and candidate.is_file() and str(candidate).startswith(str(dist_path.resolve())):
                ctype, _ = mimetypes.guess_type(str(candidate))
                self._send_bytes(candidate.read_bytes(), ctype or "application/octet-stream")
                return
            index_file = dist_path / "index.html"
            if index_file.is_file():
                html = index_file.read_text(encoding="utf-8")
                initial_json = json.dumps(db.list_plans(), ensure_ascii=False).replace("</", "<\\/")
                inject = f"<script>window.__INITIAL_PLANS__ = {initial_json};</script></head>"
                html = html.replace("</head>", inject, 1)
                self._send_bytes(html.encode("utf-8"), "text/html; charset=utf-8")
                return
            self._send_json({"error": "No encontrado"}, HTTPStatus.NOT_FOUND)

    return ThreadingHTTPServer((host, port), Handler)
