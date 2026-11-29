"""Motor geométrico 2D para generación conceptual de distribuciones residenciales.

Implementa particionamiento espacial zonificado (social, servicio, privada) con
circulaciones internas, escaleras alineadas verticalmente en multi-planta,
zona de ampliación futura, estacionamientos, puertas, ventanas, comparador de
versiones y validación estricta de colisiones y retiros de linderos.
"""

from __future__ import annotations

import math
from typing import Any

EPSILON = 1e-3


def _squarify_partition(
    items: list[dict[str, Any]],
    x: float,
    y: float,
    w: float,
    h: float,
) -> list[dict[str, Any]]:
    """Divide recursivamente el rectángulo (x, y, w, h) en sub-rectángulos sin solapes.

    Ordena por área descendente antes de biparticionar a lo largo del eje más largo
    para obtener proporciones arquitectónicas equilibradas.
    """
    if not items:
        return []
    if len(items) == 1:
        item = dict(items[0])
        rx = round(x, 2)
        ry = round(y, 2)
        rw = round(w, 2)
        rh = round(h, 2)
        item.update(
            {
                "x": rx,
                "y": ry,
                "ancho": rw,
                "alto": rh,
                "area_obtenida": round(rw * rh, 2),
            }
        )
        return [item]

    ordenados = sorted(items, key=lambda it: float(it["peso_area"]), reverse=True)
    total = sum(max(0.5, float(i["peso_area"])) for i in ordenados)
    mitad = total / 2.0
    acum = 0.0
    corte = 1
    for idx, it in enumerate(ordenados):
        acum += max(0.5, float(it["peso_area"]))
        if acum >= mitad and idx < len(ordenados) - 1:
            corte = idx + 1
            break

    grupo_a = ordenados[:corte]
    grupo_b = ordenados[corte:]
    peso_a = sum(max(0.5, float(i["peso_area"])) for i in grupo_a)
    ratio_a = peso_a / total

    if w >= h:
        w_a = round(w * ratio_a, 2)
        w_b = round(w - w_a, 2)
        return _squarify_partition(grupo_a, x, y, w_a, h) + _squarify_partition(
            grupo_b, round(x + w_a, 2), y, w_b, h
        )
    else:
        h_a = round(h * ratio_a, 2)
        h_b = round(h - h_a, 2)
        return _squarify_partition(grupo_a, x, y, w, h_a) + _squarify_partition(
            grupo_b, x, round(y + h_a, 2), w, h_b
        )


def _expandir_espacios(
    espacios_requeridos: list[dict[str, Any]],
    numero_plantas: int,
) -> dict[int, list[dict[str, Any]]]:
    """Expande cantidades de espacios y los asigna a su planta correspondiente."""
    por_planta: dict[int, list[dict[str, Any]]] = {p: [] for p in range(1, numero_plantas + 1)}

    for esp in espacios_requeridos:
        cant = int(esp["cantidad"])
        planta_pref = int(esp.get("planta_preferida") or 1)
        planta_pref = max(1, min(numero_plantas, planta_pref))
        for idx in range(1, cant + 1):
            etiqueta = esp["tipo"] if cant == 1 else f"{esp['tipo']} {idx}"
            por_planta[planta_pref].append(
                {
                    "id": f"r-{esp['id'][:8]}-{idx}",
                    "espacio_requerido_id": esp["id"],
                    "nombre": etiqueta,
                    "tipo": esp["tipo"],
                    "zona": esp["zona"],
                    "planta": planta_pref,
                    "area_solicitada": round(float(esp["area_deseada"]), 2),
                    "peso_area": max(1.0, float(esp["area_deseada"])),
                    "es_circulacion": False,
                }
            )

    # Si alguna planta superior quedó vacía cuando numero_plantas >= 2, reubicar privados
    if numero_plantas >= 2:
        for p in range(2, numero_plantas + 1):
            if not por_planta[p]:
                candidatos = [r for r in por_planta[1] if r["zona"] == "privada"]
                if len(candidatos) > 1 or (len(candidatos) == 1 and len(por_planta[1]) > 2):
                    mover = candidatos[-1]
                    por_planta[1].remove(mover)
                    mover["planta"] = p
                    por_planta[p].append(mover)

    return por_planta


def _detectar_aberturas_planta(
    espacios_planta: list[dict[str, Any]],
    planta: int,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Genera puertas interiores/principales y ventanas exteriores coherentes para una planta."""
    if not espacios_planta:
        return [], []

    bx0 = min(float(r["x"]) for r in espacios_planta)
    by0 = min(float(r["y"]) for r in espacios_planta)
    bx1 = max(float(r["x"]) + float(r["ancho"]) for r in espacios_planta)
    by1 = max(float(r["y"]) + float(r["alto"]) for r in espacios_planta)

    puertas: list[dict[str, Any]] = []
    ventanas: list[dict[str, Any]] = []
    tol = 0.08
    puerta_principal_colocada = False

    # Puertas en muros compartidos entre habitaciones y/o pasillo
    for i in range(len(espacios_planta)):
        a = espacios_planta[i]
        for j in range(i + 1, len(espacios_planta)):
            b = espacios_planta[j]
            involucra_circ = a.get("es_circulacion") or b.get("es_circulacion")
            if not involucra_circ and a["zona"] == "privada" and b["zona"] == "privada":
                continue

            # Muro vertical compartido
            ax1, ay1 = float(a["x"]), float(a["y"])
            ax2, ay2 = ax1 + float(a["ancho"]), ay1 + float(a["alto"])
            bx_1, by_1 = float(b["x"]), float(b["y"])
            bx_2, by_2 = bx_1 + float(b["ancho"]), by_1 + float(b["alto"])

            if abs(ax2 - bx_1) <= tol or abs(bx_2 - ax1) <= tol:
                wall_x = ax2 if abs(ax2 - bx_1) <= tol else ax1
                y_ini = max(ay1, by_1)
                y_fin = min(ay2, by_2)
                if y_fin - y_ini >= 1.05:
                    ancho_p = min(0.9, round((y_fin - y_ini) * 0.45, 2))
                    ym = round((y_ini + y_fin) / 2.0, 2)
                    puertas.append(
                        {
                            "planta": planta,
                            "x": round(wall_x, 2),
                            "y": round(ym - ancho_p / 2.0, 2),
                            "ancho": ancho_p,
                            "orientacion": "vertical",
                            "principal": False,
                        }
                    )
            elif abs(ay2 - by_1) <= tol or abs(by_2 - ay1) <= tol:
                wall_y = ay2 if abs(ay2 - by_1) <= tol else ay1
                x_ini = max(ax1, bx_1)
                x_fin = min(ax2, bx_2)
                if x_fin - x_ini >= 1.05:
                    ancho_p = min(0.9, round((x_fin - x_ini) * 0.45, 2))
                    xm = round((x_ini + x_fin) / 2.0, 2)
                    puertas.append(
                        {
                            "planta": planta,
                            "x": round(xm - ancho_p / 2.0, 2),
                            "y": round(wall_y, 2),
                            "ancho": ancho_p,
                            "orientacion": "horizontal",
                            "principal": False,
                        }
                    )

    # Ventanas exteriores y puerta principal en fachada frontal (y == by0)
    for r in espacios_planta:
        if r.get("es_circulacion"):
            continue
        rx, ry, rw, rh = float(r["x"]), float(r["y"]), float(r["ancho"]), float(r["alto"])
        if abs(ry - by0) <= tol and rw >= 1.5:
            if planta == 1 and not puerta_principal_colocada and r["zona"] in ("social", "servicio"):
                puerta_principal_colocada = True
                ancho_p = min(1.0, round(rw * 0.35, 2))
                puertas.append(
                    {
                        "planta": planta,
                        "x": round(rx + (rw - ancho_p) / 2.0, 2),
                        "y": round(by0, 2),
                        "ancho": ancho_p,
                        "orientacion": "horizontal",
                        "principal": True,
                    }
                )
            else:
                ancho_v = min(1.6, round(rw * 0.45, 2))
                ventanas.append(
                    {
                        "planta": planta,
                        "x": round(rx + (rw - ancho_v) / 2.0, 2),
                        "y": round(by0, 2),
                        "ancho": ancho_v,
                        "orientacion": "horizontal",
                    }
                )
        if abs((ry + rh) - by1) <= tol and rw >= 1.5:
            ancho_v = min(1.6, round(rw * 0.45, 2))
            ventanas.append(
                {
                    "planta": planta,
                    "x": round(rx + (rw - ancho_v) / 2.0, 2),
                    "y": round(by1, 2),
                    "ancho": ancho_v,
                    "orientacion": "horizontal",
                }
            )
        if abs(rx - bx0) <= tol and rh >= 1.5:
            ancho_v = min(1.5, round(rh * 0.4, 2))
            ventanas.append(
                {
                    "planta": planta,
                    "x": round(bx0, 2),
                    "y": round(ry + (rh - ancho_v) / 2.0, 2),
                    "ancho": ancho_v,
                    "orientacion": "vertical",
                }
            )
        if abs((rx + rw) - bx1) <= tol and rh >= 1.5:
            ancho_v = min(1.5, round(rh * 0.4, 2))
            ventanas.append(
                {
                    "planta": planta,
                    "x": round(bx1, 2),
                    "y": round(ry + (rh - ancho_v) / 2.0, 2),
                    "ancho": ancho_v,
                    "orientacion": "vertical",
                }
            )

    return puertas, ventanas


def recalcular_aberturas(espacios: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Recalcula puertas y ventanas para todas las plantas a partir de recintos actuales."""
    plantas = sorted({int(e.get("planta", 1)) for e in espacios})
    todas_puertas: list[dict[str, Any]] = []
    todas_ventanas: list[dict[str, Any]] = []
    for p in plantas:
        de_planta = [e for e in espacios if int(e.get("planta", 1)) == p]
        puertas, ventanas = _detectar_aberturas_planta(de_planta, p)
        todas_puertas.extend(puertas)
        todas_ventanas.extend(ventanas)
    return todas_puertas, todas_ventanas


def _generar_planta(
    espacios_planta: list[dict[str, Any]],
    frente: float,
    fondo: float,
    retiro: float,
    planta: int,
    variante: int,
    escalera_box: dict[str, float] | None = None,
) -> tuple[list[dict[str, Any]], dict[str, float]]:
    """Ubica los espacios de una planta dentro del rectángulo construible sin solapes."""
    if not espacios_planta and not escalera_box:
        return [], {"x": retiro, "y": retiro, "ancho": 0.0, "alto": 0.0}

    bx0 = round(retiro, 2)
    by0 = round(retiro, 2)
    max_w = round(frente - 2.0 * retiro, 2)
    max_h = round(fondo - 2.0 * retiro, 2)

    area_solicitada = sum(float(r["area_solicitada"]) for r in espacios_planta)
    area_max = max_w * max_h

    # Si hay escalera alineada verticalmente, reservar su franja lateral para garantizar alineación
    esc_w = escalera_box["ancho"] if escalera_box else 0.0
    avail_w = round(max_w - esc_w, 2)
    avail_area = avail_w * max_h

    usar_pasillo = len(espacios_planta) >= 3 and avail_w >= 4.0 and max_h >= 4.0
    factor_pasillo = 1.10 if usar_pasillo else 1.0
    area_objetivo = min(avail_area, max(area_solicitada * factor_pasillo, avail_area * 0.55))

    escala = math.sqrt(area_objetivo / avail_area) if avail_area > 0 else 1.0
    escala = max(0.45, min(1.0, escala))
    huella_w = round(avail_w * escala, 2)
    huella_h = round(max_h * escala, 2)

    # Si hay escalera fija, alinear la huella justo al costado de la escalera sin colisionar
    if escalera_box:
        ox = round(escalera_box["x"] + escalera_box["ancho"], 2)
        if ox + huella_w > round(frente - retiro, 2):
            huella_w = round(max(1.0, (frente - retiro) - ox), 2)
        oy = round(escalera_box["y"], 2)
        if oy + huella_h > round(fondo - retiro, 2):
            huella_h = round(max(1.0, (fondo - retiro) - oy), 2)
    else:
        ox = round(bx0 + (max_w - huella_w) / 2.0, 2)
        oy = round(by0, 2) if variante % 4 < 2 else round(by0 + (max_h - huella_h) / 2.0, 2)

    social = [r for r in espacios_planta if r["zona"] == "social"]
    servicio = [r for r in espacios_planta if r["zona"] == "servicio"]
    privada = [r for r in espacios_planta if r["zona"] == "privada"]

    modo = variante % 4
    if modo in (1, 3):
        social = list(reversed(social))
        servicio = list(reversed(servicio))
        privada = list(reversed(privada))

    banda_1 = social + servicio if modo % 2 == 0 else servicio + social
    banda_2 = privada

    colocados: list[dict[str, Any]] = []

    if escalera_box:
        colocados.append(
            {
                "id": f"escalera-p{planta}",
                "espacio_requerido_id": None,
                "nombre": "Escalera",
                "tipo": "Escalera",
                "zona": "circulacion",
                "planta": planta,
                "x": escalera_box["x"],
                "y": escalera_box["y"],
                "ancho": escalera_box["ancho"],
                "alto": escalera_box["alto"],
                "area_solicitada": 0.0,
                "area_obtenida": round(escalera_box["ancho"] * escalera_box["alto"], 2),
                "es_circulacion": True,
            }
        )

    if usar_pasillo and banda_1 and banda_2:
        peso_1 = sum(r["peso_area"] for r in banda_1)
        peso_2 = sum(r["peso_area"] for r in banda_2)
        total_p = peso_1 + peso_2

        pasillo_horizontal = modo in (0, 2)
        if pasillo_horizontal:
            ancho_pasillo = round(min(1.25, max(0.9, huella_h * 0.11)), 2)
            disp_h = round(huella_h - ancho_pasillo, 2)
            h1 = round(disp_h * (peso_1 / total_p), 2)
            h2 = round(disp_h - h1, 2)

            if modo == 0:
                colocados.extend(_squarify_partition(banda_1, ox, oy, huella_w, h1))
                pasillo_y = round(oy + h1, 2)
                colocados.append(
                    {
                        "id": f"pasillo-p{planta}",
                        "espacio_requerido_id": None,
                        "nombre": "Pasillo / Circulación",
                        "tipo": "Circulación",
                        "zona": "circulacion",
                        "planta": planta,
                        "x": ox,
                        "y": pasillo_y,
                        "ancho": huella_w,
                        "alto": ancho_pasillo,
                        "area_solicitada": 0.0,
                        "area_obtenida": round(huella_w * ancho_pasillo, 2),
                        "es_circulacion": True,
                    }
                )
                colocados.extend(
                    _squarify_partition(banda_2, ox, round(pasillo_y + ancho_pasillo, 2), huella_w, h2)
                )
            else:
                colocados.extend(_squarify_partition(banda_2, ox, oy, huella_w, h2))
                pasillo_y = round(oy + h2, 2)
                colocados.append(
                    {
                        "id": f"pasillo-p{planta}",
                        "espacio_requerido_id": None,
                        "nombre": "Pasillo / Circulación",
                        "tipo": "Circulación",
                        "zona": "circulacion",
                        "planta": planta,
                        "x": ox,
                        "y": pasillo_y,
                        "ancho": huella_w,
                        "alto": ancho_pasillo,
                        "area_solicitada": 0.0,
                        "area_obtenida": round(huella_w * ancho_pasillo, 2),
                        "es_circulacion": True,
                    }
                )
                colocados.extend(
                    _squarify_partition(banda_1, ox, round(pasillo_y + ancho_pasillo, 2), huella_w, h1)
                )
        else:
            ancho_pasillo = round(min(1.25, max(0.9, huella_w * 0.11)), 2)
            disp_w = round(huella_w - ancho_pasillo, 2)
            w1 = round(disp_w * (peso_1 / total_p), 2)
            w2 = round(disp_w - w1, 2)

            if modo == 1:
                colocados.extend(_squarify_partition(banda_1, ox, oy, w1, huella_h))
                pasillo_x = round(ox + w1, 2)
                colocados.append(
                    {
                        "id": f"pasillo-p{planta}",
                        "espacio_requerido_id": None,
                        "nombre": "Pasillo / Circulación",
                        "tipo": "Circulación",
                        "zona": "circulacion",
                        "planta": planta,
                        "x": pasillo_x,
                        "y": oy,
                        "ancho": ancho_pasillo,
                        "alto": huella_h,
                        "area_solicitada": 0.0,
                        "area_obtenida": round(ancho_pasillo * huella_h, 2),
                        "es_circulacion": True,
                    }
                )
                colocados.extend(
                    _squarify_partition(banda_2, round(pasillo_x + ancho_pasillo, 2), oy, w2, huella_h)
                )
            else:
                colocados.extend(_squarify_partition(banda_2, ox, oy, w2, huella_h))
                pasillo_x = round(ox + w2, 2)
                colocados.append(
                    {
                        "id": f"pasillo-p{planta}",
                        "espacio_requerido_id": None,
                        "nombre": "Pasillo / Circulación",
                        "tipo": "Circulación",
                        "zona": "circulacion",
                        "planta": planta,
                        "x": pasillo_x,
                        "y": oy,
                        "ancho": ancho_pasillo,
                        "alto": huella_h,
                        "area_solicitada": 0.0,
                        "area_obtenida": round(ancho_pasillo * huella_h, 2),
                        "es_circulacion": True,
                    }
                )
                colocados.extend(
                    _squarify_partition(banda_1, round(pasillo_x + ancho_pasillo, 2), oy, w1, huella_h)
                )
    else:
        ordenados = banda_1 + banda_2
        colocados.extend(_squarify_partition(ordenados, ox, oy, huella_w, huella_h))

    bx1 = round(frente - retiro, 2)
    by1 = round(fondo - retiro, 2)
    for r in colocados:
        r.pop("peso_area", None)
        if r["x"] + r["ancho"] > bx1:
            r["ancho"] = round(max(0.5, bx1 - r["x"]), 2)
        if r["y"] + r["alto"] > by1:
            r["alto"] = round(max(0.5, by1 - r["y"]), 2)
        r["area_obtenida"] = round(r["ancho"] * r["alto"], 2)

    huella = {
        "x": min(r["x"] for r in colocados),
        "y": min(r["y"] for r in colocados),
        "x2": max(r["x"] + r["ancho"] for r in colocados),
        "y2": max(r["y"] + r["alto"] for r in colocados),
    }
    return colocados, huella


def _calcular_zona_ampliacion(
    huella_p1: dict[str, float],
    frente: float,
    fondo: float,
    retiro: float,
) -> dict[str, Any] | None:
    """Identifica una reserva libre dentro del área construible para futura ampliación."""
    bx0, by0 = round(retiro, 2), round(retiro, 2)
    bx1, by1 = round(frente - retiro, 2), round(fondo - retiro, 2)

    candidatos = [
        # Franja posterior libre detrás de la huella
        (bx0, round(huella_p1["y2"], 2), round(bx1 - bx0, 2), round(by1 - huella_p1["y2"], 2)),
        # Franja lateral derecha libre
        (round(huella_p1["x2"], 2), by0, round(bx1 - huella_p1["x2"], 2), round(by1 - by0, 2)),
        # Franja lateral izquierda libre
        (bx0, by0, round(huella_p1["x"] - bx0, 2), round(by1 - by0, 2)),
    ]
    mejor = max(candidatos, key=lambda c: c[2] * c[3] if c[2] >= 2.0 and c[3] >= 2.0 else 0.0)
    x, y, w, h = mejor
    if w >= 2.0 and h >= 2.0 and w * h >= 6.0:
        return {
            "x": x,
            "y": y,
            "ancho": w,
            "alto": h,
            "area": round(w * h, 2),
            "etiqueta": "Reserva Ampliación Futura",
        }
    return None


def _calcular_plazas_estacionamiento(
    estacionamientos: int,
    huella_p1: dict[str, float],
    frente: float,
    fondo: float,
    retiro: float,
) -> list[dict[str, Any]]:
    """Calcula bahías visuales de estacionamiento en planta baja sin invadir recintos."""
    if estacionamientos <= 0:
        return []
    bays: list[dict[str, Any]] = []
    # Ubicar preferentemente en la franja posterior o lateral libre, o en retiro frontal si hay espacio
    plaza_w, plaza_h = 2.4, 4.6
    y_libre_post = round(huella_p1["y2"], 2)
    espacio_post = round((fondo - retiro) - y_libre_post, 2)
    x_libre_der = round(huella_p1["x2"], 2)
    espacio_der = round((frente - retiro) - x_libre_der, 2)

    if espacio_post >= 3.2:
        bh = min(plaza_h, round(espacio_post - 0.1, 2))
        max_plazas = min(estacionamientos, max(1, int((frente - 2 * retiro) // 2.3)))
        bw = min(plaza_w, round(((frente - 2 * retiro) - 0.2 * max_plazas) / max_plazas, 2))
        for i in range(max_plazas):
            bays.append(
                {
                    "planta": 1,
                    "x": round(retiro + i * (bw + 0.2), 2),
                    "y": round(y_libre_post + 0.1, 2),
                    "ancho": bw,
                    "alto": bh,
                    "etiqueta": f"Estac. {i + 1}",
                }
            )
    elif espacio_der >= 2.3:
        bw = min(plaza_w, round(espacio_der - 0.1, 2))
        max_plazas = min(estacionamientos, max(1, int((fondo - 2 * retiro) // 4.2)))
        bh = min(plaza_h, round(((fondo - 2 * retiro) - 0.2 * max_plazas) / max_plazas, 2))
        for i in range(max_plazas):
            bays.append(
                {
                    "planta": 1,
                    "x": round(x_libre_der + 0.1, 2),
                    "y": round(retiro + i * (bh + 0.2), 2),
                    "ancho": bw,
                    "alto": bh,
                    "etiqueta": f"Estac. {i + 1}",
                }
            )
    elif retiro >= 2.2:
        bh = round(retiro - 0.15, 2)
        max_plazas = min(estacionamientos, max(1, int(frente // 2.4)))
        bw = min(plaza_w, round((frente - 0.3 * max_plazas) / max_plazas, 2))
        for i in range(max_plazas):
            bays.append(
                {
                    "planta": 1,
                    "x": round(0.15 + i * (bw + 0.25), 2),
                    "y": 0.08,
                    "ancho": bw,
                    "alto": bh,
                    "etiqueta": f"Estac. {i + 1}",
                }
            )
    return bays


def generar_geometria_2d(
    terreno: dict[str, Any],
    espacios_requeridos: list[dict[str, Any]],
    preferencias: dict[str, Any],
    variante: int = 0,
) -> dict[str, Any]:
    """Genera el layout conceptual 2D completo para todas las plantas del proyecto."""
    frente = float(terreno["frente"])
    fondo = float(terreno["fondo"])
    retiro = float(terreno.get("retiro", 1.0))
    orientacion = terreno["orientacion"]
    numero_plantas = int(preferencias.get("numero_plantas", 1))
    estacionamientos = int(preferencias.get("estacionamientos", 0))
    ampliacion = bool(preferencias.get("ampliacion", False))

    por_planta = _expandir_espacios(espacios_requeridos, numero_plantas)

    # Núcleo de escalera alineado verticalmente en edificios de 2 o 3 plantas
    escalera_box: dict[str, float] | None = None
    max_w = round(frente - 2.0 * retiro, 2)
    max_h = round(fondo - 2.0 * retiro, 2)
    if numero_plantas >= 2 and max_w >= 5.0 and max_h >= 4.0:
        esc_w = round(min(2.2, max(1.5, max_w * 0.18)), 2)
        esc_h = round(min(3.4, max(2.4, max_h * 0.24)), 2)
        escalera_box = {
            "x": round(retiro, 2),
            "y": round(retiro, 2),
            "ancho": esc_w,
            "alto": esc_h,
        }

    todos_espacios: list[dict[str, Any]] = []
    huella_p1: dict[str, float] = {"x": retiro, "y": retiro, "x2": retiro, "y2": retiro}

    for planta in range(1, numero_plantas + 1):
        col, huella = _generar_planta(
            por_planta[planta],
            frente,
            fondo,
            retiro,
            planta,
            variante,
            escalera_box=escalera_box,
        )
        if planta == 1:
            huella_p1 = huella
        todos_espacios.extend(col)

    todas_puertas, todas_ventanas = recalcular_aberturas(todos_espacios)
    zona_ampliacion = (
        _calcular_zona_ampliacion(huella_p1, frente, fondo, retiro) if ampliacion else None
    )
    tiene_cochera = any("cochera" in e["tipo"].lower() or "garaje" in e["tipo"].lower() for e in espacios_requeridos)
    estacionamientos_geom = (
        []
        if tiene_cochera
        else _calcular_plazas_estacionamiento(estacionamientos, huella_p1, frente, fondo, retiro)
    )

    area_construible_planta = round(max(0.0, (frente - 2 * retiro) * (fondo - 2 * retiro)), 2)

    geometria = {
        "terreno": {
            "frente": frente,
            "fondo": fondo,
            "retiro": retiro,
            "orientacion": orientacion,
            "area_total": float(terreno["area_total"]),
            "area_construible_planta": area_construible_planta,
            "area_construible_total": round(area_construible_planta * numero_plantas, 2),
        },
        "numero_plantas": numero_plantas,
        "variante": variante,
        "estilo": preferencias.get("estilo", "Moderno"),
        "estacionamientos": estacionamientos,
        "ampliacion": ampliacion,
        "zona_ampliacion": zona_ampliacion,
        "estacionamientos_geom": estacionamientos_geom,
        "espacios": todos_espacios,
        "puertas": todas_puertas,
        "ventanas": todas_ventanas,
    }
    geometria["balance_areas"] = calcular_balance_areas(todos_espacios)
    return geometria


def calcular_balance_areas(espacios_colocados: list[dict[str, Any]]) -> dict[str, Any]:
    """Calcula el balance comparativo entre área solicitada y área obtenida."""
    detalle: list[dict[str, Any]] = []
    total_solicitada = 0.0
    total_obtenida_habitables = 0.0
    total_circulacion = 0.0

    for esp in espacios_colocados:
        area_obt = round(float(esp["ancho"]) * float(esp["alto"]), 2)
        if esp.get("es_circulacion"):
            total_circulacion += area_obt
            continue
        area_sol = round(float(esp.get("area_solicitada", 0.0)), 2)
        total_solicitada += area_sol
        total_obtenida_habitables += area_obt
        detalle.append(
            {
                "id": esp["id"],
                "nombre": esp["nombre"],
                "zona": esp["zona"],
                "planta": int(esp.get("planta", 1)),
                "area_solicitada": area_sol,
                "area_obtenida": area_obt,
                "diferencia": round(area_obt - area_sol, 2),
            }
        )

    return {
        "total_solicitada": round(total_solicitada, 2),
        "total_obtenida": round(total_obtenida_habitables, 2),
        "total_circulacion": round(total_circulacion, 2),
        "total_construida": round(total_obtenida_habitables + total_circulacion, 2),
        "diferencia_total": round(total_obtenida_habitables - total_solicitada, 2),
        "detalle": detalle,
    }


def comparar_versiones_geometria(
    version_a: dict[str, Any],
    version_b: dict[str, Any],
) -> dict[str, Any]:
    """Genera un resumen comparativo recinto por recinto entre dos versiones de layout (US-06)."""
    mapa_a = {
        e["nombre"]: e
        for e in version_a["geometria"].get("espacios", [])
        if not e.get("es_circulacion")
    }
    mapa_b = {
        e["nombre"]: e
        for e in version_b["geometria"].get("espacios", [])
        if not e.get("es_circulacion")
    }
    nombres = sorted(set(mapa_a.keys()) | set(mapa_b.keys()))
    filas = []
    for nombre in nombres:
        ra = mapa_a.get(nombre)
        rb = mapa_b.get(nombre)
        area_a = round(float(ra["area_obtenida"]), 2) if ra else 0.0
        area_b = round(float(rb["area_obtenida"]), 2) if rb else 0.0
        filas.append(
            {
                "nombre": nombre,
                "area_a": area_a,
                "area_b": area_b,
                "delta": round(area_b - area_a, 2),
                "planta_a": int(ra["planta"]) if ra else None,
                "planta_b": int(rb["planta"]) if rb else None,
            }
        )
    return {
        "version_a": {"id": version_a["id"], "numero": version_a["numero"], "area_obtenida": version_a["area_obtenida"]},
        "version_b": {"id": version_b["id"], "numero": version_b["numero"], "area_obtenida": version_b["area_obtenida"]},
        "delta_total": round(float(version_b["area_obtenida"]) - float(version_a["area_obtenida"]), 2),
        "filas": filas,
    }


def validar_geometria(
    espacios: list[dict[str, Any]],
    frente: float,
    fondo: float,
    retiro: float,
) -> list[dict[str, Any]]:
    """Valida que ningún recinto exceda los límites construibles ni se solape con otro."""
    conflictos: list[dict[str, Any]] = []
    min_x = round(retiro, 4)
    min_y = round(retiro, 4)
    max_x = round(frente - retiro, 4)
    max_y = round(fondo - retiro, 4)

    for esp in espacios:
        x = float(esp["x"])
        y = float(esp["y"])
        w = float(esp["ancho"])
        h = float(esp["alto"])
        if w <= 0.4 or h <= 0.4:
            conflictos.append(
                {
                    "tipo": "DIMENSION_INVALIDA",
                    "espacio_id": esp["id"],
                    "nombre": esp.get("nombre", esp["id"]),
                    "mensaje": f"'{esp.get('nombre', esp['id'])}' tiene dimensiones demasiado pequeñas ({w:.2f}×{h:.2f} m).",
                }
            )
        if x < min_x - EPSILON or y < min_y - EPSILON or (x + w) > max_x + EPSILON or (y + h) > max_y + EPSILON:
            conflictos.append(
                {
                    "tipo": "FUERA_DE_LIMITES",
                    "espacio_id": esp["id"],
                    "nombre": esp.get("nombre", esp["id"]),
                    "mensaje": (
                        f"'{esp.get('nombre', esp['id'])}' excede el límite construible del terreno "
                        f"(retiro {retiro:.2f} m)."
                    ),
                }
            )

    for i in range(len(espacios)):
        a = espacios[i]
        for j in range(i + 1, len(espacios)):
            b = espacios[j]
            if int(a.get("planta", 1)) != int(b.get("planta", 1)):
                continue
            ax1, ay1 = float(a["x"]), float(a["y"])
            ax2, ay2 = ax1 + float(a["ancho"]), ay1 + float(a["alto"])
            bx1, by1 = float(b["x"]), float(b["y"])
            bx2, by2 = bx1 + float(b["ancho"]), by1 + float(b["alto"])

            overlap_x = min(ax2, bx2) - max(ax1, bx1)
            overlap_y = min(ay2, by2) - max(ay1, by1)
            if overlap_x > EPSILON and overlap_y > EPSILON:
                conflictos.append(
                    {
                        "tipo": "SOLAPE",
                        "espacio_id": a["id"],
                        "otro_espacio_id": b["id"],
                        "nombre": a.get("nombre", a["id"]),
                        "otro_nombre": b.get("nombre", b["id"]),
                        "mensaje": (
                            f"Colisión detectada entre '{a.get('nombre', a['id'])}' y "
                            f"'{b.get('nombre', b['id'])}' en planta {int(a.get('planta', 1))}."
                        ),
                    }
                )

    return conflictos
