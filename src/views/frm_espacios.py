"""Request orchestration for project spaces (US-03)."""

from __future__ import annotations

from typing import Any

from src.controllers.espacio_controller import EspacioController
from src.controllers.preferencias_controller import PreferenciasController
from src.controllers.resumen_controller import ResumenController


class FrmEspacios:
    """Maps HTTP request data and users to space controller operations."""

    def __init__(
        self,
        espacio_controller: EspacioController,
        preferencias_controller: PreferenciasController,
        resumen_controller: ResumenController,
    ) -> None:
        self._espacio_controller = espacio_controller
        self._preferencias_controller = preferencias_controller
        self._resumen_controller = resumen_controller

    def obtener_preferencias(self, usuario: dict[str, Any], proyecto_id: str) -> dict[str, Any]:
        return self._preferencias_controller.obtener_preferencias(proyecto_id, usuario)

    def guardar_preferencias(
        self,
        usuario: dict[str, Any],
        proyecto_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        return self._preferencias_controller.guardar_preferencias(
            proyecto_id=proyecto_id,
            usuario=usuario,
            estilo=payload.get("estilo"),
            numero_plantas=payload.get("numero_plantas"),
            estacionamientos=payload.get("estacionamientos"),
            ampliacion=payload.get("ampliacion"),
            distribucion_niveles=payload.get("distribucion_niveles"),
        )

    def consultar_resumen(self, usuario: dict[str, Any], proyecto_id: str) -> dict[str, Any]:
        return self._resumen_controller.obtener_resumen(proyecto_id, usuario)

    def listar_espacios(self, usuario: dict[str, Any], proyecto_id: str) -> dict[str, Any]:
        return self._espacio_controller.listar_espacios(proyecto_id, usuario)

    def agregar_espacio(
        self,
        usuario: dict[str, Any],
        proyecto_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        return self._espacio_controller.agregar_espacio(
            proyecto_id=proyecto_id,
            usuario=usuario,
            tipo=payload.get("tipo"),
            zona=payload.get("zona"),
            cantidad=payload.get("cantidad", 1),
            area_deseada=payload.get("area_deseada"),
            es_personalizado=payload.get("es_personalizado", False),
            planta_preferida=payload.get("planta_preferida", 1),
        )

    def editar_espacio(
        self,
        usuario: dict[str, Any],
        proyecto_id: str,
        espacio_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        return self._espacio_controller.editar_espacio(
            proyecto_id=proyecto_id,
            espacio_id=espacio_id,
            usuario=usuario,
            tipo=payload.get("tipo"),
            zona=payload.get("zona"),
            cantidad=payload.get("cantidad", 1),
            area_deseada=payload.get("area_deseada"),
            es_personalizado=payload.get("es_personalizado"),
            planta_preferida=payload.get("planta_preferida", 1),
        )

    def eliminar_espacio(
        self,
        usuario: dict[str, Any],
        proyecto_id: str,
        espacio_id: str,
    ) -> dict[str, Any]:
        return self._espacio_controller.eliminar_espacio(proyecto_id, espacio_id, usuario)
