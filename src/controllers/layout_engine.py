"""Conceptual 2D layout engine (US-05): pure geometry, no database access.

Coordinates are meters on the plot. ``x`` runs along the front (0 → frente) and
``y`` from the street (0) to the back of the plot (fondo).

How a floor is laid out, inside the buildable rectangle that starts at the setback:

* An entrance hall (``CIRCULACION``) runs along the left edge, from the front to
  the back of the house. On a multi-floor house a staircase sits at its front end,
  in the same place on every floor.
* The rooms fill rows to the right of the hall, in zone order from the street:
  social, then servicio, then privada. A zone too deep for one row is split into
  several rows.
* Horizontal corridors sit between rows so that every row touches one, and every
  corridor meets the hall. Two narrow rooms side by side are stacked in one column
  (for example a bathroom next to a laundry), so the inner one opens onto its pair.
* Each room keeps its requested area when the floor fits, if necessary in shallower
  rows that use more of the width. When even full-width rows are too deep, the rows
  are squeezed in depth, so every room on that floor shrinks by the same area
  factor; corridors and the staircase keep their size.
"""

from __future__ import annotations

import math
from typing import Any

ANCHO_CIRCULACION = 1.2
PROFUNDIDAD_MINIMA_FILA = 2.5
PROFUNDIDAD_MAXIMA_FILA = 5.0
ANCHO_MINIMO_RECINTO = 1.5
ANCHO_MINIMO_UTIL = 2.0
LARGO_ESCALERA = 3.0
# Below this area factor the rooms would be too small to mean anything: refuse instead.
FACTOR_AREA_MINIMO = 0.25
ORDEN_ZONAS = ("social", "servicio", "privada")


class LayoutImposible(ValueError):
    """The buildable area cannot hold a layout (the message is user-facing Spanish)."""


def _cm_abajo(valor: float) -> float:
    return math.floor(valor * 100 + 1e-9) / 100


def _cm_arriba(valor: float) -> float:
    return math.ceil(valor * 100 - 1e-9) / 100


def _r2(valor: float) -> float:
    return round(valor, 2)


def rectangulo_construible(frente: float, fondo: float, area_total: float, retiro: float) -> dict[str, float]:
    """The buildable rectangle, snapped inward to whole centimeters.

    Its area matches US-02's ``calcular_area_construible``: the setback rectangle is
    scaled by sqrt(area_total / (frente × fondo)) per side when the plot is smaller.
    """
    escala_lado = math.sqrt(min(1.0, area_total / (frente * fondo)))
    origen_x = _cm_arriba(retiro)
    origen_y = _cm_arriba(retiro)
    ancho = _cm_abajo(retiro + max(0.0, frente - 2 * retiro) * escala_lado) - origen_x
    profundidad = _cm_abajo(retiro + max(0.0, fondo - 2 * retiro) * escala_lado) - origen_y
    return {
        "origen_x": origen_x,
        "origen_y": origen_y,
        "ancho": _r2(max(0.0, ancho)),
        "fondo": _r2(max(0.0, profundidad)),
    }


def _expandir(espacios: list[dict[str, Any]], numero_plantas: int) -> list[dict[str, Any]]:
    """One unit per requested room: 'Dormitorio Secundario' × 2 → two units."""
    unidades = []
    for espacio in espacios:
        cantidad = int(espacio["cantidad"])
        for indice in range(1, cantidad + 1):
            unidades.append({
                "espacio_id": espacio["espacio_id"],
                "tipo": espacio["tipo"],
                "nombre": espacio["tipo"] if cantidad == 1 else f"{espacio['tipo']} {indice}",
                "zona": espacio["zona"],
                "planta": max(1, min(int(espacio["planta_preferida"]), numero_plantas)),
                "area": float(espacio["area_deseada"]),
                "orden": len(unidades),
            })
    return unidades


def _filas_de_zona(unidades: list[dict[str, Any]], ancho_util: float) -> list[list[dict[str, Any]]]:
    """Split a zone into rows no deeper than PROFUNDIDAD_MAXIMA_FILA, balanced by area."""
    total = sum(unidad["area"] for unidad in unidades)
    cantidad_filas = min(len(unidades), max(1, math.ceil(total / (ancho_util * PROFUNDIDAD_MAXIMA_FILA))))
    filas: list[list[dict[str, Any]]] = [[] for _ in range(cantidad_filas)]
    sumas = [0.0] * cantidad_filas
    for unidad in sorted(unidades, key=lambda u: (-u["area"], u["orden"])):
        destino = sumas.index(min(sumas))
        filas[destino].append(unidad)
        sumas[destino] += unidad["area"]
    return filas


def _profundidad_base(fila: list[dict[str, Any]], ancho_util: float) -> float:
    """Unscaled row depth: close to square rooms, but deep enough to fit the width."""
    areas = [unidad["area"] for unidad in fila]
    preferida = min(PROFUNDIDAD_MAXIMA_FILA, max(PROFUNDIDAD_MINIMA_FILA, math.sqrt(sum(areas) / len(areas))))
    return max(preferida, sum(areas) / ancho_util)


def _columnas(fila: list[dict[str, Any]], profundidad: float) -> list[list[dict[str, Any]]]:
    """Group a row into columns. Rooms narrower than ANCHO_MINIMO_RECINTO are
    stacked two per column, the smallest with the largest, so both get wider."""
    anchas = [unidad for unidad in fila if unidad["area"] / profundidad >= ANCHO_MINIMO_RECINTO]
    angostas = sorted(
        (unidad for unidad in fila if unidad["area"] / profundidad < ANCHO_MINIMO_RECINTO),
        key=lambda u: (u["area"], u["orden"]),
    )
    columnas: list[list[dict[str, Any]]] = [[unidad] for unidad in anchas]
    inicio, fin = 0, len(angostas) - 1
    while inicio < fin:
        columnas.append([angostas[fin], angostas[inicio]])
        inicio += 1
        fin -= 1
    if inicio == fin:
        columnas.append([angostas[inicio]])
    return columnas


def _corredores_despues_de(cantidad_filas: int) -> set[int]:
    """Indexes of the rows followed by a corridor, so that every row touches one."""
    if cantidad_filas == 1:
        return {0}
    corredores = set(range(0, cantidad_filas - 1, 2))
    if cantidad_filas % 2 == 1:
        corredores.add(cantidad_filas - 2)
    return corredores


def _rect(x0: float, y0: float, x1: float, y1: float) -> dict[str, float]:
    """A rectangle from float edges, each snapped to the centimeter.

    Neighbors computed from the same float edge get the same rounded edge, so
    rounding never makes two rooms overlap.
    """
    x, y = _r2(x0), _r2(y0)
    ancho, alto = _r2(_r2(x1) - x), _r2(_r2(y1) - y)
    if ancho <= 0 or alto <= 0:
        raise LayoutImposible(
            "El área construible es demasiado pequeña para distribuir los espacios solicitados."
        )
    return {"x": x, "y": y, "ancho": ancho, "alto": alto, "area_obtenida": _r2(ancho * alto)}


def _circulacion(nombre: str, planta: int, rect: dict[str, float], categoria: str = "CIRCULACION") -> dict[str, Any]:
    return {
        "categoria": categoria,
        "espacio_id": None,
        "nombre": nombre,
        "tipo": nombre,
        "zona": None,
        "planta": planta,
        "area_solicitada": None,
        **rect,
    }


def _planificar_filas(
    unidades: list[dict[str, Any]],
    ancho_util: float,
    fondo_disponible: float,
    dividir_zonas: bool,
) -> tuple[list[list[dict[str, Any]]], list[float], float, set[int]]:
    """Choose the rows, their depths and the area factor for one floor.

    In order of preference: rows at their preferred depth; shallower rows that use
    more of the width; and, when even full-width rows are too deep, rows squeezed
    in depth only, which shrinks every room's area by the same factor.
    """
    filas: list[list[dict[str, Any]]] = []
    for zona in ORDEN_ZONAS:
        de_zona = [unidad for unidad in unidades if unidad["zona"] == zona]
        if de_zona:
            filas.extend(_filas_de_zona(de_zona, ancho_util) if dividir_zonas else [de_zona])

    corredores = _corredores_despues_de(len(filas))
    disponible = fondo_disponible - len(corredores) * ANCHO_CIRCULACION
    if disponible <= 0:
        return filas, [], 0.0, corredores

    preferidas = [_profundidad_base(fila, ancho_util) for fila in filas]
    minimas = [sum(u["area"] for u in fila) / ancho_util for fila in filas]
    if sum(preferidas) <= disponible:
        return filas, preferidas, 1.0, corredores
    if sum(minimas) <= disponible:
        mezcla = (disponible - sum(minimas)) / (sum(preferidas) - sum(minimas))
        profundidades = [m + mezcla * (p - m) for m, p in zip(minimas, preferidas)]
        return filas, profundidades, 1.0, corredores
    factor = disponible / sum(minimas)
    return filas, [m * factor for m in minimas], factor, corredores


def _distribuir_planta(
    unidades: list[dict[str, Any]],
    planta: int,
    construible: dict[str, float],
    con_escalera: bool,
) -> tuple[list[dict[str, Any]], float]:
    """Lay out one floor. Returns its elements and the area factor applied to rooms."""
    c = ANCHO_CIRCULACION
    x0, y0 = construible["origen_x"], construible["origen_y"]
    ancho_util = construible["ancho"] - c
    fondo_disponible = construible["fondo"]
    if con_escalera and fondo_disponible < LARGO_ESCALERA:
        raise LayoutImposible("El fondo construible del terreno no alcanza para la escalera.")

    # Splitting deep zones gives better room shapes but adds corridors; when space
    # is short, keep whichever option loses less area.
    filas, profundidades, factor, corredores = _planificar_filas(unidades, ancho_util, fondo_disponible, True)
    if factor < 1:
        alternativa = _planificar_filas(unidades, ancho_util, fondo_disponible, False)
        if alternativa[2] > factor:
            filas, profundidades, factor, corredores = alternativa
    if factor < FACTOR_AREA_MINIMO:
        raise LayoutImposible(
            f"El área construible de la planta {planta} no alcanza para los espacios solicitados "
            "y sus circulaciones. Reduzca los espacios o páselos a otra planta."
        )

    elementos: list[dict[str, Any]] = []
    x_recintos = x0 + c
    ancho_casa = max(
        factor * sum(u["area"] for u in fila) / profundidad
        for fila, profundidad in zip(filas, profundidades)
    )
    y = y0
    for indice, (fila, profundidad) in enumerate(zip(filas, profundidades)):
        x = x_recintos
        for columna in _columnas(fila, profundidad / factor):
            area_columna = sum(u["area"] for u in columna)
            x_fin = x + factor * area_columna / profundidad
            y_sub = y
            for posicion, unidad in enumerate(columna):
                es_ultima = posicion == len(columna) - 1
                y_sub_fin = y + profundidad if es_ultima else y_sub + profundidad * unidad["area"] / area_columna
                elementos.append({
                    "categoria": "RECINTO",
                    "espacio_id": unidad["espacio_id"],
                    "nombre": unidad["nombre"],
                    "tipo": unidad["tipo"],
                    "zona": unidad["zona"],
                    "planta": planta,
                    "area_solicitada": _r2(unidad["area"]),
                    **_rect(x, y_sub, x_fin, y_sub_fin),
                })
                y_sub = y_sub_fin
            x = x_fin
        y += profundidad
        if indice in corredores:
            elementos.append(_circulacion("Pasillo", planta, _rect(x_recintos, y, x_recintos + ancho_casa, y + c)))
            y += c

    y_hall = y0
    if con_escalera:
        elementos.append(_circulacion("Escalera", planta, _rect(x0, y0, x0 + c, y0 + LARGO_ESCALERA), "ESCALERA"))
        y_hall = y0 + LARGO_ESCALERA
    if y - y_hall > 0.005:
        elementos.append(_circulacion("Vestíbulo", planta, _rect(x0, y_hall, x0 + c, y)))
    return elementos, factor


def generar_layout(
    terreno: dict[str, Any],
    espacios: list[dict[str, Any]],
    numero_plantas: int,
) -> dict[str, Any]:
    """Lay out every requested room inside the plot's buildable area.

    ``terreno`` needs frente, fondo, area_total and retiro. Each space needs
    espacio_id, tipo, zona, cantidad, area_deseada and planta_preferida. Raises
    LayoutImposible when the buildable rectangle cannot hold any layout.
    """
    construible = rectangulo_construible(
        float(terreno["frente"]), float(terreno["fondo"]),
        float(terreno["area_total"]), float(terreno["retiro"]),
    )
    if construible["ancho"] - ANCHO_CIRCULACION < ANCHO_MINIMO_UTIL:
        raise LayoutImposible(
            "El frente construible del terreno es demasiado angosto para distribuir los espacios."
        )

    unidades = _expandir(espacios, numero_plantas)
    plantas_ocupadas = sorted({unidad["planta"] for unidad in unidades})
    con_escalera = len(plantas_ocupadas) > 1

    elementos: list[dict[str, Any]] = []
    factores: list[float] = []
    for planta in plantas_ocupadas:
        de_planta = [unidad for unidad in unidades if unidad["planta"] == planta]
        elementos_planta, factor = _distribuir_planta(de_planta, planta, construible, con_escalera)
        elementos.extend(elementos_planta)
        factores.append(factor)

    for orden, elemento in enumerate(elementos):
        elemento["orden"] = orden
    return {
        "origen_x": construible["origen_x"],
        "origen_y": construible["origen_y"],
        "ancho_construible": construible["ancho"],
        "fondo_construible": construible["fondo"],
        # Area factor of the most reduced floor; 1 = every room got its requested area.
        "factor_escala": max(0.0001, round(min(factores), 4)) if factores else 1.0,
        "elementos": elementos,
    }
