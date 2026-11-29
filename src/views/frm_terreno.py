"""Vista de gestión de proyectos y captura de terreno (capa_presentacion, «view», US-02)."""

from __future__ import annotations

from typing import Any

from src.controllers.proyecto_controller import ProyectoController
from src.controllers.terreno_controller import TerrenoController


class FrmTerreno:
    """Captura frente, fondo, área total, retiro y orientación; presenta avisos de la lógica."""

    def __init__(
        self,
        terreno_controller: TerrenoController,
        proyecto_controller: ProyectoController,
    ) -> None:
        self._terreno_controller = terreno_controller
        self._proyecto_controller = proyecto_controller

    def crear_proyecto(self, usuario: dict[str, Any], datos: dict[str, Any]) -> dict[str, Any]:
        return self._proyecto_controller.crear_proyecto(
            usuario_id=usuario["id"],
            nombre=datos.get("nombre", ""),
            descripcion=datos.get("descripcion", ""),
        )

    def listar_proyectos(self, usuario: dict[str, Any]) -> dict[str, Any]:
        return self._proyecto_controller.listar_proyectos(usuario)

    def obtener_proyecto(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        return self._proyecto_controller.obtener_proyecto(proyecto_id, usuario)

    def eliminar_proyecto(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        return self._proyecto_controller.eliminar_proyecto(proyecto_id, usuario)

    def guardar_terreno(self, proyecto_id: str, datos: dict[str, Any]) -> dict[str, Any]:
        return self._terreno_controller.registrar_terreno(
            proyecto_id=proyecto_id,
            frente=datos.get("frente"),
            fondo=datos.get("fondo"),
            area_total=datos.get("area_total"),
            orientacion=datos.get("orientacion"),
            retiro=datos.get("retiro", 1.0),
        )

    def consultar_terreno(self, proyecto_id: str) -> dict[str, Any]:
        return self._terreno_controller.obtener_terreno(proyecto_id)
