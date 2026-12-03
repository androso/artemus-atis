"""Business rules for generating (US-05), editing, restoring and comparing (US-06)
conceptual 2D proposals."""

from __future__ import annotations

import copy
import hashlib
import json
import math
import uuid
from datetime import datetime, timezone
from typing import Any

from src.models.conexion import ConexionBD
from src.models.espacio_dao import EspacioDAO
from src.models.preferencias_dao import PreferenciasDAO
from src.models.propuesta_dao import PropuestaDAO
from src.models.proyecto_dao import ProyectoDAO
from src.models.terreno_dao import TerrenoDAO
from src.models.version_layout_dao import VersionLayoutDAO, version_mayor, version_menor

from .espacio_controller import EspacioController
from .exceptions import ErrorNegocio, ErrorNoEncontrado, ErrorValidacion
from .layout_engine import (
    LayoutImposible,
    _sin_acentos,
    aplicar_edicion,
    comparar_versiones_geometria,
    es_bano,
    generar_geometria_2d,
    validar_accesos,
    validar_distribucion,
    validar_geometria,
)
from .proyecto_controller import ESTADO_PENDIENTE_REVISION, ProyectoController
from .terreno_controller import TerrenoController


ESTADO_PROYECTO_CON_PROPUESTA = "CON_PROPUESTA"
# Most rooms one edit may send (a house has a few dozen at most).
MAXIMO_ESPACIOS_EDITADOS = 200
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
    def listar_requisitos_pendientes(
        terreno: dict[str, Any] | None,
        espacios: list[dict[str, Any]],
        preferencias: dict[str, Any] | None,
    ) -> list[tuple[str, str]]:
        """Return the generation prerequisites that are missing with their sections."""
        pendientes: list[tuple[str, str]] = []
        if terreno is None:
            pendientes.append(("terreno", "Registrar el terreno del proyecto (frente, fondo, área y orientación)."))
        if preferencias is None:
            pendientes.append(("preferencias", "Registrar las preferencias de vivienda (estilo, plantas y estacionamientos)."))
        if not any(espacio["zona"] == "social" for espacio in espacios):
            pendientes.append(("espacios", "Agregar al menos un espacio de la zona social (por ejemplo, Sala)."))
        if not any(es_dormitorio(espacio["tipo"]) for espacio in espacios):
            pendientes.append(("espacios", "Agregar al menos un dormitorio."))
        if not any(es_bano(espacio["tipo"]) for espacio in espacios):
            pendientes.append(("espacios", "Agregar al menos un baño."))
        return pendientes

    @staticmethod
    def _verificar_requisitos_minimos(
        terreno: dict[str, Any] | None,
        espacios: list[dict[str, Any]],
        preferencias: dict[str, Any] | None,
    ) -> list[str]:
        """What is still missing before a proposal can be generated (empty when ready)."""
        return [
            mensaje
            for _, mensaje in PropuestaController.listar_requisitos_pendientes(
                terreno, espacios, preferencias
            )
        ]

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
            propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
            tiene_aceptada = bool(propuesta and self._version_dao.obtener_aceptada(propuesta["propuesta_id"]))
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

            anteriores = self._version_dao.listar_por_propuesta(propuesta["propuesta_id"]) if propuesta else []
            # Each generation opens the next major version (v1.0, v2.0, …) with the next
            # layout variant; edits and restores in between only add minor versions.
            mayor = max((version_mayor(v) for v in anteriores), default=0) + 1
            variante_efectiva = mayor - 1 if variante is None else int(variante)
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

            if propuesta is None:
                propuesta = self._propuesta_dao.crear(
                    str(uuid.uuid4()), proyecto_id, "BORRADOR", datetime.now(timezone.utc).isoformat()
                )
            elif not tiene_aceptada:
                self._propuesta_dao.actualizar_estado(propuesta["propuesta_id"], "BORRADOR")
                propuesta["estado"] = "BORRADOR"
            geometria["firma_requisitos"] = self._firma_requisitos(terreno, espacios, preferencias)
            geometria["version_mayor"], geometria["version_menor"] = mayor, 0
            version = self._guardar_version(propuesta, geometria)
            if not tiene_aceptada:
                self._proyecto_dao.actualizar_estado(proyecto_id, ESTADO_PROYECTO_CON_PROPUESTA)
            return self._respuesta(
                propuesta, version, f"Propuesta generada. Se creó la versión {version['codigo_version']}."
            )

    @staticmethod
    def _firma_requisitos(terreno, espacios, preferencias) -> str:
        """Bind an immutable layout to the exact requirements that generated it."""
        datos = {
            "terreno": {k: terreno[k] for k in ("frente", "fondo", "area_total", "orientacion", "retiro")} if terreno else None,
            "espacios": sorted(espacios, key=lambda e: e["espacio_id"]),
            "preferencias": preferencias,
        }
        return hashlib.sha256(json.dumps(datos, sort_keys=True, ensure_ascii=False).encode("utf-8")).hexdigest()

    def aceptar_propuesta(
        self, proyecto_id: str, version_id: str, usuario: dict[str, Any], confirmado: bool = False
    ) -> dict[str, Any]:
        """Freeze the selected draft and move the project to review in one transaction."""
        with self._bd.transaccion():
            self._proyectos.verificar_acceso(proyecto_id, usuario, solo_propietario=True)
            if confirmado is not True:
                raise ErrorValidacion("Confirme explícitamente la aceptación. La versión quedará en solo lectura.")
            propuesta, version = self._version_del_proyecto(proyecto_id, version_id)
            if version["estado"] != "BORRADOR":
                raise ErrorNegocio("Solo se puede aceptar una versión en borrador.")
            propuesta_id = propuesta["propuesta_id"]
            if self._version_dao.obtener_aceptada(propuesta_id):
                raise ErrorNegocio("La propuesta ya tiene una versión aceptada.")

            geometria = version["geometria"]
            firma_actual = self._firma_requisitos(
                self._terreno_dao.obtener_por_proyecto(proyecto_id),
                self._espacio_dao.listar_por_proyecto(proyecto_id),
                self._preferencias_dao.obtener_por_proyecto(proyecto_id),
            )
            if geometria.get("firma_requisitos") != firma_actual:
                raise ErrorNegocio("Los requisitos cambiaron o la versión es anterior a su validación. Regenere la propuesta antes de aceptarla.")
            conflictos = validar_distribucion(geometria, geometria["espacios"])
            conflictos += validar_accesos(geometria["espacios"], geometria["puertas"])
            if conflictos:
                raise ErrorNegocio("La distribución tiene conflictos espaciales.", detalles={"conflictos": conflictos})

            self._version_dao.actualizar_estado(version_id, "ACEPTADA")
            self._version_dao.marcar_borradores_obsoletos(propuesta_id)
            self._propuesta_dao.actualizar_estado(propuesta_id, ESTADO_PENDIENTE_REVISION)
            self._proyecto_dao.actualizar_estado(proyecto_id, ESTADO_PENDIENTE_REVISION)
            version["estado"] = "ACEPTADA"
            propuesta["estado"] = ESTADO_PENDIENTE_REVISION
            return {
                **self._respuesta(propuesta, version, f"Versión {version['codigo_version']} aceptada y pendiente de revisión."),
                "estado_proyecto": ESTADO_PENDIENTE_REVISION,
            }

    # --- US-06 ------------------------------------------------------------------------

    def _guardar_version(self, propuesta: dict[str, Any], geometria: dict[str, Any]) -> dict[str, Any]:
        """Store a new immutable BORRADOR version; the older drafts become OBSOLETA.

        Runs inside the caller's transaction. An ACEPTADA version is never touched.
        """
        self._version_dao.marcar_borradores_obsoletos(propuesta["propuesta_id"])
        balance = geometria["balance_areas"]
        return self._version_dao.crear(
            version_id=str(uuid.uuid4()),
            propuesta_id=propuesta["propuesta_id"],
            numero=self._version_dao.obtener_siguiente_numero(propuesta["propuesta_id"]),
            estado="BORRADOR",
            area_solicitada=balance["total_solicitada"],
            area_obtenida=balance["total_obtenida"],
            geometria=geometria,
            fecha_generacion=datetime.now(timezone.utc).isoformat(),
        )

    def _respuesta(self, propuesta: dict[str, Any], version: dict[str, Any], mensaje: str) -> dict[str, Any]:
        versiones, activa = self._respuesta_versiones(propuesta)
        version["es_activa"] = activa is not None and activa["version_id"] == version["version_id"]
        return {"ok": True, "mensaje": mensaje, "propuesta": propuesta, "version": version, "versiones": versiones}

    def _version_del_proyecto(self, proyecto_id: str, version_id: str) -> tuple[dict[str, Any], dict[str, Any]]:
        """The project's proposal and one of its versions, or ErrorNoEncontrado (404)."""
        propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
        version = self._version_dao.obtener_por_id(version_id) if propuesta else None
        if propuesta is None or version is None or version["propuesta_id"] != propuesta["propuesta_id"]:
            raise ErrorNoEncontrado("Versión de layout no encontrada en este proyecto.")
        return propuesta, version

    def _siguiente_menor(self, propuesta: dict[str, Any], mayor: int) -> int:
        versiones = self._version_dao.listar_por_propuesta(propuesta["propuesta_id"])
        return max((version_menor(v) for v in versiones if version_mayor(v) == mayor), default=0) + 1

    def regenerar_propuesta(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        """An alternative layout: the next variant as a new major version (v2.0, v3.0, …).

        The whole history stays; only the older drafts become OBSOLETA.
        """
        with self._bd.bloqueo:
            self._proyectos.verificar_acceso(proyecto_id, usuario, solo_propietario=True)
            if self._propuesta_dao.obtener_por_proyecto(proyecto_id) is None:
                raise ErrorNegocio("El proyecto aún no tiene una propuesta: genere la primera antes de regenerar.")
        resultado = self.generar_propuesta(proyecto_id, usuario)
        resultado["mensaje"] = (
            f"Se generó una alternativa nueva: versión {resultado['version']['codigo_version']}."
        )
        return resultado

    @staticmethod
    def _normalizar_cambios(espacios_editados: Any, geometria: dict[str, Any]) -> list[dict[str, Any]]:
        """Check the shape of an edit and round it to centimeters, or ErrorValidacion (400)."""
        if not isinstance(espacios_editados, list) or not espacios_editados:
            raise ErrorValidacion("Envíe en 'espacios' la lista de recintos con su posición y medidas.")
        if len(espacios_editados) > MAXIMO_ESPACIOS_EDITADOS:
            raise ErrorValidacion(f"Una edición admite como máximo {MAXIMO_ESPACIOS_EDITADOS} espacios.")
        ids = {e["id"] for e in geometria["espacios"]}
        numero_plantas = int(geometria.get("numero_plantas", 1))
        cambios: list[dict[str, Any]] = []
        vistos: set[str] = set()
        for indice, espacio in enumerate(espacios_editados, start=1):
            if not isinstance(espacio, dict) or not isinstance(espacio.get("id"), str):
                raise ErrorValidacion(f"El espacio {indice} de la edición no tiene 'id'.")
            espacio_id = espacio["id"]
            if espacio_id not in ids:
                raise ErrorValidacion(f"El espacio '{espacio_id}' no pertenece a esta versión.")
            if espacio_id in vistos:
                raise ErrorValidacion(f"El espacio '{espacio_id}' aparece más de una vez en la edición.")
            vistos.add(espacio_id)
            medidas: dict[str, float] = {}
            for campo in ("x", "y", "ancho", "alto"):
                valor = espacio.get(campo)
                if isinstance(valor, bool) or not isinstance(valor, (int, float)) or not math.isfinite(valor):
                    raise ErrorValidacion(f"'{campo}' del espacio '{espacio_id}' debe ser un número.")
                medidas[campo] = round(float(valor), 2)
            if medidas["ancho"] <= 0 or medidas["alto"] <= 0:
                raise ErrorValidacion(f"El ancho y el alto del espacio '{espacio_id}' deben ser mayores que 0.")
            planta = espacio.get("planta", 1)
            if isinstance(planta, bool) or not isinstance(planta, int) or not 1 <= planta <= numero_plantas:
                raise ErrorValidacion(
                    f"La planta del espacio '{espacio_id}' debe ser un entero entre 1 y {numero_plantas}."
                )
            cambios.append({"id": espacio_id, **medidas, "planta": planta})
        return cambios

    def editar_layout(
        self,
        proyecto_id: str,
        version_id: str,
        espacios_editados: Any,
        usuario: dict[str, Any],
    ) -> dict[str, Any]:
        """Save manual moves and resizes as a new minor version (v1.1, v1.2, …).

        The base version stays as it was. An ACEPTADA version is frozen. Collisions,
        rooms outside the buildable area and rooms left without access answer 422
        with ``detalles.conflictos``, and nothing is stored.
        """
        with self._bd.transaccion():
            self._proyectos.verificar_acceso(proyecto_id, usuario, solo_propietario=True)
            propuesta, base = self._version_del_proyecto(proyecto_id, version_id)
            if base["estado"] == "ACEPTADA":
                raise ErrorNegocio(
                    f"La versión {base['codigo_version']} fue aceptada y es de solo lectura."
                )
            cambios = self._normalizar_cambios(espacios_editados, base["geometria"])
            geometria, conflictos = aplicar_edicion(base["geometria"], cambios)
            if conflictos:
                raise ErrorNegocio(
                    "La edición no se guardó: corrija los recintos marcados en rojo. "
                    + " ".join(conflicto["mensaje"] for conflicto in conflictos),
                    detalles={"conflictos": conflictos},
                )
            mayor = version_mayor(base)
            geometria.update({
                "editado_manualmente": True,
                "version_origen": base["codigo_version"],
                "version_mayor": mayor,
                "version_menor": self._siguiente_menor(propuesta, mayor),
            })
            geometria.pop("restaurada_desde", None)
            version = self._guardar_version(propuesta, geometria)
            return self._respuesta(
                propuesta, version,
                f"Edición guardada como versión {version['codigo_version']} "
                f"(a partir de {base['codigo_version']}).",
            )

    def restaurar_version(self, proyecto_id: str, version_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        """Copy an earlier version as the new working draft, a minor version of its major.

        Nothing in the history is rewritten or deleted.
        """
        with self._bd.transaccion():
            self._proyectos.verificar_acceso(proyecto_id, usuario, solo_propietario=True)
            propuesta, origen = self._version_del_proyecto(proyecto_id, version_id)
            if origen["estado"] == "BORRADOR":
                raise ErrorNegocio(f"La versión {origen['codigo_version']} ya es la versión de trabajo.")
            geometria = copy.deepcopy(origen["geometria"])
            mayor = version_mayor(origen)
            geometria.update({
                "restaurada_desde": origen["codigo_version"],
                "version_mayor": mayor,
                "version_menor": self._siguiente_menor(propuesta, mayor),
            })
            version = self._guardar_version(propuesta, geometria)
            return self._respuesta(
                propuesta, version,
                f"Versión {origen['codigo_version']} restaurada como versión de trabajo "
                f"{version['codigo_version']}.",
            )

    def comparar_versiones(
        self,
        proyecto_id: str,
        version_id_1: str,
        version_id_2: str,
        usuario: dict[str, Any],
    ) -> dict[str, Any]:
        """Room-by-room differences from version 1 to version 2 of the project."""
        with self._bd.bloqueo:
            self._proyectos.verificar_acceso(proyecto_id, usuario)
            _, v1 = self._version_del_proyecto(proyecto_id, version_id_1)
            _, v2 = self._version_del_proyecto(proyecto_id, version_id_2)
        return {"ok": True, "comparacion": comparar_versiones_geometria(v1, v2)}
