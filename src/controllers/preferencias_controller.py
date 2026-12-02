"""Business rules and project access for housing preferences (US-04)."""

from __future__ import annotations

import re
import uuid
from typing import Any

from src.models.conexion import ConexionBD
from src.models.espacio_dao import EspacioDAO
from src.models.preferencias_dao import PreferenciasDAO

from .exceptions import ErrorValidacion
from .proyecto_controller import ProyectoController


ESTILOS_ARQUITECTONICOS = [
    "Moderno",
    "Contemporáneo",
    "Minimalista",
    "Tradicional",
    "Tropical",
    "Industrial",
]
_ESTILO_CANONICO = {estilo.casefold(): estilo for estilo in ESTILOS_ARQUITECTONICOS}


def _a_entero(valor: Any) -> int | None:
    if isinstance(valor, bool):
        return None
    if isinstance(valor, int):
        return valor
    if isinstance(valor, float):
        return int(valor) if valor.is_integer() else None
    if isinstance(valor, str) and re.fullmatch(r"[+-]?\d+", valor.strip()):
        try:
            return int(valor.strip())
        except ValueError:
            return None
    return None


class PreferenciasController:
    """Validates preferences and atomically saves them with room assignments."""

    def __init__(
        self,
        conexion_bd: ConexionBD,
        proyecto_controller: ProyectoController | None = None,
    ) -> None:
        self._bd = conexion_bd
        self._preferencias = PreferenciasDAO(conexion_bd)
        self._espacios = EspacioDAO(conexion_bd)
        self._proyectos = proyecto_controller or ProyectoController(conexion_bd)

    @staticmethod
    def obtener_estilos() -> list[str]:
        return list(ESTILOS_ARQUITECTONICOS)

    def _respuesta(self, proyecto_id: str) -> dict[str, Any]:
        espacios = self._espacios.listar_por_proyecto(proyecto_id)
        guardadas = self._preferencias.obtener_por_proyecto(proyecto_id)
        preferencias = None
        if guardadas is not None:
            preferencias = {
                "estilo": guardadas["estilo"],
                "numero_plantas": guardadas["numero_plantas"],
                "estacionamientos": guardadas["estacionamientos"],
                "ampliacion": guardadas["ampliacion"],
                "distribucion_niveles": {
                    espacio["espacio_id"]: espacio["planta_preferida"]
                    for espacio in espacios
                },
            }
        return {
            "ok": True,
            "preferencias": preferencias,
            "estilos": self.obtener_estilos(),
            "espacios": espacios,
        }

    def obtener_preferencias(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        with self._bd.bloqueo:
            self._proyectos.verificar_acceso(proyecto_id, usuario)
            return self._respuesta(proyecto_id)

    def _validar(
        self,
        estilo: Any,
        numero_plantas: Any,
        estacionamientos: Any,
        ampliacion: Any,
        distribucion_niveles: Any,
        espacios_actuales: list[dict[str, Any]],
    ) -> tuple[str, int, int, bool, dict[str, int]]:
        errores: dict[str, str] = {}

        estilo_recibido = estilo.strip() if isinstance(estilo, str) else ""
        estilo_validado = _ESTILO_CANONICO.get(estilo_recibido.casefold())
        if estilo_validado is None:
            errores["estilo"] = "Seleccione un estilo arquitectónico válido."

        plantas_validado = _a_entero(numero_plantas)
        if plantas_validado is None or not 1 <= plantas_validado <= 3:
            errores["numero_plantas"] = "El número de plantas debe ser un entero entre 1 y 3."

        estacionamientos_validado = _a_entero(estacionamientos)
        if estacionamientos_validado is None or not 0 <= estacionamientos_validado <= 10:
            errores["estacionamientos"] = "Los estacionamientos deben ser un entero entre 0 y 10."

        if not isinstance(ampliacion, bool):
            errores["ampliacion"] = "Indique si desea prever una futura ampliación."
            ampliacion_validada = False
        else:
            ampliacion_validada = ampliacion

        if distribucion_niveles is None:
            distribucion_recibida: dict[Any, Any] = {}
        elif isinstance(distribucion_niveles, dict):
            distribucion_recibida = distribucion_niveles
        else:
            distribucion_recibida = {}
            errores["distribucion_niveles"] = "La distribución por niveles debe ser un objeto."

        espacios_por_id = {espacio["espacio_id"]: espacio for espacio in espacios_actuales}
        distribucion_validada: dict[str, int] = {}
        ids_recibidos: set[str] = set()
        maximo_nivel = plantas_validado if plantas_validado is not None and 1 <= plantas_validado <= 3 else 3
        for espacio_id, nivel_recibido in distribucion_recibida.items():
            if not isinstance(espacio_id, str) or espacio_id not in espacios_por_id:
                errores["distribucion_niveles"] = "La distribución solo puede incluir espacios de este proyecto."
                continue
            ids_recibidos.add(espacio_id)
            nivel = _a_entero(nivel_recibido)
            if nivel is None or not 1 <= nivel <= maximo_nivel:
                errores["distribucion_niveles"] = (
                    f"Cada nivel debe ser un entero entre 1 y {maximo_nivel}."
                )
                continue
            distribucion_validada[espacio_id] = nivel

        if plantas_validado is not None and 1 <= plantas_validado <= 3:
            espacios_afectados = [
                espacio["espacio_id"]
                for espacio in espacios_actuales
                if espacio["planta_preferida"] > plantas_validado
            ]
            sin_reasignar = [espacio_id for espacio_id in espacios_afectados if espacio_id not in ids_recibidos]
            if sin_reasignar:
                errores["distribucion_niveles"] = (
                    "Reasigne explícitamente todos los espacios ubicados en plantas que se eliminarán."
                )

        if errores:
            raise ErrorValidacion("Revise las preferencias de vivienda.", campos=errores)

        return (
            estilo_validado,  # type: ignore[return-value]
            plantas_validado,  # type: ignore[return-value]
            estacionamientos_validado,  # type: ignore[return-value]
            ampliacion_validada,
            distribucion_validada,
        )

    def guardar_preferencias(
        self,
        proyecto_id: str,
        usuario: dict[str, Any],
        estilo: Any,
        numero_plantas: Any,
        estacionamientos: Any,
        ampliacion: Any,
        distribucion_niveles: Any,
    ) -> dict[str, Any]:
        with self._bd.transaccion():
            self._proyectos.verificar_acceso(proyecto_id, usuario, solo_propietario=True)
            espacios_actuales = self._espacios.listar_por_proyecto(proyecto_id)
            estilo_v, plantas_v, estacionamientos_v, ampliacion_v, distribucion_v = self._validar(
                estilo,
                numero_plantas,
                estacionamientos,
                ampliacion,
                distribucion_niveles,
                espacios_actuales,
            )
            self._espacios.actualizar_plantas_preferidas(proyecto_id, distribucion_v)
            self._preferencias.guardar(
                preferencia_id=str(uuid.uuid4()),
                proyecto_id=proyecto_id,
                estilo=estilo_v,
                numero_plantas=plantas_v,
                estacionamientos=estacionamientos_v,
                ampliacion=ampliacion_v,
            )
            return self._respuesta(proyecto_id)
