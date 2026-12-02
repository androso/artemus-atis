"""Business rules for the spaces required by a residential project (US-03)."""

from __future__ import annotations

import math
import re
import uuid
from typing import Any

from src.models.conexion import ConexionBD
from src.models.espacio_dao import EspacioDAO
from src.models.preferencias_dao import PreferenciasDAO
from src.models.terreno_dao import TerrenoDAO

from .exceptions import ErrorNoEncontrado, ErrorValidacion
from .proyecto_controller import ProyectoController
from .terreno_controller import TerrenoController


ZONAS_VALIDAS = {"social", "privada", "servicio"}
AREA_MINIMA_PERSONALIZADA = 2.0
AREA_MAXIMA_ESPACIO = 1_000_000.0
MAX_CARACTERES_TIPO = 80

CATALOGO_ESPACIOS: list[dict[str, Any]] = [
    {"tipo": "Sala", "zona": "social", "area_minima": 12.0, "area_sugerida": 18.0},
    {"tipo": "Comedor", "zona": "social", "area_minima": 9.0, "area_sugerida": 14.0},
    {"tipo": "Sala-Comedor", "zona": "social", "area_minima": 18.0, "area_sugerida": 26.0},
    {"tipo": "Estudio", "zona": "social", "area_minima": 7.0, "area_sugerida": 10.0},
    {"tipo": "Terraza", "zona": "social", "area_minima": 6.0, "area_sugerida": 12.0},
    {"tipo": "Recibidor", "zona": "social", "area_minima": 4.0, "area_sugerida": 6.0},
    {"tipo": "Dormitorio Principal", "zona": "privada", "area_minima": 9.0, "area_sugerida": 16.0},
    {"tipo": "Dormitorio Secundario", "zona": "privada", "area_minima": 7.5, "area_sugerida": 12.0},
    {"tipo": "Vestidor", "zona": "privada", "area_minima": 4.0, "area_sugerida": 6.0},
    {"tipo": "Cocina", "zona": "servicio", "area_minima": 6.0, "area_sugerida": 11.0},
    {"tipo": "Baño Completo", "zona": "servicio", "area_minima": 3.0, "area_sugerida": 5.0},
    {"tipo": "Medio Baño", "zona": "servicio", "area_minima": 2.0, "area_sugerida": 3.0},
    {"tipo": "Lavandería", "zona": "servicio", "area_minima": 3.0, "area_sugerida": 5.0},
    {"tipo": "Bodega", "zona": "servicio", "area_minima": 2.5, "area_sugerida": 4.0},
    {"tipo": "Cochera", "zona": "servicio", "area_minima": 12.5, "area_sugerida": 18.0},
]

_CATALOGO_POR_TIPO = {item["tipo"].casefold(): item for item in CATALOGO_ESPACIOS}


def _a_numero(valor: Any) -> float | None:
    if isinstance(valor, bool):
        return None
    if isinstance(valor, (int, float)):
        try:
            numero = float(valor)
        except OverflowError:
            return None
    elif isinstance(valor, str) and valor.strip():
        try:
            numero = float(valor.strip())
        except ValueError:
            return None
    else:
        return None
    return numero if math.isfinite(numero) else None


def _a_entero(valor: Any) -> int | None:
    if isinstance(valor, bool):
        return None
    if isinstance(valor, int):
        return valor
    if isinstance(valor, float):
        return int(valor) if math.isfinite(valor) and valor.is_integer() else None
    if isinstance(valor, str) and re.fullmatch(r"[+-]?\d+", valor.strip()):
        try:
            return int(valor.strip())
        except ValueError:
            return None
    return None


class EspacioController:
    """Validates space requirements, enforces access, and reports area balance."""

    def __init__(
        self,
        conexion_bd: ConexionBD,
        proyecto_controller: ProyectoController | None = None,
    ) -> None:
        self._bd = conexion_bd
        self._espacios = EspacioDAO(conexion_bd)
        self._preferencias = PreferenciasDAO(conexion_bd)
        self._terrenos = TerrenoDAO(conexion_bd)
        self._proyectos = proyecto_controller or ProyectoController(conexion_bd)

    @staticmethod
    def obtener_catalogo() -> list[dict[str, Any]]:
        return [dict(item) for item in CATALOGO_ESPACIOS]

    @staticmethod
    def obtener_area_minima(tipo: str) -> float:
        clave = tipo.strip().casefold()
        item = _CATALOGO_POR_TIPO.get(clave)
        if item is not None:
            return item["area_minima"]
        if "dormitorio principal" in clave:
            return 9.0
        if "dormitorio" in clave or "habitaci" in clave or "cuarto" in clave:
            return 7.5
        if "baño completo" in clave or "bano completo" in clave:
            return 3.0
        if "baño" in clave or "bano" in clave:
            return 2.0
        if "cocina" in clave:
            return 6.0
        if "sala" in clave:
            return 12.0
        return AREA_MINIMA_PERSONALIZADA

    def _validar_datos_espacio(
        self,
        tipo: Any,
        zona: Any,
        cantidad: Any,
        area_deseada: Any,
        es_personalizado: Any,
        planta_preferida: Any,
        maximo_nivel: int = 3,
    ) -> tuple[str, str, int, float, bool, int]:
        errores: dict[str, str] = {}

        if isinstance(tipo, str):
            tipo_limpio = tipo.strip()
        else:
            tipo_limpio = ""
        if not tipo_limpio:
            errores["tipo"] = "Ingrese el nombre del espacio."
        elif len(tipo_limpio) > MAX_CARACTERES_TIPO:
            errores["tipo"] = f"El nombre del espacio no puede superar {MAX_CARACTERES_TIPO} caracteres."

        zona_limpia = zona.strip().lower() if isinstance(zona, str) else ""
        if zona_limpia not in ZONAS_VALIDAS:
            errores["zona"] = "La zona debe ser social, privada o servicio."

        cantidad_valor = _a_entero(cantidad)
        if cantidad_valor is None or not 1 <= cantidad_valor <= 10:
            errores["cantidad"] = "La cantidad debe ser un entero entre 1 y 10."

        area_valor = _a_numero(area_deseada)
        if area_valor is None:
            errores["area_deseada"] = "Ingrese un área numérica y finita."
        elif area_valor > AREA_MAXIMA_ESPACIO:
            errores["area_deseada"] = f"El área deseada no puede superar {AREA_MAXIMA_ESPACIO:g} m²."

        if not isinstance(es_personalizado, bool):
            errores["es_personalizado"] = "Indique si el espacio es personalizado."
            personalizado_valor = False
        else:
            personalizado_valor = es_personalizado

        planta_valor = _a_entero(planta_preferida)
        if planta_valor is None or not 1 <= planta_valor <= maximo_nivel:
            errores["planta_preferida"] = f"La planta preferida debe ser un entero entre 1 y {maximo_nivel}."

        catalogo = _CATALOGO_POR_TIPO.get(tipo_limpio.casefold()) if tipo_limpio else None
        if catalogo is not None:
            tipo_limpio = catalogo["tipo"]
            if zona_limpia in ZONAS_VALIDAS and zona_limpia != catalogo["zona"]:
                errores["zona"] = f"{tipo_limpio} pertenece a la zona {catalogo['zona']}."
        elif tipo_limpio:
            # Un nombre fuera del catálogo representa un espacio personalizado.
            personalizado_valor = True

        area_guardada = round(area_valor, 2) if area_valor is not None else None
        if area_guardada is not None and area_guardada <= AREA_MAXIMA_ESPACIO and tipo_limpio:
            area_minima = self.obtener_area_minima(tipo_limpio)
            if area_guardada < area_minima:
                errores["area_deseada"] = (
                    f"{tipo_limpio} requiere un área mínima de {area_minima:g} m²."
                )

        if errores:
            raise ErrorValidacion("Revise los datos del espacio.", campos=errores)

        return (
            tipo_limpio,
            zona_limpia,
            cantidad_valor,  # type: ignore[return-value]
            area_guardada,  # type: ignore[arg-type]
            personalizado_valor,
            planta_valor,  # type: ignore[return-value]
        )

    def _verificar_proyecto(self, proyecto_id: str, usuario: dict[str, Any], solo_propietario: bool = False) -> None:
        self._proyectos.verificar_acceso(proyecto_id, usuario, solo_propietario=solo_propietario)

    def _obtener_respuesta(self, proyecto_id: str) -> dict[str, Any]:
        espacios = self._espacios.listar_por_proyecto(proyecto_id)
        area_total_solicitada = round(
            sum(espacio["cantidad"] * espacio["area_deseada"] for espacio in espacios),
            2,
        )
        terreno = self._terrenos.obtener_por_proyecto(proyecto_id)
        area_maxima_construible: float | None = None
        exceso_m2 = 0.0
        sobreocupacion = False
        advertencia: str | None = None

        if terreno is not None:
            preferencias = self._preferencias.obtener_por_proyecto(proyecto_id)
            numero_plantas = preferencias["numero_plantas"] if preferencias is not None else 1
            area_maxima_construible = round(
                TerrenoController.calcular_area_construible(
                    terreno["frente"],
                    terreno["fondo"],
                    terreno["area_total"],
                    terreno["retiro"],
                ) * numero_plantas,
                2,
            )
            if area_total_solicitada > area_maxima_construible:
                sobreocupacion = True
                exceso_m2 = round(area_total_solicitada - area_maxima_construible, 2)
                advertencia = (
                    f"Las áreas solicitadas superan el área máxima construible por {exceso_m2:.2f} m²."
                )

        return {
            "ok": True,
            "espacios": espacios,
            "catalogo": self.obtener_catalogo(),
            "area_total_solicitada": area_total_solicitada,
            "area_maxima_construible": area_maxima_construible,
            "sobreocupacion": sobreocupacion,
            "exceso_m2": exceso_m2,
            "advertencia": advertencia,
        }

    def listar_espacios(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        with self._bd.bloqueo:
            self._verificar_proyecto(proyecto_id, usuario)
            return self._obtener_respuesta(proyecto_id)

    def agregar_espacio(
        self,
        proyecto_id: str,
        usuario: dict[str, Any],
        tipo: Any,
        zona: Any,
        cantidad: Any,
        area_deseada: Any,
        es_personalizado: Any = False,
        planta_preferida: Any = 1,
    ) -> dict[str, Any]:
        with self._bd.transaccion():
            self._verificar_proyecto(proyecto_id, usuario, solo_propietario=True)
            preferencias = self._preferencias.obtener_por_proyecto(proyecto_id)
            maximo_nivel = preferencias["numero_plantas"] if preferencias is not None else 3
            tipo_v, zona_v, cantidad_v, area_v, personalizado_v, planta_v = self._validar_datos_espacio(
                tipo, zona, cantidad, area_deseada, es_personalizado, planta_preferida, maximo_nivel
            )
            self._espacios.crear(
                espacio_id=str(uuid.uuid4()),
                proyecto_id=proyecto_id,
                tipo=tipo_v,
                zona=zona_v,
                cantidad=cantidad_v,
                area_deseada=area_v,
                es_personalizado=personalizado_v,
                planta_preferida=planta_v,
            )
            return self._obtener_respuesta(proyecto_id)

    def editar_espacio(
        self,
        proyecto_id: str,
        espacio_id: str,
        usuario: dict[str, Any],
        tipo: Any,
        zona: Any,
        cantidad: Any,
        area_deseada: Any,
        es_personalizado: Any = None,
        planta_preferida: Any = 1,
    ) -> dict[str, Any]:
        with self._bd.transaccion():
            self._verificar_proyecto(proyecto_id, usuario, solo_propietario=True)
            existente = self._espacios.obtener_por_id(espacio_id)
            if existente is None or existente["proyecto_id"] != proyecto_id:
                raise ErrorNoEncontrado("Espacio no encontrado en el proyecto.")
            if es_personalizado is None:
                es_personalizado = existente["es_personalizado"]
            preferencias = self._preferencias.obtener_por_proyecto(proyecto_id)
            maximo_nivel = preferencias["numero_plantas"] if preferencias is not None else 3
            tipo_v, zona_v, cantidad_v, area_v, personalizado_v, planta_v = self._validar_datos_espacio(
                tipo, zona, cantidad, area_deseada, es_personalizado, planta_preferida, maximo_nivel
            )
            self._espacios.actualizar(
                espacio_id=espacio_id,
                tipo=tipo_v,
                zona=zona_v,
                cantidad=cantidad_v,
                area_deseada=area_v,
                es_personalizado=personalizado_v,
                planta_preferida=planta_v,
            )
            return self._obtener_respuesta(proyecto_id)

    def eliminar_espacio(
        self,
        proyecto_id: str,
        espacio_id: str,
        usuario: dict[str, Any],
    ) -> dict[str, Any]:
        with self._bd.transaccion():
            self._verificar_proyecto(proyecto_id, usuario, solo_propietario=True)
            existente = self._espacios.obtener_por_id(espacio_id)
            if existente is None or existente["proyecto_id"] != proyecto_id:
                raise ErrorNoEncontrado("Espacio no encontrado en el proyecto.")
            self._espacios.eliminar(espacio_id)
            return self._obtener_respuesta(proyecto_id)
