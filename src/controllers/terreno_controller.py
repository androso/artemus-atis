"""Business rules for registering a project's plot of land (US-02)."""

from __future__ import annotations

import math
import uuid
from datetime import datetime, timezone
from typing import Any

from src.models.conexion import ConexionBD
from src.models.terreno_dao import TerrenoDAO

from .exceptions import ErrorValidacion
from .proyecto_controller import ProyectoController


ORIENTACIONES_VALIDAS = ("NORTE", "SUR", "ESTE", "OESTE")
MARGEN_CONSISTENCIA_DEFECTO = 0.15
RETIRO_DEFECTO = 1.0

_ETIQUETAS = {
    "frente": "el frente",
    "fondo": "el fondo",
    "area_total": "el área total",
    "retiro": "el retiro",
}


def _a_numero(valor: Any) -> float | None:
    """Return ``valor`` as a finite float, or None if it is not a number."""
    if isinstance(valor, bool):
        return None
    if isinstance(valor, (int, float)):
        numero = float(valor)
    elif isinstance(valor, str) and valor.strip():
        try:
            numero = float(valor.strip())
        except ValueError:
            return None
    else:
        return None
    return numero if math.isfinite(numero) else None


class TerrenoController:
    """Validates and stores the plot of land linked to a project."""

    def __init__(
        self,
        conexion_bd: ConexionBD,
        proyecto_controller: ProyectoController,
        margen_consistencia: float = MARGEN_CONSISTENCIA_DEFECTO,
    ) -> None:
        if not 0 <= margen_consistencia < 1:
            raise ValueError("margen_consistencia debe estar entre 0 y 1.")
        self._terreno_dao = TerrenoDAO(conexion_bd)
        self._proyectos = proyecto_controller
        self._margen_consistencia = margen_consistencia

    @staticmethod
    def calcular_area_construible(frente: float, fondo: float, retiro: float) -> float:
        """Buildable area per floor once the setback is removed from every side."""
        return max(0.0, (frente - 2 * retiro) * (fondo - 2 * retiro))

    def registrar_terreno(
        self,
        proyecto_id: str,
        usuario: dict[str, Any],
        frente: Any,
        fondo: Any,
        area_total: Any,
        orientacion: Any,
        retiro: Any = None,
    ) -> dict[str, Any]:
        self._proyectos.verificar_acceso(proyecto_id, usuario, solo_propietario=True)

        errores: dict[str, str] = {}
        medidas: dict[str, float] = {}
        for campo, valor in (("frente", frente), ("fondo", fondo), ("area_total", area_total)):
            numero = _a_numero(valor)
            if numero is None:
                errores[campo] = f"Ingrese un valor numérico para {_ETIQUETAS[campo]}."
            elif numero <= 0:
                errores[campo] = f"{_ETIQUETAS[campo].capitalize()} debe ser mayor que 0."
            else:
                medidas[campo] = numero

        retiro_m = RETIRO_DEFECTO if retiro is None or retiro == "" else _a_numero(retiro)
        if retiro_m is None:
            errores["retiro"] = "Ingrese un valor numérico para el retiro."
        elif retiro_m < 0:
            errores["retiro"] = "El retiro no puede ser negativo."
        elif "frente" in medidas and "fondo" in medidas:
            lado_menor = min(medidas["frente"], medidas["fondo"])
            if 2 * retiro_m >= lado_menor:
                errores["retiro"] = (
                    "El retiro deja el terreno sin área construible: "
                    f"debe ser menor que {lado_menor / 2:g} m."
                )

        orientacion_norm = orientacion.strip().upper() if isinstance(orientacion, str) else ""
        if orientacion_norm not in ORIENTACIONES_VALIDAS:
            errores["orientacion"] = "Seleccione la orientación del frente: Norte, Sur, Este u Oeste."

        if errores or retiro_m is None:
            raise ErrorValidacion("Revise los datos del terreno.", campos=errores)

        terreno = self._terreno_dao.guardar(
            terreno_id=str(uuid.uuid4()),
            proyecto_id=proyecto_id,
            frente=medidas["frente"],
            fondo=medidas["fondo"],
            area_total=medidas["area_total"],
            orientacion=orientacion_norm,
            retiro=retiro_m,
            fecha_actualizacion=datetime.now(timezone.utc).isoformat(),
        )
        return {
            "ok": True,
            "terreno": self._con_area_construible(terreno),
            "advertencia": self._advertencia_consistencia(
                medidas["frente"], medidas["fondo"], medidas["area_total"]
            ),
        }

    def obtener_terreno(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        self._proyectos.verificar_acceso(proyecto_id, usuario)
        terreno = self._terreno_dao.obtener_por_proyecto(proyecto_id)
        return {"ok": True, "terreno": self._con_area_construible(terreno) if terreno else None}

    def _advertencia_consistencia(self, frente: float, fondo: float, area_total: float) -> str | None:
        """Warn when the area is too far from frente × fondo; the plot is still saved."""
        area_esperada = frente * fondo
        desviacion = abs(area_total - area_esperada) / area_esperada
        if desviacion <= self._margen_consistencia:
            return None
        return (
            f"El área total ({area_total:.2f} m²) difiere {desviacion:.0%} de frente × fondo "
            f"({area_esperada:.2f} m²), más del {self._margen_consistencia:.0%} permitido. "
            "Se guardó como terreno irregular; si es rectangular, revise las medidas."
        )

    def _con_area_construible(self, terreno: dict[str, Any]) -> dict[str, Any]:
        area = self.calcular_area_construible(terreno["frente"], terreno["fondo"], terreno["retiro"])
        return {**terreno, "area_construible_planta": round(area, 2)}
