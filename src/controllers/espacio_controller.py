"""Controlador de espacios y habitaciones requeridas (US-03)."""

from __future__ import annotations

import uuid
from typing import Any

from src.models.conexion import ConexionBD
from src.models.espacio_dao import EspacioDAO
from src.models.preferencias_dao import PreferenciasDAO
from src.models.proyecto_dao import ProyectoDAO
from src.models.terreno_dao import TerrenoDAO

from .exceptions import ErrorNoEncontrado, ErrorValidacion
from .terreno_controller import TerrenoController

ZONAS_VALIDAS = {"social", "privada", "servicio"}

# Catálogo oficial de espacios zonificados con áreas mínimas reglamentarias (m²)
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

_MINIMOS_POR_TIPO = {item["tipo"].lower(): item["area_minima"] for item in CATALOGO_ESPACIOS}
AREA_MINIMA_PERSONALIZADA = 2.0


class EspacioController:
    """Gestiona catálogo zonificado, CRUD de espacios, mínimos habitables y balance construible."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd
        self._espacio_dao = EspacioDAO(conexion_bd)
        self._terreno_dao = TerrenoDAO(conexion_bd)
        self._preferencias_dao = PreferenciasDAO(conexion_bd)
        self._proyecto_dao = ProyectoDAO(conexion_bd)

    @staticmethod
    def obtener_catalogo() -> list[dict[str, Any]]:
        return [dict(item) for item in CATALOGO_ESPACIOS]

    @staticmethod
    def obtener_area_minima(tipo: str) -> float:
        clave = tipo.strip().lower()
        if clave in _MINIMOS_POR_TIPO:
            return _MINIMOS_POR_TIPO[clave]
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
        planta_preferida: Any = 1,
    ) -> tuple[str, str, int, float, int]:
        errores: dict[str, str] = {}
        tipo_limpio = str(tipo or "").strip()
        zona_limpia = str(zona or "").strip().lower()

        if len(tipo_limpio) < 2:
            errores["tipo"] = "Debe indicar un nombre válido para el espacio (mínimo 2 caracteres)."
        if zona_limpia not in ZONAS_VALIDAS:
            errores["zona"] = "La zona debe ser social, privada o servicio."

        try:
            cant_val = int(cantidad)
            if cant_val < 1 or cant_val > 20:
                errores["cantidad"] = "La cantidad debe ser un entero entre 1 y 20."
        except (TypeError, ValueError):
            cant_val = 0
            errores["cantidad"] = "La cantidad debe ser un número entero positivo."

        try:
            area_val = float(area_deseada)
            if area_val <= 0:
                errores["area_deseada"] = "El área deseada debe ser mayor que cero."
        except (TypeError, ValueError):
            area_val = 0.0
            errores["area_deseada"] = "El área deseada debe ser un valor numérico."

        try:
            planta_val = int(planta_preferida if planta_preferida not in (None, "") else 1)
            if planta_val < 1 or planta_val > 3:
                errores["planta_preferida"] = "La planta preferida debe estar entre 1 y 3."
        except (TypeError, ValueError):
            planta_val = 1
            errores["planta_preferida"] = "La planta preferida debe ser un número entero (1 a 3)."

        if tipo_limpio and area_val > 0:
            minimo = self.obtener_area_minima(tipo_limpio)
            if area_val < minimo:
                errores["area_deseada"] = (
                    f"El espacio '{tipo_limpio}' requiere un área mínima habitable de {minimo:.1f} m²."
                )

        if errores:
            raise ErrorValidacion(
                "El espacio no cumple las reglas mínimas habitables.",
                errores_campos=errores,
            )

        return tipo_limpio, zona_limpia, cant_val, round(area_val, 2), planta_val

    def evaluar_ocupacion(self, proyecto_id: str) -> dict[str, Any]:
        espacios = self._espacio_dao.listar_por_proyecto(proyecto_id)
        terreno = self._terreno_dao.obtener_por_proyecto(proyecto_id)
        preferencias = self._preferencias_dao.obtener_por_proyecto(proyecto_id)

        area_solicitada_total = round(
            sum(e["cantidad"] * e["area_deseada"] for e in espacios), 2
        )
        numero_plantas = preferencias["numero_plantas"] if preferencias else 1

        area_construible_planta = None
        area_construible_total = None
        exceso_m2 = 0.0
        advertencias: list[str] = []

        if terreno:
            area_construible_planta = TerrenoController.calcular_area_construible(
                terreno["frente"], terreno["fondo"], terreno["retiro"]
            )
            area_construible_total = round(area_construible_planta * numero_plantas, 2)
            if area_solicitada_total > area_construible_total:
                exceso_m2 = round(area_solicitada_total - area_construible_total, 2)
                advertencias.append(
                    f"Sobreocupación detectada: las áreas solicitadas ({area_solicitada_total:.2f} m²) "
                    f"superan el área máxima construible ({area_construible_total:.2f} m²) "
                    f"en {exceso_m2:.2f} m²."
                )

        return {
            "area_solicitada_total": area_solicitada_total,
            "area_construible_planta": area_construible_planta,
            "area_construible_total": area_construible_total,
            "numero_plantas": numero_plantas,
            "exceso_m2": exceso_m2,
            "sobreocupado": exceso_m2 > 0,
            "advertencias": advertencias,
        }

    def listar_espacios(self, proyecto_id: str) -> dict[str, Any]:
        if not self._proyecto_dao.obtener_por_id(proyecto_id):
            raise ErrorNoEncontrado("Proyecto no encontrado.")
        espacios = self._espacio_dao.listar_por_proyecto(proyecto_id)
        ocupacion = self.evaluar_ocupacion(proyecto_id)
        return {
            "ok": True,
            "espacios": espacios,
            "catalogo": self.obtener_catalogo(),
            "ocupacion": ocupacion,
            "advertencias": ocupacion["advertencias"],
        }

    def agregar_espacio(
        self,
        proyecto_id: str,
        tipo: Any,
        zona: Any,
        cantidad: Any,
        area_deseada: Any,
        es_personalizado: bool = False,
        planta_preferida: Any = 1,
    ) -> dict[str, Any]:
        if not self._proyecto_dao.obtener_por_id(proyecto_id):
            raise ErrorNoEncontrado("Proyecto no encontrado.")

        tipo_v, zona_v, cant_v, area_v, planta_v = self._validar_datos_espacio(
            tipo, zona, cantidad, area_deseada, planta_preferida
        )
        en_catalogo = tipo_v.lower() in _MINIMOS_POR_TIPO
        personalizado = bool(es_personalizado) or (not en_catalogo)

        espacio_id = str(uuid.uuid4())
        with self._bd.transaccion():
            espacio = self._espacio_dao.crear(
                espacio_id=espacio_id,
                proyecto_id=proyecto_id,
                tipo=tipo_v,
                zona=zona_v,
                cantidad=cant_v,
                area_deseada=area_v,
                es_personalizado=personalizado,
                planta_preferida=planta_v,
            )

        ocupacion = self.evaluar_ocupacion(proyecto_id)
        return {
            "ok": True,
            "mensaje": "Espacio agregado al programa arquitectónico.",
            "espacio": espacio,
            "ocupacion": ocupacion,
            "advertencias": ocupacion["advertencias"],
        }

    def editar_espacio(
        self,
        proyecto_id: str,
        espacio_id: str,
        tipo: Any,
        zona: Any,
        cantidad: Any,
        area_deseada: Any,
        planta_preferida: Any = 1,
    ) -> dict[str, Any]:
        existente = self._espacio_dao.obtener_por_id(espacio_id)
        if not existente or existente["proyecto_id"] != proyecto_id:
            raise ErrorNoEncontrado("Espacio no encontrado en el proyecto.")

        tipo_v, zona_v, cant_v, area_v, planta_v = self._validar_datos_espacio(
            tipo, zona, cantidad, area_deseada, planta_preferida
        )
        with self._bd.transaccion():
            espacio = self._espacio_dao.actualizar(
                espacio_id=espacio_id,
                tipo=tipo_v,
                zona=zona_v,
                cantidad=cant_v,
                area_deseada=area_v,
                planta_preferida=planta_v,
            )

        ocupacion = self.evaluar_ocupacion(proyecto_id)
        return {
            "ok": True,
            "mensaje": "Espacio actualizado correctamente.",
            "espacio": espacio,
            "ocupacion": ocupacion,
            "advertencias": ocupacion["advertencias"],
        }

    def eliminar_espacio(self, proyecto_id: str, espacio_id: str) -> dict[str, Any]:
        existente = self._espacio_dao.obtener_por_id(espacio_id)
        if not existente or existente["proyecto_id"] != proyecto_id:
            raise ErrorNoEncontrado("Espacio no encontrado en el proyecto.")
        with self._bd.transaccion():
            self._espacio_dao.eliminar(espacio_id)
        ocupacion = self.evaluar_ocupacion(proyecto_id)
        return {
            "ok": True,
            "mensaje": "Espacio eliminado correctamente.",
            "ocupacion": ocupacion,
            "advertencias": ocupacion["advertencias"],
        }
