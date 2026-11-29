"""Servidor HTTP y enrutador REST de Artemus App (capa_presentacion).

Delega todas las operaciones estrictamente a FrmLogin, FrmTerreno, FrmEspacios
y FrmGeneradorLayout sin acceder nunca directamente a la capa de datos.
"""

from __future__ import annotations

import json
import mimetypes
import re
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlparse

from src.controllers.exceptions import (
    ErrorArtemus,
    ErrorAutenticacion,
    ErrorAutorizacion,
    ErrorValidacion,
)

from .frm_espacios import FrmEspacios
from .frm_generador_layout import FrmGeneradorLayout
from .frm_login import FrmLogin
from .frm_terreno import FrmTerreno

STATIC_DIR = Path(__file__).resolve().parent / "static"


class ArtemusViewsBundle:
    """Agrupa las 4 vistas principales de la capa de presentación."""

    def __init__(
        self,
        frm_login: FrmLogin,
        frm_terreno: FrmTerreno,
        frm_espacios: FrmEspacios,
        frm_generador_layout: FrmGeneradorLayout,
    ) -> None:
        self.frm_login = frm_login
        self.frm_terreno = frm_terreno
        self.frm_espacios = frm_espacios
        self.frm_generador_layout = frm_generador_layout


def crear_servidor_http(
    views: ArtemusViewsBundle,
    host: str = "127.0.0.1",
    port: int = 8000,
) -> ThreadingHTTPServer:
    """Crea un ThreadingHTTPServer enlazado a las vistas de Artemus App."""

    class ArtemusRequestHandler(BaseHTTPRequestHandler):
        server_version = "ArtemusHTTP/1.0"

        def log_message(self, format: str, *args: Any) -> None:
            # Mantener logs limpios salvo error explícito
            return

        def _extraer_token(self) -> str:
            auth = self.headers.get("Authorization", "")
            if auth.lower().startswith("bearer "):
                return auth[7:].strip()
            qs = parse_qs(urlparse(self.path).query)
            if "token" in qs and qs["token"]:
                return qs["token"][0]
            return ""

        def _autenticar(self) -> dict[str, Any]:
            token = self._extraer_token()
            resp = views.frm_login.obtener_sesion_actual(token)
            return resp["usuario"]

        def _verificar_acceso_proyecto(self, proyecto_id: str, usuario: dict[str, Any], solo_propietario: bool = False) -> dict[str, Any]:
            proyecto = views.frm_terreno.obtener_proyecto(proyecto_id, usuario)["proyecto"]
            if solo_propietario and proyecto["usuario_id"] != usuario["id"]:
                raise ErrorAutorizacion("Solo el propietario del proyecto puede realizar esta modificación.")
            return proyecto

        def _leer_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or 0)
            if length > 2 * 1024 * 1024:
                raise ErrorValidacion("El cuerpo de la solicitud excede el límite permitido (2 MB).")
            if length == 0:
                return {}
            raw = self.rfile.read(length)
            try:
                data = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise ErrorValidacion("El cuerpo JSON enviado está mal formado.") from exc
            if not isinstance(data, dict):
                raise ErrorValidacion("Se esperaba un objeto JSON válido.")
            return data

        def _enviar_cabeceras_seguridad(self) -> None:
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "no-referrer")

        def _enviar_json(self, status: int, payload: dict[str, Any]) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self._enviar_cabeceras_seguridad()
            self.end_headers()
            self.wfile.write(body)

        def _enviar_archivo(self, contenido: bytes, mime_type: str, nombre_archivo: str) -> None:
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", mime_type)
            self.send_header("Content-Disposition", f'attachment; filename="{nombre_archivo}"')
            self.send_header("Content-Length", str(len(contenido)))
            self._enviar_cabeceras_seguridad()
            self.end_headers()
            self.wfile.write(contenido)

        def _servir_estatico(self, path: str) -> None:
            if path in ("/", "/propietario", "/arquitecto", "/login"):
                objetivo = STATIC_DIR / "index.html"
            else:
                rel = path.lstrip("/")
                if rel.startswith("static/"):
                    rel = rel[len("static/"):]
                objetivo = (STATIC_DIR / rel).resolve()
                if not str(objetivo).startswith(str(STATIC_DIR.resolve())) or not objetivo.is_file():
                    self._enviar_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Recurso no encontrado."})
                    return

            mime, _ = mimetypes.guess_type(str(objetivo))
            contenido = objetivo.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", f"{mime or 'application/octet-stream'}; charset=utf-8" if (mime or "").startswith("text/") or mime == "application/javascript" else (mime or "application/octet-stream"))
            self.send_header("Content-Length", str(len(contenido)))
            self._enviar_cabeceras_seguridad()
            self.end_headers()
            self.wfile.write(contenido)

        def _manejar(self, metodo: str) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            qs = parse_qs(parsed.query)

            if not path.startswith("/api/"):
                if metodo == "GET":
                    self._servir_estatico(path)
                else:
                    self._enviar_json(HTTPStatus.METHOD_NOT_ALLOWED, {"ok": False, "error": "Método no permitido."})
                return

            try:
                # === Salud ===
                if path == "/api/health" and metodo == "GET":
                    self._enviar_json(HTTPStatus.OK, {"ok": True, "servicio": "Artemus App"})
                    return

                # === US-01: Autenticación ===
                if path == "/api/auth/register" and metodo == "POST":
                    resp = views.frm_login.registrar_usuario(self._leer_json())
                    self._enviar_json(HTTPStatus.CREATED, resp)
                    return

                if path == "/api/auth/login" and metodo == "POST":
                    resp = views.frm_login.iniciar_sesion(self._leer_json())
                    self._enviar_json(HTTPStatus.OK, resp)
                    return

                if path == "/api/auth/logout" and metodo == "POST":
                    resp = views.frm_login.cerrar_sesion(self._extraer_token())
                    self._enviar_json(HTTPStatus.OK, resp)
                    return

                if path == "/api/auth/me" and metodo == "GET":
                    resp = views.frm_login.obtener_sesion_actual(self._extraer_token())
                    self._enviar_json(HTTPStatus.OK, resp)
                    return

                # Todas las rutas siguientes requieren JWT válido
                usuario = self._autenticar()

                # === Notificaciones (US-09) ===
                if path == "/api/notificaciones" and metodo == "GET":
                    self._enviar_json(HTTPStatus.OK, views.frm_generador_layout.listar_notificaciones(usuario["id"]))
                    return

                m_notif = re.fullmatch(r"/api/notificaciones/([^/]+)/leer", path)
                if m_notif and metodo == "POST":
                    self._enviar_json(
                        HTTPStatus.OK,
                        views.frm_generador_layout.marcar_notificacion_leida(m_notif.group(1), usuario["id"]),
                    )
                    return

                # === Proyectos ===
                if path == "/api/proyectos":
                    if metodo == "GET":
                        self._enviar_json(HTTPStatus.OK, views.frm_terreno.listar_proyectos(usuario))
                        return
                    if metodo == "POST":
                        if usuario["rol"] != "PROPIETARIO":
                            raise ErrorAutorizacion("Solo los propietarios pueden crear proyectos residenciales.")
                        self._enviar_json(HTTPStatus.CREATED, views.frm_terreno.crear_proyecto(usuario, self._leer_json()))
                        return

                m_proj = re.fullmatch(r"/api/proyectos/([^/]+)", path)
                if m_proj:
                    pid = m_proj.group(1)
                    if metodo == "GET":
                        self._enviar_json(HTTPStatus.OK, views.frm_terreno.obtener_proyecto(pid, usuario))
                        return
                    if metodo == "DELETE":
                        self._enviar_json(HTTPStatus.OK, views.frm_terreno.eliminar_proyecto(pid, usuario))
                        return

                # === US-02: Terreno ===
                m_terr = re.fullmatch(r"/api/proyectos/([^/]+)/terreno", path)
                if m_terr:
                    pid = m_terr.group(1)
                    if metodo == "GET":
                        self._verificar_acceso_proyecto(pid, usuario)
                        self._enviar_json(HTTPStatus.OK, views.frm_terreno.consultar_terreno(pid))
                        return
                    if metodo in ("POST", "PUT"):
                        self._verificar_acceso_proyecto(pid, usuario, solo_propietario=True)
                        self._enviar_json(HTTPStatus.OK, views.frm_terreno.guardar_terreno(pid, self._leer_json()))
                        return

                # === US-03: Espacios ===
                m_esp = re.fullmatch(r"/api/proyectos/([^/]+)/espacios", path)
                if m_esp:
                    pid = m_esp.group(1)
                    if metodo == "GET":
                        self._verificar_acceso_proyecto(pid, usuario)
                        self._enviar_json(HTTPStatus.OK, views.frm_espacios.listar_espacios(pid))
                        return
                    if metodo == "POST":
                        self._verificar_acceso_proyecto(pid, usuario, solo_propietario=True)
                        self._enviar_json(HTTPStatus.CREATED, views.frm_espacios.agregar_espacio(pid, self._leer_json()))
                        return

                m_esp_id = re.fullmatch(r"/api/proyectos/([^/]+)/espacios/([^/]+)", path)
                if m_esp_id:
                    pid, eid = m_esp_id.group(1), m_esp_id.group(2)
                    self._verificar_acceso_proyecto(pid, usuario, solo_propietario=True)
                    if metodo == "PUT":
                        self._enviar_json(HTTPStatus.OK, views.frm_espacios.editar_espacio(pid, eid, self._leer_json()))
                        return
                    if metodo == "DELETE":
                        self._enviar_json(HTTPStatus.OK, views.frm_espacios.eliminar_espacio(pid, eid))
                        return

                # === US-04: Preferencias ===
                m_pref = re.fullmatch(r"/api/proyectos/([^/]+)/preferencias", path)
                if m_pref:
                    pid = m_pref.group(1)
                    if metodo == "GET":
                        self._verificar_acceso_proyecto(pid, usuario)
                        self._enviar_json(HTTPStatus.OK, views.frm_espacios.obtener_preferencias(pid))
                        return
                    if metodo in ("POST", "PUT"):
                        self._verificar_acceso_proyecto(pid, usuario, solo_propietario=True)
                        self._enviar_json(HTTPStatus.OK, views.frm_espacios.guardar_preferencias(pid, self._leer_json()))
                        return

                # === US-10: Resumen ===
                m_res = re.fullmatch(r"/api/proyectos/([^/]+)/resumen", path)
                if m_res and metodo == "GET":
                    pid = m_res.group(1)
                    self._verificar_acceso_proyecto(pid, usuario)
                    self._enviar_json(HTTPStatus.OK, views.frm_espacios.consultar_resumen(pid))
                    return

                # === US-05/06/07: Propuesta y versiones 2D ===
                m_prop = re.fullmatch(r"/api/proyectos/([^/]+)/propuesta", path)
                if m_prop and metodo == "GET":
                    pid = m_prop.group(1)
                    self._verificar_acceso_proyecto(pid, usuario)
                    self._enviar_json(HTTPStatus.OK, views.frm_generador_layout.listar_versiones(pid))
                    return

                m_comp = re.fullmatch(r"/api/proyectos/([^/]+)/propuesta/comparar", path)
                if m_comp and metodo == "GET":
                    pid = m_comp.group(1)
                    self._verificar_acceso_proyecto(pid, usuario)
                    v1 = qs.get("v1", [""])[0]
                    v2 = qs.get("v2", [""])[0]
                    self._enviar_json(
                        HTTPStatus.OK,
                        views.frm_generador_layout.comparar_versiones(pid, v1, v2),
                    )
                    return

                m_gen = re.fullmatch(r"/api/proyectos/([^/]+)/propuesta/generar", path)
                if m_gen and metodo == "POST":
                    pid = m_gen.group(1)
                    self._verificar_acceso_proyecto(pid, usuario, solo_propietario=True)
                    self._enviar_json(HTTPStatus.CREATED, views.frm_generador_layout.generar_layout(pid))
                    return

                m_regen = re.fullmatch(r"/api/proyectos/([^/]+)/propuesta/regenerar", path)
                if m_regen and metodo == "POST":
                    pid = m_regen.group(1)
                    self._verificar_acceso_proyecto(pid, usuario, solo_propietario=True)
                    self._enviar_json(HTTPStatus.CREATED, views.frm_generador_layout.regenerar_layout(pid))
                    return

                m_edit = re.fullmatch(r"/api/proyectos/([^/]+)/versiones/([^/]+)/editar", path)
                if m_edit and metodo == "POST":
                    pid, vid = m_edit.group(1), m_edit.group(2)
                    self._verificar_acceso_proyecto(pid, usuario, solo_propietario=True)
                    body = self._leer_json()
                    self._enviar_json(
                        HTTPStatus.CREATED,
                        views.frm_generador_layout.editar_layout(pid, vid, body.get("espacios", [])),
                    )
                    return

                m_rest = re.fullmatch(r"/api/proyectos/([^/]+)/versiones/([^/]+)/restaurar", path)
                if m_rest and metodo == "POST":
                    pid, vid = m_rest.group(1), m_rest.group(2)
                    self._verificar_acceso_proyecto(pid, usuario, solo_propietario=True)
                    self._enviar_json(
                        HTTPStatus.CREATED,
                        views.frm_generador_layout.restaurar_version(pid, vid),
                    )
                    return

                m_acep = re.fullmatch(r"/api/proyectos/([^/]+)/versiones/([^/]+)/aceptar", path)
                if m_acep and metodo == "POST":
                    pid, vid = m_acep.group(1), m_acep.group(2)
                    self._verificar_acceso_proyecto(pid, usuario, solo_propietario=True)
                    body = self._leer_json()
                    self._enviar_json(
                        HTTPStatus.OK,
                        views.frm_generador_layout.aceptar_version(
                            pid, vid, confirmado=bool(body.get("confirmado", False))
                        ),
                    )
                    return

                # === US-08: Exportación PDF / DXF ===
                m_exp_list = re.fullmatch(r"/api/proyectos/([^/]+)/exportaciones", path)
                if m_exp_list and metodo == "GET":
                    pid = m_exp_list.group(1)
                    self._verificar_acceso_proyecto(pid, usuario)
                    self._enviar_json(HTTPStatus.OK, views.frm_generador_layout.listar_exportaciones(pid))
                    return

                m_exp = re.fullmatch(r"/api/proyectos/([^/]+)/exportar/(pdf|dxf)", path, re.IGNORECASE)
                if m_exp and metodo == "GET":
                    pid, fmt = m_exp.group(1), m_exp.group(2).upper()
                    self._verificar_acceso_proyecto(pid, usuario)
                    vid = qs.get("version_id", [None])[0]
                    res = views.frm_generador_layout.exportar_archivo(pid, fmt, version_id=vid)
                    self._enviar_archivo(res["contenido"], res["mime_type"], res["nombre_archivo"])
                    return

                # === US-09: Revisión por arquitecto ===
                m_aud = re.fullmatch(r"/api/proyectos/([^/]+)/auditoria", path)
                if m_aud and metodo == "GET":
                    pid = m_aud.group(1)
                    self._enviar_json(
                        HTTPStatus.OK,
                        views.frm_generador_layout.obtener_ficha_auditoria(pid, usuario),
                    )
                    return

                m_rev = re.fullmatch(r"/api/proyectos/([^/]+)/revision", path)
                if m_rev and metodo == "POST":
                    pid = m_rev.group(1)
                    self._enviar_json(
                        HTTPStatus.CREATED,
                        views.frm_generador_layout.registrar_revision(pid, usuario, self._leer_json()),
                    )
                    return

                self._enviar_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": "Ruta API no encontrada."})

            except ErrorArtemus as exc:
                self._enviar_json(exc.status_code, exc.a_dict())
            except Exception:
                # Nunca exponer trazas ni detalles internos del servidor al cliente (US-01 AC1)
                self._enviar_json(
                    HTTPStatus.INTERNAL_SERVER_ERROR,
                    {"ok": False, "error": "Ocurrió un error interno al procesar la solicitud."},
                )

        def do_GET(self) -> None:
            self._manejar("GET")

        def do_POST(self) -> None:
            self._manejar("POST")

        def do_PUT(self) -> None:
            self._manejar("PUT")

        def do_DELETE(self) -> None:
            self._manejar("DELETE")

    return ThreadingHTTPServer((host, port), ArtemusRequestHandler)
