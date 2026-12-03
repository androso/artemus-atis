"""Business rules for generating conceptual 2D proposals (US-05)."""

from __future__ import annotations

import unicodedata
import uuid
from datetime import datetime, timezone
from typing import Any

from src.models.conexion import ConexionBD
from src.models.espacio_dao import EspacioDAO
from src.models.preferencias_dao import PreferenciasDAO
from src.models.terreno_dao import TerrenoDAO
from src.models.version_layout_dao import VersionLayoutDAO

from .exceptions import ErrorNoEncontrado, ErrorValidacion
from .layout_engine import LayoutImposible, generar_layout
from .proyecto_controller import ProyectoController


_PALABRAS_DORMITORIO = ("dormitorio", "habitacion", "cuarto", "recamara", "alcoba")
_PALABRAS_BANO = ("bano", "aseo", "sanitario")

PENDIENTES = {
    "terreno": "Registre el terreno del proyecto.",
    "zona_social": "Agregue al menos un espacio de la zona social (por ejemplo, Sala).",
    "dormitorio": "Agregue al menos un dormitorio.",
    "bano": "Agregue al menos un baño.",
}


def _sin_acentos(texto: str) -> str:
    descompuesto = unicodedata.normalize("NFKD", texto.casefold())
    return "".join(caracter for caracter in descompuesto if not unicodedata.combining(caracter))


def es_dormitorio(tipo: str) -> bool:
    nombre = _sin_acentos(tipo)
    return any(palabra in nombre for palabra in _PALABRAS_DORMITORIO)


def es_bano(tipo: str) -> bool:
    nombre = _sin_acentos(tipo)
    return any(palabra in nombre for palabra in _PALABRAS_BANO)


def _resumen(version: dict[str, Any]) -> dict[str, Any]:
    return {
        clave: version[clave]
        for clave in (
            "version_id", "etiqueta", "version_mayor", "version_menor", "estado", "origen",
            "fecha_generacion", "area_solicitada", "area_obtenida",
        )
    }


def _balance(elementos: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Requested vs obtained area per required space, in layout order."""
    filas: dict[tuple[str | None, str], dict[str, Any]] = {}
    for elemento in elementos:
        if elemento["categoria"] != "RECINTO":
            continue
        clave = (elemento["espacio_id"], elemento["tipo"])
        fila = filas.setdefault(clave, {
            "espacio_id": elemento["espacio_id"],
            "tipo": elemento["tipo"],
            "zona": elemento["zona"],
            "cantidad": 0,
            "area_solicitada": 0.0,
            "area_obtenida": 0.0,
        })
        fila["cantidad"] += 1
        fila["area_solicitada"] += elemento["area_solicitada"] or 0.0
        fila["area_obtenida"] += elemento["area_obtenida"]
    resultado = []
    for fila in filas.values():
        fila["area_solicitada"] = round(fila["area_solicitada"], 2)
        fila["area_obtenida"] = round(fila["area_obtenida"], 2)
        fila["diferencia"] = round(fila["area_obtenida"] - fila["area_solicitada"], 2)
        resultado.append(fila)
    return resultado


def _advertencia(factor_escala: float) -> str | None:
    if factor_escala >= 1:
        return None
    return (
        "Los espacios solicitados no caben en el área construible: en la planta más ajustada "
        f"se redujeron un {1 - factor_escala:.0%} y quedaron al {factor_escala:.0%} del área "
        "solicitada. Revise el balance o ajuste los espacios."
    )


def _propuesta(version: dict[str, Any]) -> dict[str, Any]:
    """API shape of a full version: snapshot, elements, balance and warning."""
    elementos = [
        {
            "elemento_id": elemento["colocado_id"],
            "categoria": elemento["categoria"],
            "espacio_id": elemento["espacio_id"],
            "nombre": elemento["nombre"],
            "tipo": elemento["tipo"],
            "zona": elemento["zona"],
            "planta": elemento["planta"],
            "x": elemento["pos_x"],
            "y": elemento["pos_y"],
            "ancho": elemento["ancho"],
            "alto": elemento["alto"],
            "area_solicitada": elemento["area_solicitada"],
            "area_obtenida": elemento["area_obtenida"],
        }
        for elemento in version["elementos"]
    ]
    return {
        **_resumen(version),
        "proyecto_id": version["proyecto_id"],
        "terreno": {
            "frente": version["frente"],
            "fondo": version["fondo"],
            "retiro": version["retiro"],
            "ancho_construible": version["ancho_construible"],
            "fondo_construible": version["fondo_construible"],
        },
        "numero_plantas": version["numero_plantas"],
        "factor_escala": version["factor_escala"],
        "area_circulacion": version["area_circulacion"],
        "advertencia": _advertencia(version["factor_escala"]),
        "elementos": elementos,
        "balance": _balance(elementos),
    }


class PropuestaController:
    """Checks prerequisites, runs the layout engine and stores immutable versions."""

    def __init__(self, conexion_bd: ConexionBD, proyecto_controller: ProyectoController) -> None:
        self._bd = conexion_bd
        self._proyectos = proyecto_controller
        self._terrenos = TerrenoDAO(conexion_bd)
        self._espacios = EspacioDAO(conexion_bd)
        self._preferencias = PreferenciasDAO(conexion_bd)
        self._versiones = VersionLayoutDAO(conexion_bd)

    def _pendientes(
        self,
        terreno: dict[str, Any] | None,
        espacios: list[dict[str, Any]],
    ) -> dict[str, str]:
        faltan = []
        if terreno is None:
            faltan.append("terreno")
        if not any(espacio["zona"] == "social" for espacio in espacios):
            faltan.append("zona_social")
        if not any(es_dormitorio(espacio["tipo"]) for espacio in espacios):
            faltan.append("dormitorio")
        if not any(es_bano(espacio["tipo"]) for espacio in espacios):
            faltan.append("bano")
        return {clave: PENDIENTES[clave] for clave in faltan}

    def _listado(self, proyecto_id: str) -> list[dict[str, Any]]:
        return [_resumen(version) for version in self._versiones.listar_por_proyecto(proyecto_id)]

    def consultar_propuestas(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        """Pending requirements, every version, and the latest version in full."""
        with self._bd.bloqueo:
            self._proyectos.verificar_acceso(proyecto_id, usuario)
            pendientes = self._pendientes(
                self._terrenos.obtener_por_proyecto(proyecto_id),
                self._espacios.listar_por_proyecto(proyecto_id),
            )
            versiones = self._listado(proyecto_id)
            ultima = self._versiones.obtener_por_id(versiones[-1]["version_id"]) if versiones else None
        return {
            "ok": True,
            "pendientes": pendientes,
            "versiones": versiones,
            "propuesta": _propuesta(ultima) if ultima else None,
        }

    def obtener_version(self, proyecto_id: str, version_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        with self._bd.bloqueo:
            self._proyectos.verificar_acceso(proyecto_id, usuario)
            version = self._versiones.obtener_por_id(version_id)
        if version is None or version["proyecto_id"] != proyecto_id:
            raise ErrorNoEncontrado("Versión de propuesta no encontrada en el proyecto.")
        return {"ok": True, "propuesta": _propuesta(version)}

    def generar_propuesta(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        """Generate the next major version (v1.0, v2.0, …) from the stored data."""
        with self._bd.transaccion():
            self._proyectos.verificar_acceso(proyecto_id, usuario, solo_propietario=True)
            terreno = self._terrenos.obtener_por_proyecto(proyecto_id)
            espacios = self._espacios.listar_por_proyecto(proyecto_id)
            pendientes = self._pendientes(terreno, espacios)
            if pendientes or terreno is None:
                raise ErrorValidacion(
                    "Faltan datos para generar la propuesta.", campos=pendientes
                )

            preferencias = self._preferencias.obtener_por_proyecto(proyecto_id)
            numero_plantas = (
                preferencias["numero_plantas"]
                if preferencias is not None
                else max(espacio["planta_preferida"] for espacio in espacios)
            )
            try:
                layout = generar_layout(terreno, espacios, numero_plantas)
            except LayoutImposible as exc:
                raise ErrorValidacion(str(exc), campos={"terreno": str(exc)}) from exc

            recintos = [e for e in layout["elementos"] if e["categoria"] == "RECINTO"]
            mayor = self._versiones.siguiente_version_mayor(proyecto_id)
            version_id = str(uuid.uuid4())
            creada = self._versiones.crear(
                {
                    "version_id": version_id,
                    "proyecto_id": proyecto_id,
                    "version_mayor": mayor,
                    "version_menor": 0,
                    "etiqueta": f"v{mayor}.0",
                    "estado": "BORRADOR",
                    "origen": "GENERADA",
                    "fecha_generacion": datetime.now(timezone.utc).isoformat(),
                    "frente": terreno["frente"],
                    "fondo": terreno["fondo"],
                    "retiro": terreno["retiro"],
                    "ancho_construible": layout["ancho_construible"],
                    "fondo_construible": layout["fondo_construible"],
                    "numero_plantas": numero_plantas,
                    "factor_escala": layout["factor_escala"],
                    "area_solicitada": round(sum(e["cantidad"] * e["area_deseada"] for e in espacios), 2),
                    "area_obtenida": round(sum(e["area_obtenida"] for e in recintos), 2),
                    "area_circulacion": round(
                        sum(e["area_obtenida"] for e in layout["elementos"] if e["categoria"] != "RECINTO"), 2
                    ),
                },
                [
                    {
                        "colocado_id": str(uuid.uuid4()),
                        "orden": elemento["orden"],
                        "espacio_id": elemento["espacio_id"],
                        "categoria": elemento["categoria"],
                        "nombre": elemento["nombre"],
                        "tipo": elemento["tipo"],
                        "zona": elemento["zona"],
                        "planta": elemento["planta"],
                        "pos_x": elemento["x"],
                        "pos_y": elemento["y"],
                        "ancho": elemento["ancho"],
                        "alto": elemento["alto"],
                        "area_solicitada": elemento["area_solicitada"],
                        "area_obtenida": elemento["area_obtenida"],
                    }
                    for elemento in layout["elementos"]
                ],
            )
            return {
                "ok": True,
                "propuesta": _propuesta(creada),
                "versiones": self._listado(proyecto_id),
            }
