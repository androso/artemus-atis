"""Project and plot request orchestration for the presentation layer (US-02)."""

from __future__ import annotations

from typing import Any

from src.controllers.proyecto_controller import ProyectoController
from src.controllers.terreno_controller import TerrenoController


class FrmTerreno:
    """Maps request payloads to project and plot controller operations."""

    def __init__(
        self,
        terreno_controller: TerrenoController,
        proyecto_controller: ProyectoController,
    ) -> None:
        self._terreno_controller = terreno_controller
        self._proyecto_controller = proyecto_controller

    def listar_proyectos(self, usuario: dict[str, Any]) -> dict[str, Any]:
        return self._proyecto_controller.listar_proyectos(usuario)

    def crear_proyecto(self, usuario: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
        return self._proyecto_controller.crear_proyecto(
            usuario,
            nombre=payload.get("nombre"),
            descripcion=payload.get("descripcion", ""),
        )

    def obtener_proyecto(self, usuario: dict[str, Any], proyecto_id: str) -> dict[str, Any]:
        return self._proyecto_controller.obtener_proyecto(proyecto_id, usuario)

    def eliminar_proyecto(self, usuario: dict[str, Any], proyecto_id: str) -> dict[str, Any]:
        return self._proyecto_controller.eliminar_proyecto(proyecto_id, usuario)

    def consultar_terreno(self, usuario: dict[str, Any], proyecto_id: str) -> dict[str, Any]:
        return self._terreno_controller.obtener_terreno(proyecto_id, usuario)

    def guardar_terreno(
        self,
        usuario: dict[str, Any],
        proyecto_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        return self._terreno_controller.registrar_terreno(
            proyecto_id,
            usuario,
            frente=payload.get("frente"),
            fondo=payload.get("fondo"),
            area_total=payload.get("area_total"),
            orientacion=payload.get("orientacion"),
            retiro=payload.get("retiro"),
        )
