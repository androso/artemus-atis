"""Controlador de propuestas conceptuales 2D, versionado y aceptación (US-05, US-06, US-07)."""

from __future__ import annotations

import copy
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
from .exceptions import ErrorNegocio, ErrorNoEncontrado, ErrorValidacion
from .layout_engine import (
    calcular_balance_areas,
    comparar_versiones_geometria,
    generar_geometria_2d,
    recalcular_aberturas,
    validar_geometria,
)
from .terreno_controller import TerrenoController


class PropuestaController:
    """Genera geometría 2D, valida límites/solapes, gestiona versiones y formaliza aceptación."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd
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
        pendientes: list[str] = []
        if not terreno:
            pendientes.append("Registrar los datos del terreno (frente, fondo, área y orientación).")
        else:
            if terreno["frente"] <= 0 or terreno["fondo"] <= 0 or terreno["area_total"] <= 0:
                pendientes.append("Corregir las dimensiones del terreno (deben ser mayores que cero).")
            if not terreno.get("orientacion"):
                pendientes.append("Seleccionar la orientación cardinal del terreno.")

        if not preferencias:
            pendientes.append("Registrar las preferencias de vivienda (estilo, plantas y estacionamientos).")

        if not espacios:
            pendientes.append("Definir los espacios y habitaciones requeridas.")
        else:
            tiene_social = any(e["zona"] == "social" for e in espacios)
            tiene_dormitorio = any(
                "dormitorio" in e["tipo"].lower() or "habitaci" in e["tipo"].lower()
                for e in espacios
            )
            tiene_bano = any(
                "baño" in e["tipo"].lower() or "bano" in e["tipo"].lower()
                for e in espacios
            )
            if not tiene_social:
                pendientes.append("Agregar al menos un espacio de zona social (ej. Sala o Sala-Comedor).")
            if not tiene_dormitorio:
                pendientes.append("Agregar al menos un dormitorio.")
            if not tiene_bano:
                pendientes.append("Agregar al menos un baño.")

        return pendientes

    def generar_propuesta(self, proyecto_id: str, variante: int | None = None) -> dict[str, Any]:
        """Ejecuta el recorrido transaccional de US-05 (Práctica 06).

        Carga terreno, espacios y preferencias; valida reglas de negocio; genera y
        verifica geometría sin solapes; y persiste propuesta + versión + estado del
        proyecto en una sola transacción (commit o rollback).
        """
        self._bd.iniciar_transaccion()
        try:
            proyecto = self._proyecto_dao.obtener_por_id(proyecto_id)
            if not proyecto:
                raise ErrorNoEncontrado("Proyecto no encontrado.")

            terreno = self._terreno_dao.obtener_por_proyecto(proyecto_id)
            espacios = self._espacio_dao.listar_por_proyecto(proyecto_id)
            preferencias = self._preferencias_dao.obtener_por_proyecto(proyecto_id)

            pendientes = self._verificar_requisitos_minimos(terreno, espacios, preferencias)
            if pendientes:
                self._bd.rollback()
                raise ErrorValidacion(
                    "Faltan requisitos obligatorios antes de generar la propuesta 2D.",
                    detalles={"pendientes": pendientes},
                )

            assert terreno is not None and preferencias is not None

            # Validar áreas mínimas habitables de cada espacio
            for esp in espacios:
                minimo = EspacioController.obtener_area_minima(esp["tipo"])
                if float(esp["area_deseada"]) < minimo or int(esp["cantidad"]) <= 0:
                    self._bd.rollback()
                    raise ErrorValidacion(
                        f"El espacio '{esp['tipo']}' no cumple el área mínima habitable ({minimo:.1f} m²)."
                    )

            # Validar área construible total dentro de los retiros
            area_construible_planta = TerrenoController.calcular_area_construible(
                float(terreno["frente"]), float(terreno["fondo"]), float(terreno["retiro"])
            )
            numero_plantas = int(preferencias["numero_plantas"])
            area_construible_total = round(area_construible_planta * numero_plantas, 2)
            area_solicitada = round(
                sum(int(e["cantidad"]) * float(e["area_deseada"]) for e in espacios), 2
            )

            if area_solicitada > area_construible_total:
                self._bd.rollback()
                raise ErrorNegocio(
                    "Las áreas solicitadas superan el área construible. "
                    "Ajuste los espacios o revise los retiros antes de generar.",
                    detalles={
                        "area_solicitada": area_solicitada,
                        "area_construible_total": area_construible_total,
                        "exceso_m2": round(area_solicitada - area_construible_total, 2),
                    },
                )

            propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
            siguiente_num = (
                self._version_dao.obtener_siguiente_numero(propuesta["id"]) if propuesta else 1
            )
            variante_efectiva = (siguiente_num - 1) if variante is None else int(variante)

            geometria = generar_geometria_2d(
                terreno=terreno,
                espacios_requeridos=espacios,
                preferencias=preferencias,
                variante=variante_efectiva,
            )

            conflictos = validar_geometria(
                geometria["espacios"],
                float(terreno["frente"]),
                float(terreno["fondo"]),
                float(terreno["retiro"]),
            )
            if conflictos:
                self._bd.rollback()
                raise ErrorNegocio(
                    "No se pudo ubicar la distribución sin conflictos dentro de los límites del terreno.",
                    detalles={"conflictos": conflictos},
                )

            ahora = datetime.now(timezone.utc).isoformat()
            if not propuesta:
                propuesta = self._propuesta_dao.crear(
                    propuesta_id=str(uuid.uuid4()),
                    proyecto_id=proyecto_id,
                    estado="BORRADOR",
                    fecha_creacion=ahora,
                )
            else:
                self._propuesta_dao.actualizar_estado(propuesta["id"], "BORRADOR")

            balance = geometria["balance_areas"]
            version = self._version_dao.crear(
                version_id=str(uuid.uuid4()),
                propuesta_id=propuesta["id"],
                numero=siguiente_num,
                estado="BORRADOR",
                area_solicitada=balance["total_solicitada"],
                area_obtenida=balance["total_obtenida"],
                geometria=geometria,
                fecha_generacion=ahora,
            )

            self._proyecto_dao.actualizar_estado(proyecto_id, "CON_PROPUESTA")
            versiones = self._version_dao.listar_por_propuesta(propuesta["id"])
            self._bd.commit()
        except Exception:
            if self._bd.en_transaccion:
                self._bd.rollback()
            raise

        return {
            "ok": True,
            "mensaje": f"Propuesta generada. Se creó la versión {version['numero']}.",
            "propuesta": propuesta,
            "version": version,
            "versiones": versiones,
        }

    def regenerar_propuesta(self, proyecto_id: str) -> dict[str, Any]:
        """Genera una propuesta alternativa como nueva versión secuencial inmutable (US-06)."""
        propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
        variante = 1
        if propuesta:
            versiones = self._version_dao.listar_por_propuesta(propuesta["id"])
            if versiones:
                variante = len(versiones)
        resultado = self.generar_propuesta(proyecto_id, variante=variante)
        resultado["mensaje"] = (
            f"Se regeneró una nueva alternativa. Se creó la versión {resultado['version']['numero']}."
        )
        return resultado

    def editar_layout(
        self,
        proyecto_id: str,
        version_id: str,
        espacios_editados: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """Guarda ajustes manuales del canvas validando colisiones y creando nueva versión (US-06)."""
        propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
        if not propuesta:
            raise ErrorNoEncontrado("El proyecto aún no tiene una propuesta generada.")

        version_base = self._version_dao.obtener_por_id(version_id)
        if not version_base or version_base["propuesta_id"] != propuesta["id"]:
            raise ErrorNoEncontrado("Versión de layout no encontrada.")

        if version_base["estado"] == "ACEPTADA":
            raise ErrorNegocio(
                "Esta versión fue aceptada y se encuentra bloqueada en modo de solo lectura. "
                "Regenere o restaure una copia editable si requiere cambios."
            )

        terreno = self._terreno_dao.obtener_por_proyecto(proyecto_id)
        if not terreno:
            raise ErrorNoEncontrado("No se encontró el terreno asociado al proyecto.")

        if not isinstance(espacios_editados, list) or not espacios_editados:
            raise ErrorValidacion("Debe enviar la lista de espacios actualizados.")

        # Validar límites y colisiones
        espacios_normalizados: list[dict[str, Any]] = []
        for esp in espacios_editados:
            item = dict(esp)
            item["x"] = round(float(item["x"]), 2)
            item["y"] = round(float(item["y"]), 2)
            item["ancho"] = round(float(item["ancho"]), 2)
            item["alto"] = round(float(item["alto"]), 2)
            item["planta"] = int(item.get("planta", 1))
            item["area_obtenida"] = round(item["ancho"] * item["alto"], 2)
            espacios_normalizados.append(item)

        conflictos = validar_geometria(
            espacios_normalizados,
            float(terreno["frente"]),
            float(terreno["fondo"]),
            float(terreno["retiro"]),
        )
        if conflictos:
            raise ErrorNegocio(
                "Se detectaron colisiones o recintos fuera de los límites construibles. "
                "Corrija las áreas marcadas en rojo antes de guardar.",
                detalles={"conflictos": conflictos},
            )

        nueva_geometria = copy.deepcopy(version_base["geometria"])
        nueva_geometria["espacios"] = espacios_normalizados
        puertas, ventanas = recalcular_aberturas(espacios_normalizados)
        nueva_geometria["puertas"] = puertas
        nueva_geometria["ventanas"] = ventanas
        nueva_geometria["balance_areas"] = calcular_balance_areas(espacios_normalizados)
        nueva_geometria["editado_manualmente"] = True
        nueva_geometria["version_origen"] = version_base["numero"]

        ahora = datetime.now(timezone.utc).isoformat()
        with self._bd.transaccion():
            siguiente_num = self._version_dao.obtener_siguiente_numero(propuesta["id"])
            nueva_version = self._version_dao.crear(
                version_id=str(uuid.uuid4()),
                propuesta_id=propuesta["id"],
                numero=siguiente_num,
                estado="BORRADOR",
                area_solicitada=nueva_geometria["balance_areas"]["total_solicitada"],
                area_obtenida=nueva_geometria["balance_areas"]["total_obtenida"],
                geometria=nueva_geometria,
                fecha_generacion=ahora,
            )

        versiones = self._version_dao.listar_por_propuesta(propuesta["id"])
        return {
            "ok": True,
            "mensaje": f"Edición guardada correctamente como versión {nueva_version['numero']}.",
            "version": nueva_version,
            "versiones": versiones,
        }

    def restaurar_version(self, proyecto_id: str, version_id: str) -> dict[str, Any]:
        """Restaura una versión anterior copiándola como nueva versión activa inmutable (US-06)."""
        propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
        if not propuesta:
            raise ErrorNoEncontrado("El proyecto aún no tiene una propuesta generada.")

        origen = self._version_dao.obtener_por_id(version_id)
        if not origen or origen["propuesta_id"] != propuesta["id"]:
            raise ErrorNoEncontrado("Versión a restaurar no encontrada.")

        geometria_copia = copy.deepcopy(origen["geometria"])
        geometria_copia["restaurada_desde"] = origen["numero"]

        ahora = datetime.now(timezone.utc).isoformat()
        with self._bd.transaccion():
            siguiente_num = self._version_dao.obtener_siguiente_numero(propuesta["id"])
            nueva_version = self._version_dao.crear(
                version_id=str(uuid.uuid4()),
                propuesta_id=propuesta["id"],
                numero=siguiente_num,
                estado="BORRADOR",
                area_solicitada=origen["area_solicitada"],
                area_obtenida=origen["area_obtenida"],
                geometria=geometria_copia,
                fecha_generacion=ahora,
            )
            if propuesta["estado"] == "REQUIERE_AJUSTES":
                self._propuesta_dao.actualizar_estado(propuesta["id"], "BORRADOR")
                self._proyecto_dao.actualizar_estado(proyecto_id, "CON_PROPUESTA")

        versiones = self._version_dao.listar_por_propuesta(propuesta["id"])
        return {
            "ok": True,
            "mensaje": (
                f"Versión {origen['numero']} restaurada como nueva versión activa "
                f"(versión {nueva_version['numero']})."
            ),
            "version": nueva_version,
            "versiones": versiones,
        }

    def aceptar_propuesta(
        self,
        proyecto_id: str,
        version_id: str,
        confirmado: bool = False,
    ) -> dict[str, Any]:
        """Marca formalmente una versión válida como aceptada y bloqueada (US-07)."""
        if not confirmado:
            raise ErrorValidacion(
                "Debe confirmar explícitamente la aceptación de la propuesta. "
                "Una vez aceptada, la versión quedará en modo de solo lectura."
            )

        propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
        if not propuesta:
            raise ErrorNoEncontrado("El proyecto no tiene una propuesta para aceptar.")

        version = self._version_dao.obtener_por_id(version_id)
        if not version or version["propuesta_id"] != propuesta["id"]:
            raise ErrorNoEncontrado("Versión de layout no encontrada.")

        if version["estado"] == "ACEPTADA":
            raise ErrorNegocio("Esta versión ya fue aceptada previamente.")

        if version["estado"] != "BORRADOR":
            raise ErrorNegocio(
                "Solo se puede aceptar una versión activa en estado BORRADOR. "
                "Restaure esta versión primero si desea aceptarla."
            )

        terreno = self._terreno_dao.obtener_por_proyecto(proyecto_id)
        if not terreno:
            raise ErrorNoEncontrado("No se encontró el terreno asociado al proyecto.")

        conflictos = validar_geometria(
            version["geometria"]["espacios"],
            float(terreno["frente"]),
            float(terreno["fondo"]),
            float(terreno["retiro"]),
        )
        if conflictos:
            raise ErrorNegocio(
                "No se puede aceptar una versión con colisiones o conflictos espaciales.",
                detalles={"conflictos": conflictos},
            )

        with self._bd.transaccion():
            self._version_dao.actualizar_estado(version["id"], "ACEPTADA")
            self._version_dao.marcar_otras_obsoletas(propuesta["id"], version["id"])
            self._propuesta_dao.actualizar_estado(propuesta["id"], "ACEPTADA_PENDIENTE_REVISION")
            self._proyecto_dao.actualizar_estado(proyecto_id, "PENDIENTE_REVISION")

        version_actualizada = self._version_dao.obtener_por_id(version["id"])
        propuesta_actualizada = self._propuesta_dao.obtener_por_id(propuesta["id"])
        versiones = self._version_dao.listar_por_propuesta(propuesta["id"])

        return {
            "ok": True,
            "mensaje": (
                f"Versión {version['numero']} aceptada formalmente. "
                "Estado actual: Aceptada — Pendiente de revisión. "
                "Exportación PDF/DXF y envío a arquitecto habilitados."
            ),
            "estado_legible": "Aceptada — Pendiente de revisión",
            "propuesta": propuesta_actualizada,
            "version": version_actualizada,
            "versiones": versiones,
        }

    def comparar_versiones(
        self, proyecto_id: str, version_a_id: str, version_b_id: str
    ) -> dict[str, Any]:
        """Compara dos versiones del historial de un proyecto (US-06)."""
        propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
        if not propuesta:
            raise ErrorNoEncontrado("El proyecto no tiene propuestas generadas.")
        va = self._version_dao.obtener_por_id(version_a_id)
        vb = self._version_dao.obtener_por_id(version_b_id)
        if not va or not vb or va["propuesta_id"] != propuesta["id"] or vb["propuesta_id"] != propuesta["id"]:
            raise ErrorNoEncontrado("Una o ambas versiones no pertenecen a este proyecto.")
        return {
            "ok": True,
            "comparacion": comparar_versiones_geometria(va, vb),
            "version_a": va,
            "version_b": vb,
        }

    def listar_versiones(self, proyecto_id: str) -> dict[str, Any]:
        """Obtiene la propuesta actual y todo el historial inmutable de versiones."""
        propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
        if not propuesta:
            return {"ok": True, "propuesta": None, "versiones": [], "version_activa": None}
        versiones = self._version_dao.listar_por_propuesta(propuesta["id"])
        version_aceptada = next((v for v in versiones if v["estado"] == "ACEPTADA"), None)
        version_activa = version_aceptada or (versiones[-1] if versiones else None)
        return {
            "ok": True,
            "propuesta": propuesta,
            "versiones": versiones,
            "version_activa": version_activa,
        }
