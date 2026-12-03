"""Controlador de registro y validación del terreno (US-02)."""

from __future__ import annotations

import uuid
from typing import Any

from src.models.conexion import ConexionBD
from src.models.proyecto_dao import ProyectoDAO
from src.models.terreno_dao import TerrenoDAO

from .exceptions import ErrorNoEncontrado, ErrorValidacion

ORIENTACIONES_VALIDAS = {"NORTE", "SUR", "ESTE", "OESTE"}


class TerrenoController:
    """Valida medidas positivas, orientación, retiros y coherencia geométrica del terreno."""

    def __init__(
        self,
        conexion_bd: ConexionBD,
        margen_tolerancia_area: float = 0.10,
    ) -> None:
        self._bd = conexion_bd
        self._terreno_dao = TerrenoDAO(conexion_bd)
        self._proyecto_dao = ProyectoDAO(conexion_bd)
        self.margen_tolerancia_area = margen_tolerancia_area

    @staticmethod
    def calcular_area_construible(frente: float, fondo: float, retiro: float) -> float:
        ancho_util = max(0.0, frente - 2.0 * retiro)
        fondo_util = max(0.0, fondo - 2.0 * retiro)
        return round(ancho_util * fondo_util, 2)

    def registrar_terreno(
        self,
        proyecto_id: str,
        frente: Any,
        fondo: Any,
        area_total: Any,
        orientacion: Any,
        retiro: Any = 1.0,
    ) -> dict[str, Any]:
        proyecto = self._proyecto_dao.obtener_por_id(proyecto_id)
        if not proyecto:
            raise ErrorNoEncontrado("Proyecto no encontrado.")

        errores_campos: dict[str, str] = {}

        def _parse_float(valor: Any, campo: str, permitir_cero: bool = False) -> float | None:
            try:
                num = float(valor)
            except (TypeError, ValueError):
                errores_campos[campo] = f"El valor de {campo} debe ser numérico."
                return None
            if permitir_cero:
                if num < 0:
                    errores_campos[campo] = f"El valor de {campo} no puede ser negativo."
                    return None
            else:
                if num <= 0:
                    errores_campos[campo] = f"El valor de {campo} debe ser mayor que cero."
                    return None
            return num

        frente_val = _parse_float(frente, "frente")
        fondo_val = _parse_float(fondo, "fondo")
        area_val = _parse_float(area_total, "area_total")
        retiro_val = _parse_float(retiro if retiro not in (None, "") else 1.0, "retiro", permitir_cero=True)

        orientacion_limpia = str(orientacion or "").strip().upper()
        if orientacion_limpia not in ORIENTACIONES_VALIDAS:
            errores_campos["orientacion"] = (
                "Debe seleccionar una orientación cardinal válida (NORTE, SUR, ESTE u OESTE)."
            )

        if frente_val is not None and fondo_val is not None and retiro_val is not None:
            if 2.0 * retiro_val >= frente_val or 2.0 * retiro_val >= fondo_val:
                errores_campos["retiro"] = (
                    "El retiro perimetral es demasiado grande para las dimensiones del terreno."
                )

        if errores_campos:
            raise ErrorValidacion(
                "Los datos del terreno contienen errores. Corrija los campos indicados.",
                errores_campos=errores_campos,
            )

        assert frente_val is not None and fondo_val is not None and area_val is not None and retiro_val is not None

        area_calculada = round(frente_val * fondo_val, 2)
        diferencia_relativa = abs(area_val - area_calculada) / area_calculada
        advertencias: list[str] = []
        if diferencia_relativa > self.margen_tolerancia_area:
            pct = round(diferencia_relativa * 100, 1)
            advertencias.append(
                f"Inconsistencia geométrica: el área total declarada ({area_val:.2f} m²) "
                f"difiere en {pct}% del producto frente × fondo ({area_calculada:.2f} m², "
                f"margen permitido {int(self.margen_tolerancia_area * 100)}%)."
            )

        terreno_id = str(uuid.uuid4())
        with self._bd.transaccion():
            terreno = self._terreno_dao.guardar(
                terreno_id=terreno_id,
                proyecto_id=proyecto_id,
                frente=round(frente_val, 2),
                fondo=round(fondo_val, 2),
                area_total=round(area_val, 2),
                orientacion=orientacion_limpia,
                retiro=round(retiro_val, 2),
            )

        terreno["area_calculada"] = area_calculada
        terreno["area_construible"] = self.calcular_area_construible(
            terreno["frente"], terreno["fondo"], terreno["retiro"]
        )
        return {
            "ok": True,
            "mensaje": "Terreno guardado y vinculado al proyecto.",
            "terreno": terreno,
            "advertencias": advertencias,
        }

    def obtener_terreno(self, proyecto_id: str) -> dict[str, Any]:
        terreno = self._terreno_dao.obtener_por_proyecto(proyecto_id)
        if not terreno:
            return {"ok": True, "terreno": None}
        terreno["area_calculada"] = round(terreno["frente"] * terreno["fondo"], 2)
        terreno["area_construible"] = self.calcular_area_construible(
            terreno["frente"], terreno["fondo"], terreno["retiro"]
        )
        return {"ok": True, "terreno": terreno}
