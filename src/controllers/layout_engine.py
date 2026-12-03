"""Conceptual 2D layout engine (US-05): pure geometry, no database access.

Coordinates are meters on the plot. ``x`` runs along the front (0 → frente) and
``y`` from the street (0) to the back of the plot (fondo).

How a floor is laid out, inside the buildable rectangle that starts at the setback:

* An entrance hall (circulation) runs along one side, from the front to the back of
  the house. On a multi-floor house a staircase sits at its front end, in the same
  place on every floor, and every floor from 1 to ``numero_plantas`` is generated.
* Parking bays, when the preferences ask for them, take a row at the front of the
  ground floor, next to the hall and facing the street.
* The rooms fill rows next to the hall, in zone order from the street: social first,
  then servicio and privada (their order depends on the variant). A zone too deep
  for one row is split into several rows.
* Horizontal corridors sit between rows so that every row touches one, and every
  corridor meets the hall. Two narrow rooms side by side are stacked in one column
  (for example a bathroom next to a laundry), so the inner one opens onto its pair.
* Each room keeps its requested area when the floor fits, if necessary in shallower
  rows that use more of the width. When even full-width rows are too deep, the rows
  are squeezed in depth, so every room on that floor shrinks by the same area
  factor; corridors, the staircase and parking keep their size.

Variants (``variante``) give alternative layouts for the same data: even/odd puts the
hall on the left/right, and the second bit swaps the servicio and privada rows.
"""

from __future__ import annotations

import copy
import itertools
import math
import unicodedata
from typing import Any

from .terreno_controller import TerrenoController

ANCHO_CIRCULACION = 1.2
PROFUNDIDAD_MINIMA_FILA = 2.5
PROFUNDIDAD_MAXIMA_FILA = 5.0
ANCHO_MINIMO_RECINTO = 1.5
ANCHO_MINIMO_UTIL = 2.0
LARGO_ESCALERA = 3.0
# Below this area factor the rooms would be too small to mean anything: refuse instead.
FACTOR_AREA_MINIMO = 0.25
PLAZA_ANCHO = 2.5
PLAZA_FONDO = 5.0
# Parking may take at most this share of the buildable depth.
FRACCION_MAXIMA_ESTACIONAMIENTO = 0.4
AMPLIACION_LADO_MINIMO = 2.0
AMPLIACION_AREA_MINIMA = 6.0
PUERTA_ANCHO = 0.9
PUERTA_PRINCIPAL_ANCHO = 1.0
TRAMO_MINIMO_ABERTURA = 1.0
# A door may use a shared wall down to this length when no longer wall exists.
TRAMO_MINIMO_PUERTA = 0.8
# Two circulation pieces sharing at least this much wall get an open passage.
PASO_TRAMO_MINIMO = 0.8
# Clearance between an opening and the end of its wall stretch, on each side.
MARGEN_ABERTURA = 0.1
EPSILON = 0.02
# Narrowest side a room may have: an interior door's width. A narrower room is not
# usable and cannot take a door on its short side.
ANCHO_MINIMO_HABITABLE = 0.9
EXTERIOR = "EXTERIOR"
NUMERO_VARIANTES = 4
AVISO_SIN_AMPLIACION = "No queda espacio libre en planta baja para reservar una ampliación futura."
_ORDENES_ZONAS = (("social", "servicio", "privada"), ("social", "privada", "servicio"))


class LayoutImposible(ValueError):
    """The buildable area cannot hold a layout (the message is user-facing Spanish)."""


def _sin_acentos(texto: str) -> str:
    descompuesto = unicodedata.normalize("NFKD", texto.casefold())
    return "".join(caracter for caracter in descompuesto if not unicodedata.combining(caracter))


def es_cochera(tipo: str) -> bool:
    nombre = _sin_acentos(tipo)
    return "cochera" in nombre or "garaje" in nombre or "garage" in nombre


def es_bano(tipo: str) -> bool:
    nombre = _sin_acentos(tipo)
    return any(palabra in nombre for palabra in ("bano", "aseo", "sanitario"))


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


# --- Rows and floors ----------------------------------------------------------------


def _expandir(espacios: list[dict[str, Any]], numero_plantas: int) -> list[dict[str, Any]]:
    """One unit per requested room: 'Dormitorio Secundario' × 2 → two units."""
    unidades = []
    for espacio in espacios:
        espacio_id = str(espacio.get("espacio_id") or espacio.get("id"))
        cantidad = int(espacio["cantidad"])
        for indice in range(1, cantidad + 1):
            unidades.append({
                "id": f"r-{espacio_id}-{indice}",
                "espacio_requerido_id": espacio_id,
                "tipo": espacio["tipo"],
                "nombre": espacio["tipo"] if cantidad == 1 else f"{espacio['tipo']} {indice}",
                "zona": espacio["zona"],
                "planta": max(1, min(int(espacio.get("planta_preferida") or 1), numero_plantas)),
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
        # A lone room too narrow to use stacks with the smallest wide room of the row
        # (like an en-suite bathroom), when that leaves it deep enough.
        sola = angostas[inicio]
        if columnas and sola["area"] / profundidad < ANCHO_MINIMO_HABITABLE:
            menor = min(range(len(columnas)), key=lambda i: (columnas[i][0]["area"], columnas[i][0]["orden"]))
            alto = profundidad * sola["area"] / (sola["area"] + columnas[menor][0]["area"])
            if alto >= ANCHO_MINIMO_HABITABLE:
                columnas[menor] = [columnas[menor][0], sola]
                return columnas
        columnas.append([sola])
    return columnas


def _corredores_despues_de(cantidad_filas: int) -> set[int]:
    """Indexes of the rows followed by a corridor, so that every row touches one."""
    if cantidad_filas == 1:
        return {0}
    corredores = set(range(0, cantidad_filas - 1, 2))
    if cantidad_filas % 2 == 1:
        corredores.add(cantidad_filas - 2)
    return corredores


def _filas_candidatas(
    unidades: list[dict[str, Any]],
    ancho_util: float,
    orden_zonas: tuple[str, ...],
) -> list[list[list[dict[str, Any]]]]:
    """Ways to split a floor into rows, from the most to the least preferred.

    Each zone in rows no deeper than PROFUNDIDAD_MAXIMA_FILA; each zone in one row;
    and compact rows (1, 2 or 3) that keep the zone order but share rows between
    zones, which suits wide, shallow plots where one row per zone leaves slivers.
    """
    por_zona = [[u for u in unidades if u["zona"] == zona] for zona in orden_zonas]
    por_zona = [grupo for grupo in por_zona if grupo]
    opciones = [
        [fila for grupo in por_zona for fila in _filas_de_zona(grupo, ancho_util)],
        por_zona,
    ]
    ordenadas = [u for grupo in por_zona for u in grupo]
    total = sum(u["area"] for u in ordenadas)
    for cantidad in range(1, min(3, len(ordenadas)) + 1):
        filas: list[list[dict[str, Any]]] = [[]]
        acumulado = 0.0
        for unidad in ordenadas:
            limite = total * len(filas) / cantidad
            if filas[-1] and len(filas) < cantidad and acumulado + unidad["area"] / 2 > limite:
                filas.append([])
            filas[-1].append(unidad)
            acumulado += unidad["area"]
        opciones.append(filas)
    unicas = []
    for filas in opciones:
        firma = [[u["id"] for u in fila] for fila in filas]
        if firma not in [[[u["id"] for u in fila] for fila in otra] for otra in unicas]:
            unicas.append(filas)
    return unicas


def _planificar_filas(
    filas: list[list[dict[str, Any]]],
    ancho_util: float,
    fondo_disponible: float,
    minimo_primera: float = 0.0,
    con_pasillos: bool = True,
) -> tuple[list[list[dict[str, Any]]], list[float], float, set[int]]:
    """Choose the depths of the given rows and the area factor for one floor.

    In order of preference: rows at their preferred depth; shallower rows that use
    more of the width; and, when even full-width rows are too deep, rows squeezed
    in depth only, which shrinks every room's area by the same factor.

    The first row is never shallower than ``minimo_primera``, so the first corridor
    clears the stairs (a deeper row keeps its rooms' areas, only narrower). Without
    ``con_pasillos`` the rows open straight onto the hall.
    """
    corredores = _corredores_despues_de(len(filas)) if con_pasillos else set()
    disponible = fondo_disponible - len(corredores) * ANCHO_CIRCULACION
    if disponible <= 0:
        return filas, [], 0.0, corredores

    preferidas = [_profundidad_base(fila, ancho_util) for fila in filas]
    minimas = [sum(u["area"] for u in fila) / ancho_util for fila in filas]
    preferidas[0] = max(preferidas[0], minimo_primera)
    minimas[0] = max(minimas[0], min(minimo_primera, disponible))
    if sum(preferidas) <= disponible:
        return filas, preferidas, 1.0, corredores
    if sum(minimas) <= disponible:
        if sum(preferidas) - sum(minimas) <= 1e-9:
            return filas, minimas, 1.0, corredores
        mezcla = (disponible - sum(minimas)) / (sum(preferidas) - sum(minimas))
        profundidades = [m + mezcla * (p - m) for m, p in zip(minimas, preferidas)]
        return filas, profundidades, 1.0, corredores
    factor = disponible / sum(minimas)
    profundidades = [m * factor for m in minimas]
    if len(filas) > 1 and profundidades[0] < minimo_primera < disponible:
        # Keep the first row at its minimum and squeeze the others a bit more.
        resto = sum(minimas[1:])
        factor = min(factor, (disponible - minimo_primera) / resto)
        profundidades = [minimo_primera] + [m * factor for m in minimas[1:]]
    return filas, profundidades, factor, corredores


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


def _circulacion(elemento_id: str, nombre: str, tipo: str, planta: int, rect: dict[str, float]) -> dict[str, Any]:
    return {
        "id": elemento_id,
        "espacio_requerido_id": None,
        "nombre": nombre,
        "tipo": tipo,
        "zona": "circulacion",
        "planta": planta,
        "area_solicitada": 0.0,
        "es_circulacion": True,
        **rect,
    }


def _distribuir_planta(
    unidades: list[dict[str, Any]],
    planta: int,
    construible: dict[str, float],
    con_escalera: bool,
    orden_zonas: tuple[str, ...],
    plazas: int = 0,
    lateral: bool = False,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], float, list[str]]:
    """Lay out one floor. Returns its spaces, its parking bays, the area factor and
    the problems of the chosen plan (rooms too narrow or without access; empty
    when every room is usable and reachable).

    Parking bays go in rows across the front (``lateral`` False) or stacked in one
    column along the side opposite the hall (``lateral`` True).
    """
    c = ANCHO_CIRCULACION
    x0, y0 = construible["origen_x"], construible["origen_y"]
    ancho_util = construible["ancho"] - c
    x_recintos = x0 + c
    y_inicio = y0
    fondo_disponible = construible["fondo"]

    elementos: list[dict[str, Any]] = []
    bahias: list[dict[str, Any]] = []
    if lateral:
        x_bahia = x0 + construible["ancho"] - PLAZA_ANCHO
        posiciones = [(x_bahia, y0 + indice * PLAZA_FONDO) for indice in range(plazas)]
        ancho_util -= PLAZA_ANCHO if plazas else 0.0
    else:
        por_fila = max(1, int(ancho_util // PLAZA_ANCHO))
        posiciones = [
            (x_recintos + (indice % por_fila) * PLAZA_ANCHO, y0 + (indice // por_fila) * PLAZA_FONDO)
            for indice in range(plazas)
        ]
        filas_estacionamiento = math.ceil(plazas / por_fila) if plazas else 0
        y_inicio += filas_estacionamiento * PLAZA_FONDO
        fondo_disponible -= filas_estacionamiento * PLAZA_FONDO
    for indice, (x_bahia, y_bahia) in enumerate(posiciones):
        bahias.append({
            "planta": planta,
            **_rect(x_bahia, y_bahia, x_bahia + PLAZA_ANCHO, y_bahia + PLAZA_FONDO),
            "etiqueta": f"Estac. {indice + 1}",
        })

    if not unidades:
        elementos = _construir_planta([], [], 1.0, set(), planta, construible, con_escalera, y_inicio, ancho_util)
        return elementos, bahias, 1.0, []

    # Candidate plans: each way of splitting the floor into rows (_filas_candidatas),
    # with corridors between rows or with every row opening straight onto the hall
    # (only when each row is a single column, so every room touches the hall). Keep
    # the best one in which every room is usable and reachable: then the one that
    # loses less area, with corridors, and the most preferred rows.
    minimo_primera = 0.0
    if con_escalera:
        # The first corridor must share PASO_TRAMO_MINIMO of wall with the hall
        # that starts where the stairs end.
        minimo_primera = max(0.0, y0 + LARGO_ESCALERA + PASO_TRAMO_MINIMO - c - y_inicio)
    opciones = []
    candidatas = _filas_candidatas(unidades, ancho_util, orden_zonas)
    for con_pasillos, (preferencia, filas_base) in itertools.product((True, False), enumerate(candidatas)):
        filas, profundidades, factor, corredores = _planificar_filas(
            filas_base, ancho_util, fondo_disponible, minimo_primera if con_pasillos else 0.0, con_pasillos,
        )
        if factor < FACTOR_AREA_MINIMO:
            continue
        if not con_pasillos and any(
            len(_columnas(fila, profundidad / factor)) > 1 for fila, profundidad in zip(filas, profundidades)
        ):
            continue
        try:
            elementos = _construir_planta(
                filas, profundidades, factor, corredores, planta, construible, con_escalera, y_inicio, ancho_util
            )
        except LayoutImposible:
            continue
        problemas = _problemas_planta(elementos, planta)
        opciones.append(((not problemas, round(factor, 4), con_pasillos, -preferencia), elementos, factor, problemas))
    if not opciones:
        raise LayoutImposible(
            f"El área construible de la planta {planta} no alcanza para los espacios asignados "
            "y sus circulaciones. Reduzca los espacios o páselos a otra planta."
        )
    _, elementos, factor, problemas = max(opciones, key=lambda opcion: opcion[0])
    return elementos, bahias, factor, problemas


def _construir_planta(
    filas: list[list[dict[str, Any]]],
    profundidades: list[float],
    factor: float,
    corredores: set[int],
    planta: int,
    construible: dict[str, float],
    con_escalera: bool,
    y_inicio: float,
    ancho_util: float,
) -> list[dict[str, Any]]:
    """Place the planned rows, their corridors, the stairs and the hall of one floor."""
    c = ANCHO_CIRCULACION
    x0, y0 = construible["origen_x"], construible["origen_y"]
    x_recintos = x0 + c
    elementos: list[dict[str, Any]] = []
    y = y_inicio
    if filas:
        ancho_casa = max(
            factor * sum(u["area"] for u in fila) / profundidad
            for fila, profundidad in zip(filas, profundidades)
        )
        numero_pasillo = 0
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
                        "id": unidad["id"],
                        "espacio_requerido_id": unidad["espacio_requerido_id"],
                        "nombre": unidad["nombre"],
                        "tipo": unidad["tipo"],
                        "zona": unidad["zona"],
                        "planta": planta,
                        "area_solicitada": _r2(unidad["area"]),
                        "es_circulacion": False,
                        **_rect(x, y_sub, x_fin, y_sub_fin),
                    })
                    y_sub = y_sub_fin
                x = x_fin
            y += profundidad
            if indice in corredores:
                numero_pasillo += 1
                elementos.append(_circulacion(
                    f"pasillo-p{planta}-{numero_pasillo}", "Pasillo", "Pasillo", planta,
                    _rect(x_recintos, y, x_recintos + ancho_casa, y + c),
                ))
                y += c

    y_hall = y0
    if con_escalera:
        elementos.append(_circulacion(
            f"escalera-p{planta}", "Escalera", "Escalera", planta, _rect(x0, y0, x0 + c, y0 + LARGO_ESCALERA)
        ))
        y_hall = y0 + LARGO_ESCALERA
        if not filas:
            # A floor with no rooms still gets a landing at the top of the stairs.
            y = min(y_hall + c, y0 + construible["fondo"])
    if y - y_hall > 0.005:
        elementos.append(_circulacion(f"vestibulo-p{planta}", "Vestíbulo", "Vestíbulo", planta, _rect(x0, y_hall, x0 + c, y)))
    return elementos


def _problemas_planta(elementos: list[dict[str, Any]], planta: int) -> list[str]:
    """Rooms of one floor that are too narrow to use or that its circulation does not
    reach through the generated doors and passages. Empty when the floor is fine."""
    problemas = [
        f"{e['nombre']} ({e['ancho']:.2f} × {e['alto']:.2f} m)"
        for e in elementos
        if not e["es_circulacion"] and min(e["ancho"], e["alto"]) < ANCHO_MINIMO_HABITABLE - EPSILON
    ]
    puertas, _ = _aberturas_planta(elementos, planta)
    inicio = next(
        (e["id"] for e in elementos if e["tipo"] == "Escalera"),
        next((e["id"] for e in elementos if e["es_circulacion"]), None),
    )
    if inicio is None:
        return problemas + [f"planta {planta} sin circulación"]
    alcanzados = _alcanzados(_grafo_accesos(elementos, puertas), inicio)
    problemas += [f"{e['nombre']} sin acceso" for e in elementos if e["id"] not in alcanzados]
    if planta == 1 and not any(p["principal"] for p in puertas):
        problemas.append("planta baja sin puerta principal")
    return problemas


def _preferencia_planta(
    resultado: tuple[list[dict[str, Any]], list[dict[str, Any]], float, list[str]],
) -> tuple[bool, float, float]:
    """Rank two layouts of a floor: a valid one first, then less area lost, then less
    depth used, which leaves a larger strip free at the back for a future extension."""
    elementos, bahias, factor, problemas = resultado
    fondo_usado = max((e["y"] + e["alto"] for e in elementos + bahias), default=0.0)
    return not problemas, round(factor, 4), -round(fondo_usado, 2)


def _espejar(elementos: list[dict[str, Any]], construible: dict[str, float]) -> None:
    """Mirror elements left ↔ right inside the buildable rectangle, in place."""
    eje = 2 * construible["origen_x"] + construible["ancho"]
    for elemento in elementos:
        elemento["x"] = _r2(eje - elemento["x"] - elemento["ancho"])


def _zona_ampliacion(
    elementos_p1: list[dict[str, Any]],
    bahias: list[dict[str, Any]],
    construible: dict[str, float],
) -> dict[str, Any] | None:
    """The largest free strip of the ground floor, kept for a future extension.

    A side strip starts behind any parking bays that stand in it.
    """
    bx0, by0 = construible["origen_x"], construible["origen_y"]
    bx1, by1 = _r2(bx0 + construible["ancho"]), _r2(by0 + construible["fondo"])
    fx0 = min(e["x"] for e in elementos_p1)
    fx1 = max(e["x"] + e["ancho"] for e in elementos_p1)
    fy1 = max(e["y"] + e["alto"] for e in elementos_p1 + bahias)
    y_derecha = max((b["y"] + b["alto"] for b in bahias if b["x"] >= fx1 - EPSILON), default=by0)
    y_izquierda = max((b["y"] + b["alto"] for b in bahias if b["x"] + b["ancho"] <= fx0 + EPSILON), default=by0)
    if any(b["x"] < fx1 - EPSILON and b["x"] + b["ancho"] > fx0 + EPSILON for b in bahias):
        # Bays in front of the rooms: both side strips start behind them.
        y_derecha = y_izquierda = max(y_derecha, y_izquierda, max(b["y"] + b["alto"] for b in bahias))
    candidatos = [
        (_r2(fx1), _r2(y_derecha), _r2(bx1 - fx1), _r2(by1 - y_derecha)),  # right strip
        (bx0, _r2(y_izquierda), _r2(fx0 - bx0), _r2(by1 - y_izquierda)),  # left strip
        (bx0, _r2(fy1), _r2(bx1 - bx0), _r2(by1 - fy1)),  # back strip
    ]
    validos = [
        c for c in candidatos
        if c[2] >= AMPLIACION_LADO_MINIMO and c[3] >= AMPLIACION_LADO_MINIMO
        and c[2] * c[3] >= AMPLIACION_AREA_MINIMA
    ]
    if not validos:
        return None
    x, y, ancho, alto = max(validos, key=lambda c: c[2] * c[3])
    return {
        "planta": 1, "x": x, "y": y, "ancho": ancho, "alto": alto,
        "area": _r2(ancho * alto), "etiqueta": "Reserva Ampliación Futura",
    }


# --- Doors and windows --------------------------------------------------------------


def _tramo_compartido(a: dict[str, Any], b: dict[str, Any]) -> tuple[str, float, float, float] | None:
    """The stretch of wall shared by two touching rectangles: (orientation, line, start, end)."""
    ax1, ay1, ax2, ay2 = a["x"], a["y"], a["x"] + a["ancho"], a["y"] + a["alto"]
    bx1, by1, bx2, by2 = b["x"], b["y"], b["x"] + b["ancho"], b["y"] + b["alto"]
    for linea_a, linea_b in ((ax2, bx1), (ax1, bx2)):
        if abs(linea_a - linea_b) <= EPSILON:
            inicio, fin = max(ay1, by1), min(ay2, by2)
            if fin - inicio > EPSILON:
                return "vertical", linea_a, inicio, fin
    for linea_a, linea_b in ((ay2, by1), (ay1, by2)):
        if abs(linea_a - linea_b) <= EPSILON:
            inicio, fin = max(ax1, bx1), min(ax2, bx2)
            if fin - inicio > EPSILON:
                return "horizontal", linea_a, inicio, fin
    return None


def _abertura(planta: int, orientacion: str, linea: float, inicio: float, fin: float, ancho: float) -> dict[str, Any]:
    """An opening of ``ancho`` centered on a stretch of wall (x, y = its start)."""
    inicio_abertura = (inicio + fin - ancho) / 2
    if orientacion == "horizontal":
        x, y = inicio_abertura, linea
    else:
        x, y = linea, inicio_abertura
    return {"planta": planta, "x": _r2(x), "y": _r2(y), "ancho": _r2(ancho), "orientacion": orientacion}


def _tramos_exteriores(recinto: dict[str, Any], vecinos: list[dict[str, Any]]) -> list[tuple[str, float, float, float]]:
    """The stretches of a room's four walls that no other element touches."""
    x1, y1, x2, y2 = recinto["x"], recinto["y"], recinto["x"] + recinto["ancho"], recinto["y"] + recinto["alto"]
    muros = [("horizontal", y1, x1, x2), ("horizontal", y2, x1, x2), ("vertical", x1, y1, y2), ("vertical", x2, y1, y2)]
    tramos = []
    for orientacion, linea, inicio, fin in muros:
        ocupados = []
        for vecino in vecinos:
            compartido = _tramo_compartido(recinto, vecino)
            if compartido and compartido[0] == orientacion and abs(compartido[1] - linea) <= EPSILON:
                ocupados.append((compartido[2], compartido[3]))
        cursor = inicio
        for ocupado_inicio, ocupado_fin in sorted(ocupados):
            if ocupado_inicio - cursor > EPSILON:
                tramos.append((orientacion, linea, cursor, ocupado_inicio))
            cursor = max(cursor, ocupado_fin)
        if fin - cursor > EPSILON:
            tramos.append((orientacion, linea, cursor, fin))
    return tramos


def _aberturas_planta(espacios: list[dict[str, Any]], planta: int) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Openings of one floor, so that every space is reachable from the circulation.

    ``puertas`` holds two kinds: ``tipo='paso'`` is an open passage (no leaf)
    wherever two circulation pieces touch (vestíbulo, pasillos, escalera), and
    ``tipo='puerta'`` is a door from each room onto the circulation, or onto a
    room that already has access.
    """
    recintos = [e for e in espacios if not e.get("es_circulacion")]
    circulacion = [e for e in espacios if e.get("es_circulacion")]
    pasos = [e for e in circulacion if e.get("tipo") != "Escalera"]
    puertas: list[dict[str, Any]] = []

    def mejor_tramo(recinto: dict[str, Any], candidatos: list[dict[str, Any]], minimo: float):
        mejor = None
        for candidato in candidatos:
            if candidato is recinto:
                continue
            tramo = _tramo_compartido(recinto, candidato)
            if tramo and tramo[3] - tramo[2] >= minimo - EPSILON and (
                mejor is None or tramo[3] - tramo[2] > mejor[3] - mejor[2]
            ):
                mejor = tramo
        return mejor

    def agregar(tramo: tuple[str, float, float, float], ancho: float, tipo: str) -> None:
        puertas.append({
            **_abertura(planta, tramo[0], tramo[1], tramo[2], tramo[3], ancho),
            "principal": False,
            "tipo": tipo,
        })

    # Open passages between touching circulation pieces: hall, corridors and stairs
    # form one connected network.
    for a, b in itertools.combinations(circulacion, 2):
        tramo = _tramo_compartido(a, b)
        if tramo and tramo[3] - tramo[2] >= PASO_TRAMO_MINIMO - EPSILON:
            agregar(tramo, tramo[3] - tramo[2] - 2 * MARGEN_ABERTURA, "paso")

    # Each room gets one door: onto circulation if it touches it; otherwise onto a
    # room that is already reachable, repeating until no more rooms can be joined.
    # A narrow shared wall is only used when a wider one does not exist.
    sin_acceso = list(recintos)
    con_acceso: list[dict[str, Any]] = []
    for minimo in (TRAMO_MINIMO_ABERTURA, TRAMO_MINIMO_PUERTA):
        cambio = True
        while cambio and sin_acceso:
            cambio = False
            for recinto in list(sin_acceso):
                tramo = mejor_tramo(recinto, pasos, minimo) or mejor_tramo(recinto, con_acceso, minimo)
                if tramo:
                    agregar(tramo, min(PUERTA_ANCHO, tramo[3] - tramo[2] - 2 * MARGEN_ABERTURA), "puerta")
                    sin_acceso.remove(recinto)
                    con_acceso.append(recinto)
                    cambio = True

    # Main entrance on the ground floor: on an exterior wall of the hall, a corridor
    # or a social room, the stretch nearest the street; circulation first, then a
    # street-facing wall. On a side wall the door goes at the street end.
    if planta == 1:
        largo_minimo = PUERTA_PRINCIPAL_ANCHO + 2 * MARGEN_ABERTURA
        candidatos = []
        for elemento in pasos + [r for r in recintos if r["zona"] == "social"]:
            otros = [e for e in espacios if e is not elemento]
            for orientacion, linea, inicio, fin in _tramos_exteriores(elemento, otros):
                if fin - inicio < largo_minimo - EPSILON:
                    continue
                cercania = linea if orientacion == "horizontal" else inicio
                clave = (round(cercania, 2), not elemento.get("es_circulacion"), orientacion != "horizontal")
                candidatos.append((clave, orientacion, linea, inicio, fin))
        if candidatos:
            _, orientacion, linea, inicio, fin = min(candidatos)
            if orientacion == "vertical":
                fin = inicio + largo_minimo
            puertas.append({
                **_abertura(planta, orientacion, linea, inicio, fin, PUERTA_PRINCIPAL_ANCHO),
                "principal": True,
                "tipo": "puerta",
            })

    # Windows on every exterior wall stretch long enough to hold one.
    ventanas: list[dict[str, Any]] = []
    for recinto in recintos:
        otros = [e for e in espacios if e is not recinto]
        for orientacion, linea, inicio, fin in _tramos_exteriores(recinto, otros):
            largo = fin - inicio
            if largo < TRAMO_MINIMO_ABERTURA:
                continue
            ancho = min(0.6 if es_bano(recinto["tipo"]) else 1.5, largo * 0.5)
            ventanas.append(_abertura(planta, orientacion, linea, inicio, fin, ancho))
    return puertas, ventanas


def recalcular_aberturas(espacios: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Doors (shared walls and main entrance) and windows (exterior walls) for every floor."""
    puertas: list[dict[str, Any]] = []
    ventanas: list[dict[str, Any]] = []
    for planta in sorted({int(e.get("planta", 1)) for e in espacios}):
        de_planta = [e for e in espacios if int(e.get("planta", 1)) == planta]
        puertas_planta, ventanas_planta = _aberturas_planta(de_planta, planta)
        puertas.extend(puertas_planta)
        ventanas.extend(ventanas_planta)
    return puertas, ventanas


# --- Access ---------------------------------------------------------------------------


def _lados_abertura(abertura: dict[str, Any], espacios: list[dict[str, Any]]) -> tuple[str, str]:
    """Ids of the spaces on each side of an opening (EXTERIOR when there is none)."""
    if abertura["orientacion"] == "horizontal":
        medio = abertura["x"] + abertura["ancho"] / 2
        puntos = ((medio, abertura["y"] - 0.05), (medio, abertura["y"] + 0.05))
    else:
        medio = abertura["y"] + abertura["ancho"] / 2
        puntos = ((abertura["x"] - 0.05, medio), (abertura["x"] + 0.05, medio))
    de_planta = [e for e in espacios if int(e.get("planta", 1)) == int(abertura["planta"])]
    lados = [
        next(
            (e["id"] for e in de_planta if e["x"] < x < e["x"] + e["ancho"] and e["y"] < y < e["y"] + e["alto"]),
            EXTERIOR,
        )
        for x, y in puntos
    ]
    return lados[0], lados[1]


def _grafo_accesos(espacios: list[dict[str, Any]], puertas: list[dict[str, Any]]) -> dict[str, set[str]]:
    """Which spaces connect to which: through doors and passages, the main door from
    the street, and the stairs between consecutive floors."""
    vecinos: dict[str, set[str]] = {e["id"]: set() for e in espacios}
    vecinos[EXTERIOR] = set()
    for puerta in puertas:
        a, b = _lados_abertura(puerta, espacios)
        if a == b or (EXTERIOR in (a, b) and not puerta.get("principal")):
            continue
        vecinos[a].add(b)
        vecinos[b].add(a)
    escaleras = sorted((e for e in espacios if e.get("tipo") == "Escalera"), key=lambda e: int(e["planta"]))
    for abajo, arriba in zip(escaleras, escaleras[1:]):
        vecinos[abajo["id"]].add(arriba["id"])
        vecinos[arriba["id"]].add(abajo["id"])
    return vecinos


def _alcanzados(vecinos: dict[str, set[str]], inicio: str) -> set[str]:
    vistos, pendientes = {inicio}, [inicio]
    while pendientes:
        for siguiente in vecinos[pendientes.pop()] - vistos:
            vistos.add(siguiente)
            pendientes.append(siguiente)
    return vistos


def validar_accesos(espacios: list[dict[str, Any]], puertas: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Conflicts when a space cannot be reached from the main door through the doors,
    passages and stairs, or when there is no main door. Empty when every space is
    reachable. The controller runs it before storing any version."""
    if not any(puerta.get("principal") for puerta in puertas):
        return [{"tipo": "SIN_ENTRADA", "mensaje": "La distribución no tiene puerta principal."}]
    alcanzados = _alcanzados(_grafo_accesos(espacios, puertas), EXTERIOR)
    return [
        {
            "tipo": "SIN_ACCESO", "espacio_id": e["id"], "nombre": e.get("nombre", e["id"]),
            "mensaje": f"'{e.get('nombre', e['id'])}' (planta {int(e.get('planta', 1))}) no tiene acceso desde la entrada.",
        }
        for e in espacios
        if e["id"] not in alcanzados
    ]


# --- Validation and balance ---------------------------------------------------------


def validar_geometria(
    espacios: list[dict[str, Any]],
    frente: float,
    fondo: float,
    retiro: float,
) -> list[dict[str, Any]]:
    """Conflicts in a layout: rooms outside the setbacks, narrower than
    ANCHO_MINIMO_HABITABLE, or overlapping another room on the same floor
    (tolerance EPSILON). Empty when it is valid."""
    conflictos: list[dict[str, Any]] = []
    for espacio in espacios:
        x, y, ancho, alto = float(espacio["x"]), float(espacio["y"]), float(espacio["ancho"]), float(espacio["alto"])
        nombre = espacio.get("nombre", espacio["id"])
        minimo = 0.4 if espacio.get("es_circulacion") else ANCHO_MINIMO_HABITABLE
        if min(ancho, alto) < minimo - EPSILON:
            conflictos.append({
                "tipo": "DIMENSION_INVALIDA", "espacio_id": espacio["id"], "nombre": nombre,
                "mensaje": (
                    f"'{nombre}' tiene dimensiones demasiado pequeñas ({ancho:.2f} × {alto:.2f} m); "
                    f"su lado menor debe medir al menos {minimo:.2f} m."
                ),
            })
        if (
            x < retiro - EPSILON or y < retiro - EPSILON
            or x + ancho > frente - retiro + EPSILON or y + alto > fondo - retiro + EPSILON
        ):
            conflictos.append({
                "tipo": "FUERA_DE_LIMITES", "espacio_id": espacio["id"], "nombre": nombre,
                "mensaje": f"'{nombre}' excede el límite construible del terreno (retiro {retiro:.2f} m).",
            })
    for i, a in enumerate(espacios):
        for b in espacios[i + 1:]:
            if int(a.get("planta", 1)) != int(b.get("planta", 1)):
                continue
            traslape_x = min(a["x"] + a["ancho"], b["x"] + b["ancho"]) - max(a["x"], b["x"])
            traslape_y = min(a["y"] + a["alto"], b["y"] + b["alto"]) - max(a["y"], b["y"])
            if traslape_x > EPSILON and traslape_y > EPSILON:
                conflictos.append({
                    "tipo": "SOLAPE", "espacio_id": a["id"], "otro_espacio_id": b["id"],
                    "nombre": a.get("nombre", a["id"]), "otro_nombre": b.get("nombre", b["id"]),
                    "mensaje": (
                        f"Colisión detectada entre '{a.get('nombre', a['id'])}' y "
                        f"'{b.get('nombre', b['id'])}' en planta {int(a.get('planta', 1))}."
                    ),
                })
    return conflictos


def calcular_balance_areas(espacios: list[dict[str, Any]]) -> dict[str, Any]:
    """Requested vs obtained area per placed room, plus the totals."""
    detalle = []
    total_solicitada = total_obtenida = total_circulacion = 0.0
    for espacio in espacios:
        area_obtenida = _r2(float(espacio["ancho"]) * float(espacio["alto"]))
        if espacio.get("es_circulacion"):
            total_circulacion += area_obtenida
            continue
        area_solicitada = _r2(float(espacio.get("area_solicitada", 0.0)))
        total_solicitada += area_solicitada
        total_obtenida += area_obtenida
        detalle.append({
            "id": espacio["id"],
            "nombre": espacio["nombre"],
            "zona": espacio["zona"],
            "planta": int(espacio.get("planta", 1)),
            "area_solicitada": area_solicitada,
            "area_obtenida": area_obtenida,
            "diferencia": _r2(area_obtenida - area_solicitada),
        })
    return {
        "total_solicitada": _r2(total_solicitada),
        "total_obtenida": _r2(total_obtenida),
        "total_circulacion": _r2(total_circulacion),
        "total_construida": _r2(total_obtenida + total_circulacion),
        "diferencia_total": _r2(total_obtenida - total_solicitada),
        "detalle": detalle,
    }


# --- Manual edits and comparison (US-06) --------------------------------------------


def _se_movio(antes: dict[str, Any], despues: dict[str, Any]) -> bool:
    return int(antes.get("planta", 1)) != int(despues.get("planta", 1)) or any(
        abs(float(antes[campo]) - float(despues[campo])) > EPSILON for campo in ("x", "y", "ancho", "alto")
    )


def aplicar_edicion(
    geometria: dict[str, Any],
    cambios: list[dict[str, Any]],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Apply manual moves and resizes to a stored layout: (new geometry, conflicts).

    Each change carries ``id``, ``x``, ``y``, ``ancho``, ``alto`` and ``planta`` of a
    space of ``geometria``; spaces without a change keep their place. The hall,
    corridors and stairs stay fixed (the stairs line up across floors), so moving
    one is a CIRCULACION_FIJA conflict. The result is checked like a generated
    layout: inside the setbacks and the buildable rectangle, no overlaps with other
    rooms or with the parking bays, no room narrower than ANCHO_MINIMO_HABITABLE,
    and every space reachable from the main door once the doors are recomputed.
    When the conflicts list is empty, the geometry carries the new doors, windows,
    expansion reserve and area balance.
    """
    por_id = {cambio["id"]: cambio for cambio in cambios}
    conflictos: list[dict[str, Any]] = []
    espacios: list[dict[str, Any]] = []
    for base in geometria["espacios"]:
        cambio = por_id.get(base["id"])
        if cambio is None or not _se_movio(base, cambio):
            espacios.append(dict(base))
            continue
        if base.get("es_circulacion"):
            conflictos.append({
                "tipo": "CIRCULACION_FIJA", "espacio_id": base["id"], "nombre": base["nombre"],
                "mensaje": (
                    f"'{base['nombre']}' es circulación y no se puede mover ni redimensionar: "
                    "el vestíbulo, los pasillos y la escalera quedan fijos."
                ),
            })
            espacios.append(dict(base))
            continue
        ancho, alto = _r2(float(cambio["ancho"])), _r2(float(cambio["alto"]))
        espacios.append({
            **base,
            "x": _r2(float(cambio["x"])), "y": _r2(float(cambio["y"])),
            "ancho": ancho, "alto": alto,
            "planta": int(cambio.get("planta", base.get("planta", 1))),
            "area_obtenida": _r2(ancho * alto),
        })

    conflictos += validar_distribucion(geometria, espacios)
    nueva = copy.deepcopy(geometria)
    nueva["espacios"] = espacios
    if conflictos:
        return nueva, conflictos

    puertas, ventanas = recalcular_aberturas(espacios)
    conflictos = validar_accesos(espacios, puertas)
    nueva["puertas"], nueva["ventanas"] = puertas, ventanas
    nueva["balance_areas"] = calcular_balance_areas(espacios)
    advertencias = [a for a in nueva.get("advertencias", []) if a != AVISO_SIN_AMPLIACION]
    if nueva.get("ampliacion"):
        terreno = geometria["terreno"]
        construible = {
            "origen_x": terreno["origen_x"], "origen_y": terreno["origen_y"],
            "ancho": terreno["ancho_construible"], "fondo": terreno["fondo_construible"],
        }
        nueva["zona_ampliacion"] = _zona_ampliacion(
            [e for e in espacios if int(e.get("planta", 1)) == 1],
            [b for b in geometria.get("estacionamientos_geom") or [] if int(b.get("planta", 1)) == 1],
            construible,
        )
        if nueva["zona_ampliacion"] is None:
            advertencias.append(AVISO_SIN_AMPLIACION)
    nueva["advertencias"] = advertencias
    return nueva, conflictos


def validar_distribucion(geometria: dict[str, Any], espacios: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Validate room dimensions, buildable limits and collisions, including parking."""
    terreno = geometria["terreno"]
    conflictos = validar_geometria(espacios, terreno["frente"], terreno["fondo"], terreno["retiro"])
    # An irregular plot builds on a rectangle smaller than the setbacks allow.
    x0, y0 = float(terreno["origen_x"]), float(terreno["origen_y"])
    x1, y1 = x0 + float(terreno["ancho_construible"]), y0 + float(terreno["fondo_construible"])
    fuera = {c["espacio_id"] for c in conflictos if c["tipo"] == "FUERA_DE_LIMITES"}
    bahias = geometria.get("estacionamientos_geom") or []
    for espacio in espacios:
        nombre = espacio["nombre"]
        if espacio["id"] not in fuera and (
            espacio["x"] < x0 - EPSILON or espacio["y"] < y0 - EPSILON
            or espacio["x"] + espacio["ancho"] > x1 + EPSILON or espacio["y"] + espacio["alto"] > y1 + EPSILON
        ):
            conflictos.append({
                "tipo": "FUERA_DE_LIMITES", "espacio_id": espacio["id"], "nombre": nombre,
                "mensaje": f"'{nombre}' excede el área construible del terreno.",
            })
        for bahia in bahias:
            if int(espacio.get("planta", 1)) != int(bahia.get("planta", 1)):
                continue
            traslape_x = min(espacio["x"] + espacio["ancho"], bahia["x"] + bahia["ancho"]) - max(espacio["x"], bahia["x"])
            traslape_y = min(espacio["y"] + espacio["alto"], bahia["y"] + bahia["alto"]) - max(espacio["y"], bahia["y"])
            if traslape_x > EPSILON and traslape_y > EPSILON:
                conflictos.append({
                    "tipo": "SOLAPE", "espacio_id": espacio["id"], "nombre": nombre,
                    "otro_nombre": bahia["etiqueta"],
                    "mensaje": f"Colisión detectada entre '{nombre}' y '{bahia['etiqueta']}' en planta 1.",
                })

    return conflictos


def _area_m2(valor: float | None) -> str:
    return "—" if valor is None else f"{valor:.2f} m²"


def comparar_versiones_geometria(v1: dict[str, Any], v2: dict[str, Any]) -> dict[str, Any]:
    """Room-by-room differences between two stored versions, ``v1`` → ``v2``.

    Rooms are matched by ``id`` (stable across versions of one project). Each change
    has nombre, planta, area_v1, area_v2 (None when the room is missing from that
    version), delta_area and desplazamiento_m (distance between the room centers).
    """
    def recintos(version: dict[str, Any]) -> dict[str, dict[str, Any]]:
        return {e["id"]: e for e in version["geometria"]["espacios"] if not e.get("es_circulacion")}

    def centro(espacio: dict[str, Any]) -> tuple[float, float]:
        return espacio["x"] + espacio["ancho"] / 2, espacio["y"] + espacio["alto"] / 2

    antes, despues = recintos(v1), recintos(v2)
    orden = list(antes) + [i for i in despues if i not in antes]
    cambios = []
    for espacio_id in orden:
        a, b = antes.get(espacio_id), despues.get(espacio_id)
        area_v1 = _r2(a["ancho"] * a["alto"]) if a else None
        area_v2 = _r2(b["ancho"] * b["alto"]) if b else None
        desplazamiento = None
        if a and b:
            (ax, ay), (bx, by) = centro(a), centro(b)
            desplazamiento = _r2(math.hypot(bx - ax, by - ay))
        referencia = b or a
        cambios.append({
            "id": espacio_id,
            "nombre": referencia["nombre"],
            "planta": int(referencia.get("planta", 1)),
            "planta_v1": int(a.get("planta", 1)) if a else None,
            "area_v1": area_v1,
            "area_v2": area_v2,
            "delta_area": _r2((area_v2 or 0.0) - (area_v1 or 0.0)),
            "desplazamiento_m": desplazamiento,
        })

    total_v1 = _r2(sum(c["area_v1"] or 0.0 for c in cambios))
    total_v2 = _r2(sum(c["area_v2"] or 0.0 for c in cambios))
    diferencia = _r2(total_v2 - total_v1)
    modificados = [
        c for c in cambios
        if c["area_v1"] is None or c["area_v2"] is None or abs(c["delta_area"]) > EPSILON
        or (c["desplazamiento_m"] or 0.0) > EPSILON or c["planta_v1"] != c["planta"]
    ]
    codigo_1, codigo_2 = v1.get("codigo_version", "V1"), v2.get("codigo_version", "V2")
    if modificados:
        detalle = "; ".join(
            f"{c['nombre']} {_area_m2(c['area_v1'])} → {_area_m2(c['area_v2'])}"
            + (f", se movió {c['desplazamiento_m']:.2f} m" if (c["desplazamiento_m"] or 0.0) > EPSILON else "")
            for c in modificados
        )
        resumen = (
            f"{codigo_2} frente a {codigo_1}: {len(modificados)} de {len(cambios)} recintos cambian "
            f"({detalle}). Área de recintos {total_v1:.2f} → {total_v2:.2f} m² ({diferencia:+.2f} m²)."
        )
    else:
        resumen = f"{codigo_2} y {codigo_1} tienen los mismos recintos con las mismas medidas y posiciones."
    return {
        "version_1": {"version_id": v1.get("version_id"), "codigo_version": codigo_1, "area_obtenida": total_v1},
        "version_2": {"version_id": v2.get("version_id"), "codigo_version": codigo_2, "area_obtenida": total_v2},
        "diferencia_area_total": diferencia,
        "cambios": cambios,
        "recintos_modificados": len(modificados),
        "resumen": resumen,
    }


# --- Entry point --------------------------------------------------------------------


def generar_geometria_2d(
    terreno: dict[str, Any],
    espacios: list[dict[str, Any]],
    preferencias: dict[str, Any],
    variante: int = 0,
) -> dict[str, Any]:
    """Lay out every requested room inside the plot's buildable area.

    ``terreno`` needs frente, fondo, area_total, retiro and orientacion. Each space
    needs espacio_id, tipo, zona, cantidad, area_deseada and planta_preferida.
    ``preferencias`` needs numero_plantas, and may carry estacionamientos,
    ampliacion and estilo. Raises LayoutImposible when no layout fits.
    """
    frente, fondo = float(terreno["frente"]), float(terreno["fondo"])
    area_total, retiro = float(terreno["area_total"]), float(terreno["retiro"])
    numero_plantas = max(1, min(3, int(preferencias.get("numero_plantas") or 1)))
    estacionamientos = int(preferencias.get("estacionamientos") or 0)
    ampliacion = bool(preferencias.get("ampliacion"))
    variante = int(variante) % NUMERO_VARIANTES
    orden_zonas = _ORDENES_ZONAS[(variante >> 1) & 1]
    advertencias: list[str] = []

    construible = rectangulo_construible(frente, fondo, area_total, retiro)
    ancho_util = construible["ancho"] - ANCHO_CIRCULACION
    if ancho_util < ANCHO_MINIMO_UTIL:
        raise LayoutImposible(
            "El frente construible del terreno es demasiado angosto para distribuir los espacios."
        )
    con_escalera = numero_plantas > 1
    if con_escalera and construible["fondo"] < LARGO_ESCALERA:
        raise LayoutImposible("El fondo construible del terreno no alcanza para la escalera.")

    # Parking bays requested in the preferences, unless a garage is already a room.
    plazas = 0 if any(es_cochera(e["tipo"]) for e in espacios) else estacionamientos
    if plazas:
        por_fila = int(ancho_util // PLAZA_ANCHO)
        filas_posibles = int(construible["fondo"] * FRACCION_MAXIMA_ESTACIONAMIENTO // PLAZA_FONDO)
        cabe = min(plazas, por_fila * filas_posibles)
        if cabe < plazas:
            advertencias.append(
                f"Solo caben {cabe} de {plazas} estacionamientos frente a la vivienda."
            )
        plazas = cabe
    # A side column of bays is an alternative when the bays fit in it and leave the
    # rooms enough width; planta 1 keeps whichever option shrinks the rooms less.
    lateral_posible = (
        0 < plazas
        and plazas * PLAZA_FONDO <= construible["fondo"] * FRACCION_MAXIMA_ESTACIONAMIENTO * 2
        and ancho_util - PLAZA_ANCHO >= ANCHO_MINIMO_UTIL
    )

    unidades = _expandir(espacios, numero_plantas)
    elementos: list[dict[str, Any]] = []
    bahias: list[dict[str, Any]] = []
    factores: list[float] = []
    for planta in range(1, numero_plantas + 1):
        de_planta = [unidad for unidad in unidades if unidad["planta"] == planta]
        if not de_planta and planta > 1:
            advertencias.append(f"La planta {planta} no tiene espacios asignados; solo incluye la escalera.")
        opciones = [False, True] if planta == 1 and lateral_posible else [False]
        resultado = None
        for lateral in opciones:
            try:
                intento = _distribuir_planta(
                    de_planta, planta, construible, con_escalera, orden_zonas,
                    plazas if planta == 1 else 0, lateral,
                )
            except LayoutImposible:
                if lateral and resultado is not None:
                    continue
                if not lateral and len(opciones) > 1:
                    continue
                raise
            if resultado is None or _preferencia_planta(intento) > _preferencia_planta(resultado):
                resultado = intento
        elementos_planta, bahias_planta, factor, problemas = resultado
        if problemas:
            raise LayoutImposible(
                f"No se pudo distribuir la planta {planta} con acceso a todos sus espacios "
                f"({', '.join(problemas)}): el área construible no alcanza para esos espacios y sus "
                "circulaciones. Reduzca los espacios, páselos a otra planta o amplíe el terreno."
            )
        elementos.extend(elementos_planta)
        bahias.extend(bahias_planta)
        factores.append(factor)

    if variante & 1:
        _espejar(elementos, construible)
        _espejar(bahias, construible)

    factor_escala = max(0.0001, round(min(factores), 4))
    if factor_escala < 1:
        advertencias.append(
            "Los espacios solicitados no caben completos con sus circulaciones: en la planta más "
            f"ajustada se redujeron un {1 - factor_escala:.0%} y quedaron al {factor_escala:.0%} del "
            "área solicitada. Revise el balance o ajuste los espacios."
        )

    zona_ampliacion = None
    if ampliacion:
        zona_ampliacion = _zona_ampliacion([e for e in elementos if e["planta"] == 1], bahias, construible)
        if zona_ampliacion is None:
            advertencias.append(AVISO_SIN_AMPLIACION)

    puertas, ventanas = recalcular_aberturas(elementos)
    sin_acceso = validar_accesos(elementos, puertas)
    if sin_acceso:
        raise LayoutImposible(
            "No se pudo dar acceso desde la entrada a todos los espacios: "
            + " ".join(conflicto["mensaje"] for conflicto in sin_acceso)
        )
    area_construible_planta = round(
        TerrenoController.calcular_area_construible(frente, fondo, area_total, retiro), 2
    )
    return {
        "terreno": {
            "frente": frente,
            "fondo": fondo,
            "retiro": retiro,
            "orientacion": terreno.get("orientacion"),
            "area_total": area_total,
            "area_construible_planta": area_construible_planta,
            "area_construible_total": round(area_construible_planta * numero_plantas, 2),
            "origen_x": construible["origen_x"],
            "origen_y": construible["origen_y"],
            "ancho_construible": construible["ancho"],
            "fondo_construible": construible["fondo"],
        },
        "numero_plantas": numero_plantas,
        "variante": variante,
        "estilo": preferencias.get("estilo"),
        "estacionamientos": estacionamientos,
        "ampliacion": ampliacion,
        "zona_ampliacion": zona_ampliacion,
        "estacionamientos_geom": bahias,
        "espacios": elementos,
        "puertas": puertas,
        "ventanas": ventanas,
        "factor_escala": factor_escala,
        "advertencias": advertencias,
        "balance_areas": calcular_balance_areas(elementos),
    }
