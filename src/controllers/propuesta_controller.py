"""Business rules for generating conceptual 2D proposals (US-05)."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from src.models.conexion import ConexionBD
from src.models.espacio_dao import EspacioDAO
from src.models.preferencias_dao import PreferenciasDAO
from src.models.propuesta_dao import PropuestaDAO
from src.models.proyecto_dao import ProyectoDAO
from src.models.terreno_dao import TerrenoDAO
from src.models.version_layout_dao import VersionLayoutDAO

from .espacio_controller import EspacioController
from .exceptions import ErrorNegocio, ErrorValidacion
from .layout_engine import (
    LayoutImposible,
    _sin_acentos,
    es_bano,
    generar_geometria_2d,
    validar_accesos,
    validar_geometria,
)
from .proyecto_controller import ProyectoController
from .terreno_controller import TerrenoController


ESTADO_PROYECTO_CON_PROPUESTA = "CON_PROPUESTA"
_PALABRAS_DORMITORIO = ("dormitorio", "habitacion", "cuarto", "recamara", "alcoba")


def es_dormitorio(tipo: str) -> bool:
    nombre = _sin_acentos(tipo)
    return any(palabra in nombre for palabra in _PALABRAS_DORMITORIO)


class PropuestaController:
    """Checks prerequisites, runs the layout engine and stores immutable versions.

    Generation runs in one transaction (Práctica 06): when a rule fails, nothing is
    written, neither the proposal nor its version nor the project state.
    """

    def __init__(self, conexion_bd: ConexionBD, proyecto_controller: ProyectoController) -> None:
        self._bd = conexion_bd
        self._proyectos = proyecto_controller
        self._proyecto_dao = ProyectoDAO(conexion_bd)
        self._terreno_dao = TerrenoDAO(conexion_bd)
        self._espacio_dao = EspacioDAO(conexion_bd)
        self._preferencias_dao = PreferenciasDAO(conexion_bd)
        self._propuesta_dao = PropuestaDAO(conexion_bd)
        self._version_dao = VersionLayoutDAO(conexion_bd)

    @staticmethod
    def _verificar_requisitos_minimos(
        terreno: dict[str, Any] | None,
        espacios: list[dict[str, Any]],
        preferencias: dict[str, Any] | None,
    ) -> list[str]:
        """What is still missing before a proposal can be generated (empty when ready)."""
        pendientes: list[str] = []
        if terreno is None:
            pendientes.append("Registrar el terreno del proyecto (frente, fondo, área y orientación).")
        if preferencias is None:
            pendientes.append("Registrar las preferencias de vivienda (estilo, plantas y estacionamientos).")
        if not any(espacio["zona"] == "social" for espacio in espacios):
            pendientes.append("Agregar al menos un espacio de la zona social (por ejemplo, Sala).")
        if not any(es_dormitorio(espacio["tipo"]) for espacio in espacios):
            pendientes.append("Agregar al menos un dormitorio.")
        if not any(es_bano(espacio["tipo"]) for espacio in espacios):
            pendientes.append("Agregar al menos un baño.")
        return pendientes

    def _respuesta_versiones(self, propuesta: dict[str, Any] | None) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
        """Every version (newest first, each with ``es_activa``) and the active one.

        The active version is the accepted one if there is one, else the newest.
        """
        if propuesta is None:
            return [], None
        versiones = self._version_dao.listar_por_propuesta(propuesta["propuesta_id"])
        activa = next((v for v in versiones if v["estado"] == "ACEPTADA"), versiones[0] if versiones else None)
        for version in versiones:
            version["es_activa"] = activa is not None and version["version_id"] == activa["version_id"]
        return versiones, activa

    def listar_versiones(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        """The proposal, its whole version history, the active version and what is pending."""
        with self._bd.bloqueo:
            self._proyectos.verificar_acceso(proyecto_id, usuario)
            pendientes = self._verificar_requisitos_minimos(
                self._terreno_dao.obtener_por_proyecto(proyecto_id),
                self._espacio_dao.listar_por_proyecto(proyecto_id),
                self._preferencias_dao.obtener_por_proyecto(proyecto_id),
            )
            propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
            versiones, activa = self._respuesta_versiones(propuesta)
        return {
            "ok": True,
            "propuesta": propuesta,
            "versiones": versiones,
            "version_activa": activa,
            "pendientes": pendientes,
        }

    def generar_propuesta(
        self,
        proyecto_id: str,
        usuario: dict[str, Any],
        variante: int | None = None,
    ) -> dict[str, Any]:
        """Generate the next version from the stored terreno, espacios and preferencias.

        Each new version uses the next layout variant, so regenerating with the same
        data gives a different distribution. Older drafts become OBSOLETA.
        """
        with self._bd.transaccion():
            self._proyectos.verificar_acceso(proyecto_id, usuario, solo_propietario=True)
            terreno = self._terreno_dao.obtener_por_proyecto(proyecto_id)
            espacios = self._espacio_dao.listar_por_proyecto(proyecto_id)
            preferencias = self._preferencias_dao.obtener_por_proyecto(proyecto_id)

            pendientes = self._verificar_requisitos_minimos(terreno, espacios, preferencias)
            if pendientes or terreno is None or preferencias is None:
                raise ErrorValidacion(
                    "Faltan requisitos obligatorios antes de generar la propuesta 2D.",
                    detalles={"pendientes": pendientes},
                )

            for espacio in espacios:
                minimo = EspacioController.obtener_area_minima(espacio["tipo"])
                if float(espacio["area_deseada"]) < minimo:
                    raise ErrorValidacion(
                        f"El espacio '{espacio['tipo']}' no cumple el área mínima habitable ({minimo:g} m²)."
                    )

            area_construible_planta = TerrenoController.calcular_area_construible(
                terreno["frente"], terreno["fondo"], terreno["area_total"], terreno["retiro"]
            )
            area_construible_total = round(area_construible_planta * preferencias["numero_plantas"], 2)
            area_solicitada = round(sum(e["cantidad"] * e["area_deseada"] for e in espacios), 2)
            if area_solicitada > area_construible_total:
                exceso = round(area_solicitada - area_construible_total, 2)
                raise ErrorNegocio(
                    f"Las áreas solicitadas ({area_solicitada:.2f} m²) superan el área construible "
                    f"({area_construible_total:.2f} m²) por {exceso:.2f} m². Ajuste los espacios, "
                    "el número de plantas o los retiros antes de generar.",
                    detalles={
                        "area_solicitada": area_solicitada,
                        "area_construible_total": area_construible_total,
                        "exceso_m2": exceso,
                    },
                )

            propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
            numero = self._version_dao.obtener_siguiente_numero(propuesta["propuesta_id"]) if propuesta else 1
            variante_efectiva = numero - 1 if variante is None else int(variante)
            try:
                geometria = generar_geometria_2d(terreno, espacios, preferencias, variante_efectiva)
            except LayoutImposible as exc:
                raise ErrorNegocio(str(exc)) from exc

            # Mandatory checks before storing: inside the setbacks, no overlaps, usable
            # room sizes, and every space reachable from the main door.
            conflictos = validar_geometria(
                geometria["espacios"], terreno["frente"], terreno["fondo"], terreno["retiro"]
            ) + validar_accesos(geometria["espacios"], geometria["puertas"])
            if conflictos:
                raise ErrorNegocio(
                    "La distribución generada no es válida: "
                    + " ".join(conflicto["mensaje"] for conflicto in conflictos),
                    detalles={"conflictos": conflictos},
                )

            ahora = datetime.now(timezone.utc).isoformat()
            if propuesta is None:
                propuesta = self._propuesta_dao.crear(str(uuid.uuid4()), proyecto_id, "BORRADOR", ahora)
            else:
                self._propuesta_dao.actualizar_estado(propuesta["propuesta_id"], "BORRADOR")
                propuesta["estado"] = "BORRADOR"
            self._version_dao.marcar_borradores_obsoletos(propuesta["propuesta_id"])
            balance = geometria["balance_areas"]
            version = self._version_dao.crear(
                version_id=str(uuid.uuid4()),
                propuesta_id=propuesta["propuesta_id"],
                numero=numero,
                estado="BORRADOR",
                area_solicitada=balance["total_solicitada"],
                area_obtenida=balance["total_obtenida"],
                geometria=geometria,
                fecha_generacion=ahora,
            )
            self._proyecto_dao.actualizar_estado(proyecto_id, ESTADO_PROYECTO_CON_PROPUESTA)
            versiones, activa = self._respuesta_versiones(propuesta)

        version["es_activa"] = activa is not None and activa["version_id"] == version["version_id"]
        return {
            "ok": True,
            "mensaje": f"Propuesta generada. Se creó la versión {version['codigo_version']}.",
            "propuesta": propuesta,
            "version": version,
            "versiones": versiones,
        }
