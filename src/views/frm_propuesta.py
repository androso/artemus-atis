"""Request orchestration for conceptual 2D proposals (US-05)."""

from __future__ import annotations

from typing import Any

from src.controllers.propuesta_controller import PropuestaController


class FrmPropuesta:
    """Maps HTTP requests and the signed-in user to proposal operations."""

    def __init__(self, propuesta_controller: PropuestaController) -> None:
        self._propuesta_controller = propuesta_controller

    def consultar_propuestas(self, usuario: dict[str, Any], proyecto_id: str) -> dict[str, Any]:
        return self._propuesta_controller.consultar_propuestas(proyecto_id, usuario)

    def generar_propuesta(self, usuario: dict[str, Any], proyecto_id: str) -> dict[str, Any]:
        return self._propuesta_controller.generar_propuesta(proyecto_id, usuario)

    def obtener_version(self, usuario: dict[str, Any], proyecto_id: str, version_id: str) -> dict[str, Any]:
        return self._propuesta_controller.obtener_version(proyecto_id, version_id, usuario)
