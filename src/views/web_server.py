"""Standard-library HTTP server for the Artemus API (auth, projects and plots)."""

from __future__ import annotations

import argparse
import json
import os
import re
import threading
from http import HTTPStatus
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Callable
from urllib.parse import parse_qs, urlsplit

from backend.db import PlanValidationError, validate_plan
from backend.export_pdf import generate_plan_pdf
from src.bootstrap import ArtemusAppContext, crear_aplicacion, poblar_datos_demo
from src.controllers.exceptions import (
    ErrorAutenticacion,
    ErrorConflictoPlan,
    ErrorNegocio,
    ErrorNoEncontrado,
    ErrorPermiso,
    ErrorValidacion,
)


COOKIE_NAME = "artemus_session"
RUTA_PROYECTO = re.compile(r"/api/proyectos/(?P<proyecto_id>[A-Za-z0-9-]{1,64})(?P<terreno>/terreno)?")
RUTA_ESPACIOS = re.compile(r"/api/proyectos/(?P<proyecto_id>[A-Za-z0-9-]{1,64})/espacios")
RUTA_ESPACIO = re.compile(
    r"/api/proyectos/(?P<proyecto_id>[A-Za-z0-9-]{1,64})/espacios/(?P<espacio_id>[A-Za-z0-9-]{1,64})"
)
RUTA_PREFERENCIAS = re.compile(r"/api/proyectos/(?P<proyecto_id>[A-Za-z0-9-]{1,64})/preferencias")
RUTA_RESUMEN = re.compile(r"/api/proyectos/(?P<proyecto_id>[A-Za-z0-9-]{1,64})/resumen")
RUTA_EXPORTACION = re.compile(r"/api/proyectos/(?P<proyecto_id>[A-Za-z0-9-]{1,64})/exportar/(?P<formato>pdf|dxf)")
RUTA_PROPUESTA = re.compile(
    r"/api/proyectos/(?P<proyecto_id>[A-Za-z0-9-]{1,64})/propuesta(?:/(?P<accion>generar|regenerar|comparar))?"
)
RUTA_VERSION = re.compile(
    r"/api/proyectos/(?P<proyecto_id>[A-Za-z0-9-]{1,64})/versiones/(?P<version_id>[A-Za-z0-9-]{1,64})"
    r"/(?P<accion>editar|restaurar|aceptar)"
)
RUTA_PLANO = re.compile(r"/api/plans/(?P<plan_id>[A-Za-z0-9-]{1,64})(?:/(?P<accion>duplicate|permissions))?")
MAX_PLAN_BODY_BYTES = 2 * 1024 * 1024
MAX_BODY_BYTES = 32 * 1024
DEFAULT_ALLOWED_ORIGINS = {
    "http://127.0.0.1:5173",
    "http://localhost:5173",
}


def _truthy(value: str | None) -> bool:
    return (value or "").strip().lower() in {"1", "true", "yes", "on"}


def _normalize_origin(origin: str) -> str | None:
    try:
        parsed = urlsplit(origin)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            return None
        if parsed.username is not None or parsed.password is not None:
            return None
        if parsed.path not in {"", "/"} or parsed.query or parsed.fragment:
            return None
        port = parsed.port
    except ValueError:
        return None
    host = parsed.hostname.lower()
    host_display = f"[{host}]" if ":" in host else host
    default_port = 80 if parsed.scheme == "http" else 443
    netloc = host_display if port in {None, default_port} else f"{host_display}:{port}"
    return f"{parsed.scheme}://{netloc}"


def _configured_origins(origins: list[str] | tuple[str, ...] | None) -> set[str]:
    if origins is not None:
        values = origins
    else:
        configured = os.environ.get("ARTEMUS_ALLOWED_ORIGINS", "")
        values = [value.strip() for value in configured.split(",") if value.strip()]
        if not values:
            values = list(DEFAULT_ALLOWED_ORIGINS)
    return {normalized for value in values if (normalized := _normalize_origin(value))}


class _ArtemusHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        address: tuple[str, int],
        request_handler: type[BaseHTTPRequestHandler],
        context: ArtemusAppContext,
        cookie_secure: bool,
        allowed_origins: set[str],
    ) -> None:
        self.context = context
        self.cookie_secure = cookie_secure
        self.allowed_origins = allowed_origins
        self._context_closed = False
        super().__init__(address, request_handler)

    def server_close(self) -> None:
        try:
            super().server_close()
        finally:
            if not self._context_closed:
                self._context_closed = True
                self.context.cerrar()


def create_server(
    host: str = "127.0.0.1",
    port: int = 8000,
    db_path: str = "artemus.db",
    jwt_secret: str | bytes | None = None,
    cookie_secure: bool | None = None,
    allowed_origins: list[str] | tuple[str, ...] | None = None,
    reloj: Callable[[], float] | None = None,
    plans_db_path: str = ":memory:",
    seed_plans: bool = True,
) -> ThreadingHTTPServer:
    """Build and bind the auth server; ``port=0`` selects an available port."""
    context = crear_aplicacion(
        db_path=db_path, jwt_secret=jwt_secret, reloj=reloj,
        plans_db_path=plans_db_path, seed_plans=seed_plans,
    )
    secure_cookie = _truthy(os.environ.get("ARTEMUS_COOKIE_SECURE")) if cookie_secure is None else cookie_secure
    trusted_origins = _configured_origins(allowed_origins)

    class ArtemusRequestHandler(BaseHTTPRequestHandler):
        server_version = "ArtemusAuth/1.0"
        sys_version = ""

        @property
        def _server(self) -> _ArtemusHTTPServer:
            return self.server  # type: ignore[return-value]

        def log_message(self, format: str, *args: object) -> None:
            # Avoid logging request paths or cookie-bearing request metadata.
            return

        def _send_json(
            self,
            status: HTTPStatus,
            payload: dict[str, object],
            set_cookie: str | None = None,
        ) -> None:
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            if set_cookie is not None:
                self.send_header("Set-Cookie", set_cookie)
            self.end_headers()
            self.wfile.write(body)

        def _send_error(self, status: HTTPStatus, error: str) -> None:
            self._send_json(status, {"ok": False, "error": error})

        def _trusted_mutation_origin(self) -> bool:
            fetch_site = self.headers.get("Sec-Fetch-Site", "").strip().lower()
            if fetch_site == "cross-site":
                return False
            origin_header = self.headers.get("Origin")
            if origin_header is None:
                # Non-browser clients do not send Origin; JSON is still required below.
                return True
            normalized_origin = _normalize_origin(origin_header.strip())
            if normalized_origin is None:
                return False
            if normalized_origin in self._server.allowed_origins:
                return True
            host_header = self.headers.get("Host", "").strip().lower()
            if not host_header or "/" in host_header or "@" in host_header:
                return False
            origin = urlsplit(normalized_origin)
            return origin.netloc.lower() == host_header

        def _check_mutation(
            self, permit_empty_body: bool = False, max_body_bytes: int = MAX_BODY_BYTES
        ) -> bool:
            if not self._trusted_mutation_origin():
                self._send_error(HTTPStatus.FORBIDDEN, "Origen de solicitud no permitido.")
                return False
            content_length = self.headers.get("Content-Length", "0")
            if not content_length.isdigit():
                self._send_error(HTTPStatus.BAD_REQUEST, "Longitud de solicitud inválida.")
                return False
            if int(content_length) > max_body_bytes:
                self._send_error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "La solicitud excede el tamaño permitido.")
                return False
            if self.headers.get("Transfer-Encoding"):
                self._send_error(HTTPStatus.BAD_REQUEST, "Transfer-Encoding no es compatible.")
                return False
            if permit_empty_body and int(content_length) == 0:
                return True
            content_type = self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower()
            if content_type != "application/json":
                self._send_error(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Content-Type debe ser application/json.")
                return False
            return True

        def _read_json(self, permit_empty_body: bool = False) -> dict[str, object] | None:
            content_length = int(self.headers.get("Content-Length", "0"))
            if permit_empty_body and content_length == 0:
                return None
            raw = self.rfile.read(content_length)
            try:
                payload = json.loads(raw.decode("utf-8"))
            except (ValueError, RecursionError):
                self._send_error(HTTPStatus.BAD_REQUEST, "El cuerpo debe contener JSON válido.")
                return None
            if not isinstance(payload, dict):
                self._send_error(HTTPStatus.BAD_REQUEST, "El cuerpo JSON debe ser un objeto.")
                return None
            return payload

        def _read_empty_body(self, error: str) -> bool:
            """Accept a mutation whose body is empty or {}; else answer and return False."""
            if not self._check_mutation(permit_empty_body=True):
                return False
            payload = self._read_json(permit_empty_body=True)
            if self.headers.get("Content-Length", "0") != "0" and payload is None:
                return False
            if payload not in (None, {}):
                self._send_error(HTTPStatus.BAD_REQUEST, error)
                return False
            return True

        def _cookie_token(self) -> str | None:
            raw_cookie = self.headers.get("Cookie", "")
            try:
                cookies = SimpleCookie()
                cookies.load(raw_cookie)
                morsel = cookies.get(COOKIE_NAME)
                return morsel.value if morsel else None
            except Exception:
                return None

        def _session_cookie(self, token: str, clear: bool = False) -> str:
            value = "" if clear else token
            parts = [f"{COOKIE_NAME}={value}", "Path=/", "HttpOnly", "SameSite=Strict"]
            if clear:
                parts.append("Max-Age=0")
            if self._server.cookie_secure:
                parts.append("Secure")
            return "; ".join(parts)

        def _api_path(self) -> str:
            return urlsplit(self.path).path

        def _usuario_actual(self) -> dict[str, object]:
            """Return the signed-in user, or raise ErrorAutenticacion (HTTP 401)."""
            sesion = self._server.context.frm_login.obtener_sesion_actual(self._cookie_token())
            return sesion["usuario"]

        def _dispatch_proyectos(self, method: str, path: str) -> None:
            """Routes under /api/proyectos (US-02 to US-06). Domain errors reach _dispatch."""
            frm_terreno = self._server.context.frm_terreno
            frm_generador = self._server.context.frm_generador_layout

            match_resumen = RUTA_RESUMEN.fullmatch(path)
            if match_resumen is not None:
                if method != "GET":
                    self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")
                    return
                result = self._server.context.frm_espacios.consultar_resumen(
                    self._usuario_actual(), match_resumen["proyecto_id"]
                )
                self._send_json(HTTPStatus.OK, result)
                return

            auditoria = re.fullmatch(r"/api/proyectos/([A-Za-z0-9-]{1,64})/(auditoria|revision)", path)
            if auditoria:
                usuario = self._usuario_actual()
                if auditoria[2] == "auditoria" and method == "GET":
                    self._send_json(HTTPStatus.OK, frm_generador.obtener_ficha_auditoria(usuario, auditoria[1]))
                elif auditoria[2] == "revision" and method == "POST":
                    if not self._check_mutation():
                        return
                    payload = self._read_json()
                    if payload is not None:
                        self._send_json(HTTPStatus.CREATED, frm_generador.registrar_revision(usuario, auditoria[1], payload))
                else:
                    self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")
                return

            exportacion = RUTA_EXPORTACION.fullmatch(path)
            if exportacion is not None and method == "GET":
                usuario = self._usuario_actual()
                consulta = parse_qs(urlsplit(self.path).query, keep_blank_values=True)
                versiones = consulta.get("version_id", [])
                if versiones and (len(versiones) != 1 or not re.fullmatch(r"[A-Za-z0-9-]{1,64}", versiones[0])):
                    raise ErrorValidacion("Identificador de versión inválido.")
                resultado = frm_generador.exportar_archivo(
                    exportacion["proyecto_id"], exportacion["formato"],
                    versiones[0] if versiones else None, usuario=usuario,
                )
                contenido = resultado["contenido"]
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", resultado["mime_type"])
                self.send_header("Content-Disposition", f'attachment; filename="{resultado["nombre_archivo"]}"')
                self.send_header("Content-Length", str(len(contenido)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("X-Content-Type-Options", "nosniff")
                self.end_headers()
                self.wfile.write(contenido)
                return

            match_propuesta = RUTA_PROPUESTA.fullmatch(path)
            if match_propuesta is not None:
                proyecto_id = match_propuesta["proyecto_id"]
                accion = match_propuesta["accion"]
                if accion is None and method == "GET":
                    result = frm_generador.listar_versiones(self._usuario_actual(), proyecto_id)
                    self._send_json(HTTPStatus.OK, result)
                    return
                if accion == "comparar" and method == "GET":
                    consulta = parse_qs(urlsplit(self.path).query)
                    v1, v2 = consulta.get("v1", [""])[0], consulta.get("v2", [""])[0]
                    if not v1 or not v2:
                        self._send_error(HTTPStatus.BAD_REQUEST, "Indique las dos versiones a comparar en v1 y v2.")
                        return
                    result = frm_generador.comparar_versiones(self._usuario_actual(), proyecto_id, v1, v2)
                    self._send_json(HTTPStatus.OK, result)
                    return
                if accion in ("generar", "regenerar") and method == "POST":
                    # Generation reads everything from the stored project: the body is empty or {}.
                    if not self._read_empty_body("El cuerpo de la generación debe estar vacío."):
                        return
                    if accion == "generar":
                        result = frm_generador.generar_layout(self._usuario_actual(), proyecto_id)
                    else:
                        result = frm_generador.regenerar_layout(self._usuario_actual(), proyecto_id)
                    self._send_json(HTTPStatus.CREATED, result)
                    return
                self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")
                return

            match_version = RUTA_VERSION.fullmatch(path)
            if match_version is not None:
                proyecto_id, version_id = match_version["proyecto_id"], match_version["version_id"]
                if method != "POST":
                    self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")
                    return
                if match_version["accion"] == "restaurar":
                    if not self._read_empty_body("El cuerpo de la restauración debe estar vacío."):
                        return
                    result = frm_generador.restaurar_version(self._usuario_actual(), proyecto_id, version_id)
                else:
                    if not self._check_mutation():
                        return
                    payload = self._read_json()
                    if payload is None:
                        return
                    usuario = self._usuario_actual()
                    if match_version["accion"] == "aceptar":
                        result = frm_generador.aceptar_version(
                            usuario, proyecto_id, version_id, confirmado=payload.get("confirmado") is True
                        )
                        self._send_json(HTTPStatus.OK, result)
                        return
                    result = frm_generador.editar_layout(usuario, proyecto_id, version_id, payload)
                self._send_json(HTTPStatus.CREATED, result)
                return

            match_preferencias = RUTA_PREFERENCIAS.fullmatch(path)
            if match_preferencias is not None:
                proyecto_id = match_preferencias["proyecto_id"]
                frm_espacios = self._server.context.frm_espacios
                if method == "GET":
                    result = frm_espacios.obtener_preferencias(self._usuario_actual(), proyecto_id)
                    self._send_json(HTTPStatus.OK, result)
                    return
                if method == "PUT":
                    if not self._check_mutation():
                        return
                    payload = self._read_json()
                    if payload is None:
                        return
                    result = frm_espacios.guardar_preferencias(
                        self._usuario_actual(), proyecto_id, payload
                    )
                    self._send_json(HTTPStatus.OK, result)
                    return
                self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")
                return

            match_espacio = RUTA_ESPACIO.fullmatch(path)
            if match_espacio is not None:
                proyecto_id = match_espacio["proyecto_id"]
                espacio_id = match_espacio["espacio_id"]
                frm_espacios = self._server.context.frm_espacios
                if method == "PUT":
                    if not self._check_mutation():
                        return
                    payload = self._read_json()
                    if payload is None:
                        return
                    result = frm_espacios.editar_espacio(
                        self._usuario_actual(), proyecto_id, espacio_id, payload
                    )
                    self._send_json(HTTPStatus.OK, result)
                    return
                if method == "DELETE":
                    if not self._check_mutation(permit_empty_body=True):
                        return
                    if self.headers.get("Content-Length", "0") != "0":
                        self._send_error(HTTPStatus.BAD_REQUEST, "El cuerpo de DELETE debe estar vacío.")
                        return
                    result = frm_espacios.eliminar_espacio(
                        self._usuario_actual(), proyecto_id, espacio_id
                    )
                    self._send_json(HTTPStatus.OK, result)
                    return
                self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")
                return

            match_espacios = RUTA_ESPACIOS.fullmatch(path)
            if match_espacios is not None:
                proyecto_id = match_espacios["proyecto_id"]
                frm_espacios = self._server.context.frm_espacios
                if method == "GET":
                    result = frm_espacios.listar_espacios(self._usuario_actual(), proyecto_id)
                    self._send_json(HTTPStatus.OK, result)
                    return
                if method == "POST":
                    if not self._check_mutation():
                        return
                    payload = self._read_json()
                    if payload is None:
                        return
                    result = frm_espacios.agregar_espacio(
                        self._usuario_actual(), proyecto_id, payload
                    )
                    self._send_json(HTTPStatus.CREATED, result)
                    return
                self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")
                return

            if path == "/api/proyectos":
                if method == "GET":
                    self._send_json(HTTPStatus.OK, frm_terreno.listar_proyectos(self._usuario_actual()))
                    return
                if method == "POST":
                    if not self._check_mutation():
                        return
                    payload = self._read_json()
                    if payload is None:
                        return
                    result = frm_terreno.crear_proyecto(self._usuario_actual(), payload)
                    self._send_json(HTTPStatus.CREATED, result)
                    return
                self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")
                return

            match = RUTA_PROYECTO.fullmatch(path)
            if match is None:
                self._send_error(HTTPStatus.NOT_FOUND, "Ruta API no encontrada.")
                return
            proyecto_id = match["proyecto_id"]

            if match["terreno"]:
                if method == "GET":
                    result = frm_terreno.consultar_terreno(self._usuario_actual(), proyecto_id)
                    self._send_json(HTTPStatus.OK, result)
                    return
                if method == "PUT":
                    if not self._check_mutation():
                        return
                    payload = self._read_json()
                    if payload is None:
                        return
                    result = frm_terreno.guardar_terreno(self._usuario_actual(), proyecto_id, payload)
                    self._send_json(HTTPStatus.OK, result)
                    return
                self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")
                return

            if method == "GET":
                result = frm_terreno.obtener_proyecto(self._usuario_actual(), proyecto_id)
                self._send_json(HTTPStatus.OK, result)
                return
            if method == "DELETE":
                if not self._check_mutation(permit_empty_body=True):
                    return
                if self.headers.get("Content-Length", "0") != "0":
                    self._send_error(HTTPStatus.BAD_REQUEST, "El cuerpo de DELETE debe estar vacío.")
                    return
                result = frm_terreno.eliminar_proyecto(self._usuario_actual(), proyecto_id)
                self._send_json(HTTPStatus.OK, result)
                return
            self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")


        def _dispatch_planos(self, method: str, path: str) -> None:
            planos = self._server.context.planos
            if path == "/api/plans":
                if method == "GET":
                    query = parse_qs(urlsplit(self.path).query)
                    datos = planos.listar(
                        self._usuario_actual(),
                        search=query.get("search", [""])[0],
                        plan_type=query.get("type", ["all"])[0],
                        sort=query.get("sort", ["updated"])[0],
                    )
                    self._send_json(HTTPStatus.OK, datos)
                    return
                if method == "POST":
                    usuario = self._usuario_actual()
                    if not self._check_mutation(max_body_bytes=MAX_PLAN_BODY_BYTES):
                        return
                    payload = self._read_json()
                    if payload is not None:
                        self._send_json(HTTPStatus.CREATED, planos.crear(usuario, payload))
                    return
                self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")
                return

            match = RUTA_PLANO.fullmatch(path)
            if match is None:
                self._send_error(HTTPStatus.NOT_FOUND, "Ruta API no encontrada.")
                return

            usuario = self._usuario_actual()
            plan_id, accion = match["plan_id"], match["accion"]
            if accion == "permissions":
                if method == "GET":
                    self._send_json(HTTPStatus.OK, planos.listar_permisos(usuario, plan_id))
                    return
                if method == "PUT":
                    if not self._check_mutation():
                        return
                    payload = self._read_json()
                    if payload is not None:
                        self._send_json(HTTPStatus.OK, planos.guardar_permiso(usuario, plan_id, payload))
                    return
            elif accion == "duplicate":
                if method == "POST":
                    if not self._check_mutation(permit_empty_body=True):
                        return
                    if int(self.headers.get("Content-Length", "0")):
                        payload = self._read_json()
                        if payload is None:
                            return
                        if payload:
                            self._send_error(HTTPStatus.BAD_REQUEST, "El cuerpo debe estar vacío.")
                            return
                    self._send_json(HTTPStatus.CREATED, planos.duplicar(usuario, plan_id))
                    return
            elif method == "GET":
                self._send_json(HTTPStatus.OK, planos.obtener(usuario, plan_id))
                return
            elif method in {"PUT", "PATCH"}:
                if not self._check_mutation(max_body_bytes=MAX_PLAN_BODY_BYTES):
                    return
                payload = self._read_json()
                if payload is not None:
                    self._send_json(HTTPStatus.OK, planos.guardar(usuario, plan_id, payload))
                return
            elif method == "DELETE":
                if not self._check_mutation(permit_empty_body=True):
                    return
                if int(self.headers.get("Content-Length", "0")):
                    self._send_error(HTTPStatus.BAD_REQUEST, "El cuerpo de DELETE debe estar vacío.")
                    return
                self._send_json(HTTPStatus.OK, planos.eliminar(usuario, plan_id))
                return
            self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")

        def _dispatch(self, method: str) -> None:
            path = self._api_path()
            try:
                if (path in ("/", "/propietario", "/arquitecto") or path.startswith("/assets/")) and method == "GET":
                    from pathlib import Path
                    import mimetypes
                    dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
                    es_ruta_app = path in ("/", "/propietario", "/arquitecto")
                    archivo = (dist / ("index.html" if es_ruta_app else path.lstrip("/"))).resolve()
                    if not archivo.is_relative_to(dist.resolve()):
                        self._send_error(HTTPStatus.NOT_FOUND, "Archivo no encontrado.")
                        return
                    if archivo.is_file():
                        contenido = archivo.read_bytes()
                        mime = "text/html; charset=utf-8" if es_ruta_app else mimetypes.guess_type(archivo.name)[0] or "application/octet-stream"
                    elif es_ruta_app:
                        contenido = b'<!doctype html><html lang="es"><title>Artemus</title><body>Artemus API. Inicie el frontend con npm --prefix frontend run dev.</body></html>'
                        mime = "text/html; charset=utf-8"
                    else:
                        self._send_error(HTTPStatus.NOT_FOUND, "Archivo no encontrado.")
                        return
                    self.send_response(HTTPStatus.OK)
                    self.send_header("Content-Type", mime)
                    self.send_header("Content-Length", str(len(contenido)))
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.end_headers()
                    self.wfile.write(contenido)
                    return

                notificacion = re.fullmatch(r"/api/notificaciones/([A-Za-z0-9-]{1,64})/leer", path)
                if path == "/api/notificaciones" or notificacion:
                    usuario = self._usuario_actual()
                    frm = self._server.context.frm_generador_layout
                    if path == "/api/notificaciones" and method == "GET":
                        self._send_json(HTTPStatus.OK, frm.listar_notificaciones(usuario))
                    elif notificacion and method == "POST":
                        if not self._read_empty_body("El cuerpo debe estar vacío."):
                            return
                        self._send_json(HTTPStatus.OK, frm.marcar_notificacion_leida(usuario, notificacion[1]))
                    else:
                        self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")
                    return

                if path == "/api/auth/register" and method == "POST":
                    if not self._check_mutation():
                        return
                    payload = self._read_json()
                    if payload is None:
                        return
                    result = self._server.context.frm_login.registrar_usuario(payload)
                    token = str(result.pop("token"))
                    self._send_json(
                        HTTPStatus.CREATED,
                        result,
                        set_cookie=self._session_cookie(token),
                    )
                    return

                if path == "/api/auth/login" and method == "POST":
                    if not self._check_mutation():
                        return
                    payload = self._read_json()
                    if payload is None:
                        return
                    result = self._server.context.frm_login.iniciar_sesion(payload)
                    token = str(result.pop("token"))
                    self._send_json(HTTPStatus.OK, result, set_cookie=self._session_cookie(token))
                    return

                if path == "/api/auth/logout" and method == "POST":
                    if not self._check_mutation(permit_empty_body=True):
                        return
                    payload = self._read_json(permit_empty_body=True)
                    if self.headers.get("Content-Length", "0") != "0" and payload is None:
                        return
                    if payload not in (None, {}):
                        self._send_error(HTTPStatus.BAD_REQUEST, "El cuerpo de logout debe estar vacío.")
                        return
                    self._server.context.frm_login.cerrar_sesion(self._cookie_token())
                    self._send_json(
                        HTTPStatus.OK,
                        {"ok": True},
                        set_cookie=self._session_cookie("", clear=True),
                    )
                    return

                if path == "/api/auth/me" and method == "GET":
                    result = self._server.context.frm_login.obtener_sesion_actual(self._cookie_token())
                    self._send_json(HTTPStatus.OK, result)
                    return

                if path.startswith("/api/auth/"):
                    self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")
                    return

                if path == "/api/export/pdf":
                    if method != "POST":
                        self._send_error(HTTPStatus.METHOD_NOT_ALLOWED, "Método no permitido.")
                        return
                    self._usuario_actual()
                    if not self._check_mutation(max_body_bytes=MAX_PLAN_BODY_BYTES):
                        return
                    payload = self._read_json()
                    if payload is None:
                        return
                    try:
                        plan = validate_plan(payload.get("plan"))
                    except PlanValidationError as exc:
                        raise ErrorValidacion(f"{exc.field}: {exc}") from exc
                    options = payload.get("options", {})
                    if not isinstance(options, dict):
                        raise ErrorValidacion("Opciones de exportación inválidas.")
                    if options.get("paperSize", "A4") not in ("A4", "letter"):
                        raise ErrorValidacion("Tamaño de papel inválido.")
                    for key in ("blackAndWhite", "includeDimensions", "includeLabels", "includeSchedule"):
                        if key in options and not isinstance(options[key], bool):
                            raise ErrorValidacion(f"{key} debe ser booleano.")
                    if "floorId" in options and not any(f["id"] == options["floorId"] for f in plan["floors"]):
                        raise ErrorValidacion("Planta inválida.")
                    contenido = generate_plan_pdf(plan, options)
                    self.send_response(HTTPStatus.OK)
                    self.send_header("Content-Type", "application/pdf")
                    self.send_header("Content-Disposition", 'attachment; filename="plano.pdf"')
                    self.send_header("Content-Length", str(len(contenido)))
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.end_headers()
                    self.wfile.write(contenido)
                    return

                if path == "/api/plans" or path.startswith("/api/plans/"):
                    self._dispatch_planos(method, path)
                    return

                if path == "/api/proyectos" or path.startswith("/api/proyectos/"):
                    self._dispatch_proyectos(method, path)
                    return

                self._send_error(HTTPStatus.NOT_FOUND, "Ruta API no encontrada.")
            except ErrorAutenticacion as exc:
                self._send_error(HTTPStatus.UNAUTHORIZED, str(exc))
            except ErrorConflictoPlan as exc:
                self._send_error(HTTPStatus.CONFLICT, str(exc))
            except ErrorPermiso as exc:
                self._send_error(HTTPStatus.FORBIDDEN, str(exc))
            except ErrorNoEncontrado as exc:
                self._send_error(HTTPStatus.NOT_FOUND, str(exc))
            except ErrorValidacion as exc:
                payload: dict[str, object] = {"ok": False, "error": str(exc)}
                if exc.campos:
                    payload["campos"] = exc.campos
                if exc.detalles:
                    payload["detalles"] = exc.detalles
                self._send_json(HTTPStatus.BAD_REQUEST, payload)
            except ErrorNegocio as exc:
                payload = {"ok": False, "error": str(exc)}
                if exc.detalles:
                    payload["detalles"] = exc.detalles
                self._send_json(HTTPStatus.UNPROCESSABLE_ENTITY, payload)
            except Exception:
                self._send_error(HTTPStatus.INTERNAL_SERVER_ERROR, "Error interno del servidor.")

        def do_GET(self) -> None:
            self._dispatch("GET")

        def do_POST(self) -> None:
            self._dispatch("POST")

        def do_PUT(self) -> None:
            self._dispatch("PUT")

        def do_PATCH(self) -> None:
            self._dispatch("PATCH")

        def do_DELETE(self) -> None:
            self._dispatch("DELETE")

    try:
        return _ArtemusHTTPServer(
            (host, port),
            ArtemusRequestHandler,
            context,
            cookie_secure=secure_cookie,
            allowed_origins=trusted_origins,
        )
    except Exception:
        context.cerrar()
        raise


def main() -> None:
    parser = argparse.ArgumentParser(description="Servidor HTTP de autenticación Artemus.")
    parser.add_argument("--host", default="127.0.0.1", help="Dirección de escucha (predeterminado: 127.0.0.1).")
    parser.add_argument("--port", type=int, default=8000, help="Puerto HTTP (predeterminado: 8000).")
    parser.add_argument("--db", default="artemus.db", help="Ruta del archivo SQLite.")
    parser.add_argument("--seed-demo", action="store_true", help="Crear las dos cuentas demo de forma idempotente.")
    parser.add_argument("--plans-db", default="spaceplanner.db", help="Archivo SQLite de planos libres.")
    parser.add_argument("--no-seed", action="store_true", help="Desactivar los planos libres de ejemplo.")
    args = parser.parse_args()

    server = create_server(
        host=args.host, port=args.port, db_path=args.db,
        plans_db_path=args.plans_db, seed_plans=not args.no_seed,
    )
    try:
        if args.seed_demo:
            poblar_datos_demo(server.context)
        print(f"Artemus auth API escuchando en http://{args.host}:{server.server_address[1]}")
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
