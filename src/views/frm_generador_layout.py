"""Request orchestration for the 2D layout generator (US-05)."""

from __future__ import annotations

from typing import Any

from src.controllers.propuesta_controller import PropuestaController


class FrmGeneradorLayout:
    """Maps HTTP requests and the signed-in user to proposal operations."""

    def __init__(self, propuesta_controller: PropuestaController) -> None:
        self._propuesta_controller = propuesta_controller

    def listar_versiones(self, usuario: dict[str, Any], proyecto_id: str) -> dict[str, Any]:
        return self._propuesta_controller.listar_versiones(proyecto_id, usuario)

    def generar_layout(self, usuario: dict[str, Any], proyecto_id: str) -> dict[str, Any]:
        return self._propuesta_controller.generar_propuesta(proyecto_id, usuario)
