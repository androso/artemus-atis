"""Vista de captura de espacios, preferencias y resumen (capa_presentacion, «view», US-03/04/10)."""

from __future__ import annotations

from typing import Any

from src.controllers.espacio_controller import EspacioController
from src.controllers.preferencias_controller import PreferenciasController
from src.controllers.resumen_controller import ResumenController


class FrmEspacios:
    """Captura tipo, cantidad, área deseada, zona, preferencias y consulta el resumen."""

    def __init__(
        self,
        espacio_controller: EspacioController,
        preferencias_controller: PreferenciasController,
        resumen_controller: ResumenController,
    ) -> None:
        self._espacio_controller = espacio_controller
        self._preferencias_controller = preferencias_controller
        self._resumen_controller = resumen_controller

    def listar_espacios(self, proyecto_id: str) -> dict[str, Any]:
        return self._espacio_controller.listar_espacios(proyecto_id)

    def agregar_espacio(self, proyecto_id: str, datos: dict[str, Any]) -> dict[str, Any]:
        return self._espacio_controller.agregar_espacio(
            proyecto_id=proyecto_id,
            tipo=datos.get("tipo"),
            zona=datos.get("zona"),
            cantidad=datos.get("cantidad", 1),
            area_deseada=datos.get("area_deseada"),
            es_personalizado=bool(datos.get("es_personalizado", False)),
            planta_preferida=datos.get("planta_preferida", 1),
        )

    def editar_espacio(
        self, proyecto_id: str, espacio_id: str, datos: dict[str, Any]
    ) -> dict[str, Any]:
        return self._espacio_controller.editar_espacio(
            proyecto_id=proyecto_id,
            espacio_id=espacio_id,
            tipo=datos.get("tipo"),
            zona=datos.get("zona"),
            cantidad=datos.get("cantidad", 1),
            area_deseada=datos.get("area_deseada"),
            planta_preferida=datos.get("planta_preferida", 1),
        )

    def eliminar_espacio(self, proyecto_id: str, espacio_id: str) -> dict[str, Any]:
        return self._espacio_controller.eliminar_espacio(proyecto_id, espacio_id)

    def obtener_preferencias(self, proyecto_id: str) -> dict[str, Any]:
        return self._preferencias_controller.obtener_preferencias(proyecto_id)

    def guardar_preferencias(self, proyecto_id: str, datos: dict[str, Any]) -> dict[str, Any]:
        return self._preferencias_controller.guardar_preferencias(
            proyecto_id=proyecto_id,
            estilo=datos.get("estilo"),
            numero_plantas=datos.get("numero_plantas"),
            estacionamientos=datos.get("estacionamientos"),
            ampliacion=bool(datos.get("ampliacion", False)),
            distribucion_niveles=datos.get("distribucion_niveles"),
        )

    def consultar_resumen(self, proyecto_id: str) -> dict[str, Any]:
        return self._resumen_controller.obtener_resumen(proyecto_id)
