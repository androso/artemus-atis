"""Controlador de preferencias de vivienda (US-04)."""

from __future__ import annotations

import uuid
from typing import Any, Optional

from src.models.conexion import ConexionBD
from src.models.espacio_dao import EspacioDAO
from src.models.preferencias_dao import PreferenciasDAO
from src.models.proyecto_dao import ProyectoDAO

from .exceptions import ErrorNoEncontrado, ErrorValidacion

ESTILOS_ARQUITECTONICOS = [
    "Moderno",
    "Contemporáneo",
    "Minimalista",
    "Tradicional",
    "Tropical",
    "Industrial",
]


class PreferenciasController:
    """Valida y registra estilo arquitectónico, plantas, estacionamientos, ampliación y niveles."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd
        self._preferencias_dao = PreferenciasDAO(conexion_bd)
        self._espacio_dao = EspacioDAO(conexion_bd)
        self._proyecto_dao = ProyectoDAO(conexion_bd)

    @staticmethod
    def obtener_estilos() -> list[str]:
        return list(ESTILOS_ARQUITECTONICOS)

    def guardar_preferencias(
        self,
        proyecto_id: str,
        estilo: Any,
        numero_plantas: Any,
        estacionamientos: Any,
        ampliacion: Any = False,
        distribucion_niveles: Optional[dict[str, Any]] = None,
    ) -> dict[str, Any]:
        if not self._proyecto_dao.obtener_por_id(proyecto_id):
            raise ErrorNoEncontrado("Proyecto no encontrado.")

        errores: dict[str, str] = {}
        estilo_limpio = str(estilo or "").strip()
        if not estilo_limpio:
            errores["estilo"] = "Debe seleccionar un estilo arquitectónico."

        try:
            plantas_val = int(numero_plantas)
            if plantas_val < 1 or plantas_val > 3:
                errores["numero_plantas"] = "El número de plantas debe estar entre 1 y 3."
        except (TypeError, ValueError):
            plantas_val = 0
            errores["numero_plantas"] = "Debe indicar un número de plantas válido (1 a 3)."

        try:
            estac_val = int(estacionamientos)
            if estac_val < 0 or estac_val > 10:
                errores["estacionamientos"] = "Las plazas de estacionamiento deben ser 0 o más (máximo 10)."
        except (TypeError, ValueError):
            estac_val = -1
            errores["estacionamientos"] = "Debe indicar la cantidad de plazas de estacionamiento (mínimo 0)."

        ampliacion_val = bool(ampliacion)
        distrib_limpia: dict[str, int] = {}

        if distribucion_niveles and isinstance(distribucion_niveles, dict) and plantas_val >= 2:
            for espacio_id, nivel in distribucion_niveles.items():
                try:
                    n = int(nivel)
                except (TypeError, ValueError):
                    errores["distribucion_niveles"] = "Cada planta asignada debe ser un número entero."
                    break
                if n < 1 or n > plantas_val:
                    errores["distribucion_niveles"] = (
                        f"La planta asignada ({n}) debe estar entre 1 y {plantas_val}."
                    )
                    break
                distrib_limpia[str(espacio_id)] = n

        if errores:
            raise ErrorValidacion(
                "Corrija las preferencias de vivienda antes de guardar.",
                errores_campos=errores,
            )

        pref_id = str(uuid.uuid4())
        with self._bd.transaccion():
            preferencias = self._preferencias_dao.guardar(
                pref_id=pref_id,
                proyecto_id=proyecto_id,
                estilo=estilo_limpio,
                numero_plantas=plantas_val,
                estacionamientos=estac_val,
                ampliacion=ampliacion_val,
                distribucion_niveles=distrib_limpia,
            )
            espacios_proyecto = self._espacio_dao.listar_por_proyecto(proyecto_id)
            if plantas_val == 1:
                for esp in espacios_proyecto:
                    self._espacio_dao.actualizar_planta(esp["id"], 1)
            elif distrib_limpia:
                ids_validos = {e["id"] for e in espacios_proyecto}
                for esp_id, nivel in distrib_limpia.items():
                    if esp_id in ids_validos:
                        self._espacio_dao.actualizar_planta(esp_id, nivel)

        return {
            "ok": True,
            "mensaje": "Preferencias de vivienda guardadas correctamente.",
            "preferencias": preferencias,
        }

    def obtener_preferencias(self, proyecto_id: str) -> dict[str, Any]:
        pref = self._preferencias_dao.obtener_por_proyecto(proyecto_id)
        return {
            "ok": True,
            "preferencias": pref,
            "estilos": self.obtener_estilos(),
        }
