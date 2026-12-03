"""Read-only project readiness summary (US-10)."""

from __future__ import annotations

from typing import Any

from src.models.conexion import ConexionBD
from src.models.espacio_dao import EspacioDAO
from src.models.preferencias_dao import PreferenciasDAO
from src.models.terreno_dao import TerrenoDAO

from .espacio_controller import EspacioController
from .propuesta_controller import PropuestaController
from .proyecto_controller import ProyectoController
from .terreno_controller import MARGEN_CONSISTENCIA_DEFECTO, TerrenoController


class ResumenController:
    """Consolidate saved project requirements without changing project state."""

    def __init__(
        self,
        conexion_bd: ConexionBD,
        proyecto_controller: ProyectoController | None = None,
        margen_consistencia: float = MARGEN_CONSISTENCIA_DEFECTO,
    ) -> None:
        if not 0 <= margen_consistencia < 1:
            raise ValueError("margen_consistencia debe estar entre 0 y 1.")
        self._bd = conexion_bd
        self._proyectos = proyecto_controller or ProyectoController(conexion_bd)
        self._terrenos = TerrenoDAO(conexion_bd)
        self._espacios = EspacioDAO(conexion_bd)
        self._preferencias = PreferenciasDAO(conexion_bd)
        self._margen_consistencia = margen_consistencia

    @staticmethod
    def _alerta(nivel: str, seccion: str, mensaje: str) -> dict[str, str]:
        return {"nivel": nivel, "seccion": seccion, "mensaje": mensaje}

    @staticmethod
    def _preferencias_publicas(
        preferencias: dict[str, Any] | None,
        espacios: list[dict[str, Any]],
    ) -> dict[str, Any] | None:
        if preferencias is None:
            return None
        return {
            "estilo": preferencias["estilo"],
            "numero_plantas": preferencias["numero_plantas"],
            "estacionamientos": preferencias["estacionamientos"],
            "ampliacion": preferencias["ampliacion"],
            "distribucion_niveles": {
                espacio["espacio_id"]: espacio["planta_preferida"]
                for espacio in espacios
            },
        }

    def _alertas_terreno(self, terreno: dict[str, Any] | None) -> list[dict[str, str]]:
        if terreno is None:
            return [
                self._alerta(
                    "warning",
                    "terreno",
                    "Falta registrar las dimensiones y orientación del terreno.",
                )
            ]

        area_esperada = terreno["frente"] * terreno["fondo"]
        desviacion = abs(terreno["area_total"] - area_esperada) / area_esperada
        if desviacion <= self._margen_consistencia:
            return []
        return [
            self._alerta(
                "warning",
                "terreno",
                (
                    f"El área total ({terreno['area_total']:.2f} m²) difiere {desviacion:.0%} de "
                    f"frente × fondo ({area_esperada:.2f} m²), más del "
                    f"{self._margen_consistencia:.0%} permitido. El terreno se guardó como irregular; "
                    "si es rectangular, revise las medidas."
                ),
            )
        ]

    def obtener_resumen(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        """Read a consistent snapshot for the owner or an architect."""
        with self._bd.bloqueo:
            proyecto = self._proyectos.verificar_acceso(proyecto_id, usuario)
            terreno_guardado = self._terrenos.obtener_por_proyecto(proyecto_id)
            espacios = self._espacios.listar_por_proyecto(proyecto_id)
            preferencias_guardadas = self._preferencias.obtener_por_proyecto(proyecto_id)
            area_construible_raw = None
            if terreno_guardado is not None:
                area_construible_raw = TerrenoController.calcular_area_construible(
                    terreno_guardado["frente"],
                    terreno_guardado["fondo"],
                    terreno_guardado["area_total"],
                    terreno_guardado["retiro"],
                )
                terreno = {
                    **terreno_guardado,
                    "area_construible_planta": round(area_construible_raw, 2),
                }
            else:
                terreno = None
            preferencias = self._preferencias_publicas(preferencias_guardadas, espacios)

            area_solicitada = round(
                sum(espacio["cantidad"] * espacio["area_deseada"] for espacio in espacios),
                2,
            )
            total_espacios = sum(espacio["cantidad"] for espacio in espacios)

            area_construible_planta: float | None = None
            area_construible_total: float | None = None
            porcentaje_ocupacion: float | None = None
            if terreno_guardado is not None and area_construible_raw is not None:
                area_construible_planta = round(area_construible_raw, 2)
                numero_plantas = (
                    preferencias_guardadas["numero_plantas"] if preferencias_guardadas is not None else 1
                )
                # Match proposal generation, which multiplies the unrounded per-floor area.
                area_construible_total = round(area_construible_raw * numero_plantas, 2)
                if area_construible_total > 0:
                    porcentaje_ocupacion = round(area_solicitada / area_construible_total * 100, 2)

            alertas = self._alertas_terreno(terreno_guardado)
            if preferencias_guardadas is None:
                alertas.append(
                    self._alerta(
                        "warning",
                        "preferencias",
                        "Falta registrar las preferencias de vivienda (estilo, plantas y estacionamientos).",
                    )
                )

            requisitos_pendientes = PropuestaController.listar_requisitos_pendientes(
                terreno_guardado,
                espacios,
                preferencias_guardadas,
            )
            for seccion, mensaje in requisitos_pendientes:
                if seccion in {"terreno", "preferencias"}:
                    # These sections already have a concise alert above.
                    continue
                alertas.append(self._alerta("warning", seccion, mensaje))
            if not espacios:
                alertas.append(
                    self._alerta(
                        "warning",
                        "espacios",
                        "Aún no ha definido los espacios requeridos para la vivienda.",
                    )
                )

            espacios_bajo_minimo = [
                espacio
                for espacio in espacios
                if espacio["area_deseada"] < EspacioController.obtener_area_minima(espacio["tipo"])
            ]
            for espacio in espacios_bajo_minimo:
                minimo = EspacioController.obtener_area_minima(espacio["tipo"])
                alertas.append(
                    self._alerta(
                        "error",
                        "espacios",
                        (
                            f"{espacio['tipo']} requiere un área mínima de {minimo:g} m²; "
                            f"el área solicitada es {espacio['area_deseada']:.2f} m²."
                        ),
                    )
                )

            sobreocupado = (
                area_construible_total is not None and area_solicitada > area_construible_total
            )
            if sobreocupado:
                exceso = round(area_solicitada - area_construible_total, 2)
                alertas.append(
                    self._alerta(
                        "error",
                        "espacios",
                        (
                            f"El área solicitada ({area_solicitada:.2f} m²) supera el área construible "
                            f"({area_construible_total:.2f} m²) por {exceso:.2f} m². Ajuste los espacios, "
                            "el número de plantas o los retiros antes de generar."
                        ),
                    )
                )
            elif espacios and porcentaje_ocupacion is not None:
                if porcentaje_ocupacion > 85.0:
                    alertas.append(
                        self._alerta(
                            "warning",
                            "espacios",
                            (
                                f"La ocupación es del {porcentaje_ocupacion:.1f}%; reserve superficie "
                                "adicional para circulación."
                            ),
                        )
                    )
                elif porcentaje_ocupacion < 25.0:
                    alertas.append(
                        self._alerta(
                            "warning",
                            "espacios",
                            (
                                f"El programa ocupa solo el {porcentaje_ocupacion:.1f}% del área "
                                "construible; revise si faltan espacios."
                            ),
                        )
                    )

            listo_para_generar = (
                not requisitos_pendientes
                and not espacios_bajo_minimo
                and not sobreocupado
            )

            return {
                "ok": True,
                "proyecto": proyecto,
                "terreno": terreno,
                "espacios": espacios,
                "preferencias": preferencias,
                "totales": {
                    "total_espacios": total_espacios,
                    "area_solicitada": area_solicitada,
                    "area_construible_planta": area_construible_planta,
                    "area_construible_total": area_construible_total,
                    "porcentaje_ocupacion": porcentaje_ocupacion,
                },
                "alertas": alertas,
                "listo_para_generar": listo_para_generar,
                "enlaces_edicion": {
                    "terreno": "terreno",
                    "espacios": "espacios",
                    "preferencias": "preferencias",
                },
            }
