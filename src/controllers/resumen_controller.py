"""Controlador del resumen consolidado de requisitos del proyecto (US-10)."""

from __future__ import annotations

import json
from typing import Any

from src.models.conexion import ConexionBD
from src.models.espacio_dao import EspacioDAO
from src.models.preferencias_dao import PreferenciasDAO
from src.models.propuesta_dao import PropuestaDAO
from src.models.proyecto_dao import ProyectoDAO
from src.models.revision_dao import RevisionDAO
from src.models.terreno_dao import TerrenoDAO
from src.models.version_layout_dao import VersionLayoutDAO

from .exceptions import ErrorNoEncontrado
from .terreno_controller import TerrenoController


class ResumenController:
    """Consolida terreno, espacios y preferencias, detecta alertas y enlaza bloques de edición."""

    def __init__(self, conexion_bd: ConexionBD, margen_tolerancia_area: float = 0.10) -> None:
        self._bd = conexion_bd
        self._proyecto_dao = ProyectoDAO(conexion_bd)
        self._terreno_dao = TerrenoDAO(conexion_bd)
        self._espacio_dao = EspacioDAO(conexion_bd)
        self._preferencias_dao = PreferenciasDAO(conexion_bd)
        self._propuesta_dao = PropuestaDAO(conexion_bd)
        self._version_dao = VersionLayoutDAO(conexion_bd)
        self._revision_dao = RevisionDAO(conexion_bd)
        self._margen_tolerancia_area = margen_tolerancia_area

    def obtener_resumen(self, proyecto_id: str) -> dict[str, Any]:
        proyecto = self._proyecto_dao.obtener_por_id(proyecto_id)
        if not proyecto:
            raise ErrorNoEncontrado("Proyecto no encontrado.")

        terreno = self._terreno_dao.obtener_por_proyecto(proyecto_id)
        espacios = self._espacio_dao.listar_por_proyecto(proyecto_id)
        preferencias = self._preferencias_dao.obtener_por_proyecto(proyecto_id)
        propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
        versiones = self._version_dao.listar_por_propuesta(propuesta["id"]) if propuesta else []
        revisiones = self._revision_dao.listar_por_proyecto(proyecto_id)

        alertas: list[dict[str, Any]] = []
        faltantes: list[str] = []

        area_construible_planta = 0.0
        if not terreno:
            faltantes.append("Terreno sin registrar")
            alertas.append(
                {
                    "nivel": "warning",
                    "seccion": "terreno",
                    "mensaje": "Falta registrar las dimensiones y orientación del terreno.",
                }
            )
        else:
            area_calc = round(terreno["frente"] * terreno["fondo"], 2)
            area_construible_planta = TerrenoController.calcular_area_construible(
                terreno["frente"], terreno["fondo"], terreno["retiro"]
            )
            terreno["area_calculada"] = area_calc
            terreno["area_construible"] = area_construible_planta

            if area_calc > 0 and abs(terreno["area_total"] - area_calc) / area_calc > self._margen_tolerancia_area:
                alertas.append(
                    {
                        "nivel": "warning",
                        "seccion": "terreno",
                        "mensaje": (
                            f"El área total declarada ({terreno['area_total']:.2f} m²) difiere del "
                            f"cálculo frente × fondo ({area_calc:.2f} m²)."
                        ),
                    }
                )

        total_espacios_m2 = round(sum(e["cantidad"] * e["area_deseada"] for e in espacios), 2)
        total_unidades = sum(e["cantidad"] for e in espacios)

        if not espacios:
            faltantes.append("Espacios y habitaciones sin definir")
            alertas.append(
                {
                    "nivel": "warning",
                    "seccion": "espacios",
                    "mensaje": "Aún no ha definido los espacios requeridos para la vivienda.",
                }
            )
        else:
            tiene_social = any(e["zona"] == "social" for e in espacios)
            tiene_dorm = any("dormitorio" in e["tipo"].lower() or "habitaci" in e["tipo"].lower() for e in espacios)
            tiene_bano = any("baño" in e["tipo"].lower() or "bano" in e["tipo"].lower() for e in espacios)
            if not tiene_social:
                alertas.append(
                    {
                        "nivel": "warning",
                        "seccion": "espacios",
                        "mensaje": "Se requiere al menos un espacio en zona social (ej. Sala).",
                    }
                )
            if not tiene_dorm:
                alertas.append(
                    {
                        "nivel": "warning",
                        "seccion": "espacios",
                        "mensaje": "Se requiere al menos un dormitorio para generar el layout 2D.",
                    }
                )
            if not tiene_bano:
                alertas.append(
                    {
                        "nivel": "warning",
                        "seccion": "espacios",
                        "mensaje": "Se requiere al menos un baño para generar el layout 2D.",
                    }
                )

        numero_plantas = preferencias["numero_plantas"] if preferencias else 1
        if not preferencias:
            faltantes.append("Preferencias de vivienda sin registrar")
            alertas.append(
                {
                    "nivel": "warning",
                    "seccion": "preferencias",
                    "mensaje": "Falta capturar las preferencias de vivienda (estilo, plantas, estacionamientos).",
                }
            )

        area_construible_total = round(area_construible_planta * numero_plantas, 2) if terreno else 0.0
        porcentaje_ocupacion = (
            round((total_espacios_m2 / area_construible_total) * 100.0, 1)
            if area_construible_total > 0
            else 0.0
        )

        if terreno and total_espacios_m2 > area_construible_total:
            exceso = round(total_espacios_m2 - area_construible_total, 2)
            alertas.append(
                {
                    "nivel": "warning",
                    "seccion": "espacios",
                    "mensaje": (
                        f"Desproporción detectada: el área solicitada ({total_espacios_m2:.2f} m²) "
                        f"supera el área construible ({area_construible_total:.2f} m²) por {exceso:.2f} m²."
                    ),
                }
            )
        elif terreno and espacios and area_construible_total > 0 and porcentaje_ocupacion < 25.0:
            alertas.append(
                {
                    "nivel": "warning",
                    "seccion": "espacios",
                    "mensaje": (
                        f"Subutilización del terreno: el programa ocupa solo el {porcentaje_ocupacion:.1f}% "
                        "del área construible."
                    ),
                }
            )

        resumen = {
            "proyecto": {
                "id": proyecto["id"],
                "nombre": proyecto["nombre"],
                "descripcion": proyecto["descripcion"],
                "estado": proyecto["estado"],
                "fecha_creacion": proyecto["fecha_creacion"],
                "propietario_nombre": proyecto.get("propietario_nombre"),
            },
            "terreno": terreno,
            "espacios": {
                "lista": espacios,
                "total_unidades": total_unidades,
                "area_solicitada_total": total_espacios_m2,
                "area_construible_total": area_construible_total,
                "porcentaje_ocupacion": porcentaje_ocupacion,
            },
            "preferencias": preferencias,
            "propuesta": propuesta,
            "total_versiones": len(versiones),
            "ultima_revision": revisiones[0] if revisiones else None,
            "faltantes": faltantes,
            "alertas": alertas,
            "requisitos_completos": len(faltantes) == 0
            and not any(
                "Desproporción" in a["mensaje"] or "Se requiere al menos" in a["mensaje"]
                for a in alertas
            ),
            "enlaces_edicion": {
                "terreno": {"seccion": "terreno", "etiqueta": "Editar Terreno"},
                "espacios": {"seccion": "espacios", "etiqueta": "Editar Espacios"},
                "preferencias": {"seccion": "preferencias", "etiqueta": "Editar Preferencias"},
                "layout": {"seccion": "layout", "etiqueta": "Ir al Generador 2D"},
            },
        }

        with self._bd.transaccion():
            self._proyecto_dao.guardar_resumen(proyecto_id, json.dumps(resumen, ensure_ascii=False))

        return {"ok": True, "resumen": resumen}
