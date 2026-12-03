"""Request orchestration for the 2D layout generator (US-05) and its editing (US-06)."""

from __future__ import annotations

from typing import Any

from src.controllers.revision_controller import RevisionController
from src.controllers.propuesta_controller import PropuestaController
from src.controllers.exportacion_controller import ExportacionController


class FrmGeneradorLayout:
    """Maps HTTP requests and the signed-in user to proposal operations."""

    def __init__(self, propuesta_controller: PropuestaController, exportacion_controller: ExportacionController, revision_controller: RevisionController | None = None) -> None:
        self._propuesta_controller = propuesta_controller
        self._exportacion_controller = exportacion_controller
        self._revision_controller = revision_controller

    def exportar_archivo(
        self, proyecto_id: str, formato: str, version_id: str | None = None, *, usuario: dict[str, Any]
    ) -> dict[str, Any]:
        return self._exportacion_controller.exportar(proyecto_id, formato, version_id, usuario=usuario)

    def listar_versiones(self, usuario: dict[str, Any], proyecto_id: str) -> dict[str, Any]:
        return self._propuesta_controller.listar_versiones(proyecto_id, usuario)

    def generar_layout(self, usuario: dict[str, Any], proyecto_id: str) -> dict[str, Any]:
        return self._propuesta_controller.generar_propuesta(proyecto_id, usuario)

    def regenerar_layout(self, usuario: dict[str, Any], proyecto_id: str) -> dict[str, Any]:
        return self._propuesta_controller.regenerar_propuesta(proyecto_id, usuario)

    def editar_layout(
        self, usuario: dict[str, Any], proyecto_id: str, version_id: str, payload: dict[str, Any]
    ) -> dict[str, Any]:
        return self._propuesta_controller.editar_layout(proyecto_id, version_id, payload.get("espacios"), usuario)

    def restaurar_version(self, usuario: dict[str, Any], proyecto_id: str, version_id: str) -> dict[str, Any]:
        return self._propuesta_controller.restaurar_version(proyecto_id, version_id, usuario)

    def aceptar_version(
        self, usuario: dict[str, Any], proyecto_id: str, version_id: str, confirmado: bool = False
    ) -> dict[str, Any]:
        return self._propuesta_controller.aceptar_propuesta(proyecto_id, version_id, usuario, confirmado)

    def comparar_versiones(
        self, usuario: dict[str, Any], proyecto_id: str, version_id_1: str, version_id_2: str
    ) -> dict[str, Any]:
        return self._propuesta_controller.comparar_versiones(proyecto_id, version_id_1, version_id_2, usuario)

    def obtener_ficha_auditoria(self, usuario, proyecto_id):
        return self._revision_controller.obtener_ficha_auditoria(proyecto_id, usuario)

    def registrar_revision(self, usuario, proyecto_id, payload):
        return self._revision_controller.registrar_revision(
            proyecto_id, usuario, payload.get("decision"), payload.get("comentarios_tecnicos", ""), payload.get("version_id"))

    def listar_notificaciones(self, usuario):
        return self._revision_controller.listar_notificaciones(usuario["usuario_id"])

    def marcar_notificacion_leida(self, usuario, notificacion_id):
        return self._revision_controller.marcar_notificacion_leida(notificacion_id, usuario["usuario_id"])
