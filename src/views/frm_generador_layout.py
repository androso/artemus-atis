"""Vista del generador 2D, versionado, exportación y revisión (capa_presentacion, «view»)."""

from __future__ import annotations

from typing import Any

from src.controllers.exportacion_controller import ExportacionController
from src.controllers.propuesta_controller import PropuestaController
from src.controllers.revision_controller import RevisionController


class FrmGeneradorLayout:
    """Envía proyecto_id a PropuestaController y presenta canvas 2D, versiones, exportación y auditoría."""

    def __init__(
        self,
        propuesta_controller: PropuestaController,
        exportacion_controller: ExportacionController,
        revision_controller: RevisionController,
    ) -> None:
        self._propuesta_controller = propuesta_controller
        self._exportacion_controller = exportacion_controller
        self._revision_controller = revision_controller

    def generar_layout(self, proyecto_id: str) -> dict[str, Any]:
        """Punto de entrada exacto de Práctica 06: envía únicamente proyecto_id."""
        return self._propuesta_controller.generar_propuesta(proyecto_id)

    def regenerar_layout(self, proyecto_id: str) -> dict[str, Any]:
        return self._propuesta_controller.regenerar_propuesta(proyecto_id)

    def editar_layout(
        self, proyecto_id: str, version_id: str, espacios_editados: list[dict[str, Any]]
    ) -> dict[str, Any]:
        return self._propuesta_controller.editar_layout(proyecto_id, version_id, espacios_editados)

    def restaurar_version(self, proyecto_id: str, version_id: str) -> dict[str, Any]:
        return self._propuesta_controller.restaurar_version(proyecto_id, version_id)

    def aceptar_version(
        self, proyecto_id: str, version_id: str, confirmado: bool
    ) -> dict[str, Any]:
        return self._propuesta_controller.aceptar_propuesta(
            proyecto_id, version_id, confirmado=confirmado
        )

    def listar_versiones(self, proyecto_id: str) -> dict[str, Any]:
        return self._propuesta_controller.listar_versiones(proyecto_id)

    def comparar_versiones(
        self, proyecto_id: str, version_a_id: str, version_b_id: str
    ) -> dict[str, Any]:
        return self._propuesta_controller.comparar_versiones(
            proyecto_id, version_a_id, version_b_id
        )

    def exportar_archivo(
        self, proyecto_id: str, formato: str, version_id: str | None = None
    ) -> dict[str, Any]:
        return self._exportacion_controller.exportar(proyecto_id, formato, version_id=version_id)

    def listar_exportaciones(self, proyecto_id: str) -> dict[str, Any]:
        return self._exportacion_controller.listar_exportaciones(proyecto_id)

    def obtener_ficha_auditoria(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        return self._revision_controller.obtener_ficha_auditoria(proyecto_id, usuario)

    def registrar_revision(
        self, proyecto_id: str, arquitecto: dict[str, Any], datos: dict[str, Any]
    ) -> dict[str, Any]:
        return self._revision_controller.registrar_revision(
            proyecto_id=proyecto_id,
            arquitecto=arquitecto,
            decision=datos.get("decision"),
            comentarios_tecnicos=datos.get("comentarios_tecnicos", ""),
            version_id=datos.get("version_id"),
        )

    def listar_notificaciones(self, usuario_id: str) -> dict[str, Any]:
        return self._revision_controller.listar_notificaciones(usuario_id)

    def marcar_notificacion_leida(self, notificacion_id: str, usuario_id: str) -> dict[str, Any]:
        return self._revision_controller.marcar_notificacion_leida(notificacion_id, usuario_id)
