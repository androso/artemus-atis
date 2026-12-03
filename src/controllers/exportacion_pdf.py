"""Plantilla vectorial A4 para la propuesta arquitectónica aceptada."""

from collections import Counter
from math import floor, log10
from unicodedata import normalize

from src.controllers.exportacion_formatos import _bordes, _lineas, _planta, _reservas


ANCHO, ALTO = 595.276, 841.890
MARGEN = 15 * 72 / 25.4
DERECHA = ANCHO - MARGEN
UTIL = DERECHA - MARGEN
VERDE_OSCURO = "#243A2F"
VERDE = "#3D654E"
SUAVE = "#DCE5D7"
BEIGE = "#F1F1E9"
GRIS = "#64736B"
BLANCO = "#FFFFFF"
ESTILOS = {
    "Muros": (VERDE_OSCURO, 1.05, ""),
    "Puertas": (VERDE, .8, ""),
    "Ventanas": (VERDE, 1.2, ""),
    "Contorno del terreno": (VERDE_OSCURO, 1.4, ""),
    "Retiros": (GRIS, .7, "4 3"),
}


def _color(hexadecimal):
    return " ".join(f"{int(hexadecimal[i:i + 2], 16) / 255:.5f}" for i in (1, 3, 5))


def _ancho_texto(texto, puntos):
    # Cotas superiores del ancho de Helvetica y Helvetica-Bold en WinAnsi.
    bases = [normalize("NFKD", c)[0] for c in texto]
    return puntos * sum(.40 if c in " ilIjt.,:;!|" else
                        1.02 if c in "MW@%—Œ" else
                        .91 if c in "mw&" else
                        .60 if c.islower() or c.isdigit() else .81 for c in bases)


def _envolver(texto, ancho, puntos):
    renglones = []
    actual = ""
    for palabra in normalize("NFC", texto).split():
        candidato = f"{actual} {palabra}" if actual else palabra
        if _ancho_texto(candidato, puntos) <= ancho:
            actual = candidato
            continue
        if actual:
            renglones.append(actual)
            actual = ""
        for caracter in palabra:
            if _ancho_texto(actual + caracter, puntos) > ancho and actual:
                renglones.append(actual)
                actual = ""
            actual += caracter
    if actual:
        renglones.append(actual)
    return renglones


class Pagina:
    """Recibe posiciones en puntos desde la esquina superior izquierda."""

    def __init__(self):
        self.operadores = []

    def emitir(self, instruccion):
        self.operadores.append(instruccion.encode("cp1252", "replace") + b"\n")

    def texto(self, x, y, valor, puntos=10, color=VERDE_OSCURO, negrita=False):
        valor = normalize("NFC", str(valor)).replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        valor = " ".join(valor.split())
        fuente = "F2" if negrita else "F1"
        self.emitir(f"BT {_color(color)} rg /{fuente} {puntos:g} Tf 1 0 0 1 {x:.3f} {ALTO - y:.3f} Tm ({valor}) Tj ET")

    def bloque(self, x, y, texto, ancho, puntos, *, color=VERDE_OSCURO, negrita=False):
        interlineado = puntos * 1.25
        for renglon in _envolver(texto, ancho, puntos):
            self.texto(x, y, renglon, puntos, color, negrita)
            y += interlineado
        return y

    def rectangulo(self, x, y, ancho, alto, color):
        self.emitir(f"{_color(color)} rg {x:.3f} {ALTO - y - alto:.3f} {ancho:.3f} {alto:.3f} re f")

    def trazo(self, puntos, color=GRIS, grosor=.6, guiones="", *, curva=False, relleno=False):
        inicio, *resto = [f"{x:.3f} {ALTO - y:.3f}" for x, y in puntos]
        ruta = " ".join(resto) + " c" if curva else " ".join(f"{p} l" for p in resto)
        pintura = f"{_color(color)} rg" if relleno else f"{_color(color)} RG"
        operador = "h f" if relleno else "S"
        self.emitir(f"q {pintura} {grosor:g} w [{guiones}] 0 d {inicio} m {ruta} {operador} Q")

    def linea(self, x, y, x2, y2, *estilo):
        self.trazo(((x, y), (x2, y2)), *estilo)


def _encabezado(pagina):
    x, y = MARGEN, MARGEN
    pagina.rectangulo(x, y, 30, 30, VERDE)
    # Motivo de regla diagonal usado por la marca en la interfaz.
    pagina.trazo([(x + dx, y + dy) for dx, dy in ((7, 19), (19, 7), (23, 11), (11, 23), (7, 19))],
                 BLANCO, .9)
    for dx, dy in ((10, 16), (13, 13), (16, 10)):
        pagina.linea(x + dx, y + dy, x + dx + 2, y + dy + 2, BLANCO, .8)
    pagina.texto(x + 40, y + 13, "Artemus", 17, VERDE_OSCURO, True)
    pagina.texto(x + 40, y + 28, "Sistema de diseño arquitectónico", 9, GRIS)
    pagina.linea(x, y + 42, DERECHA, y + 42, VERDE, .7)


def _pie(pagina, proyecto, codigo, numero, total):
    y = ALTO - MARGEN - 20
    pagina.linea(MARGEN, y, DERECHA, y, VERDE, .65)
    paginas = f"Página {numero} de {total}"
    x_pagina = DERECHA - _ancho_texto(paginas, 8)
    texto = f"Artemus  ·  {codigo}  ·  {proyecto['nombre']}"
    disponible = x_pagina - MARGEN - 10
    puntos = 8
    lineas = _envolver(texto, disponible, puntos)
    while len(lineas) > 2:
        puntos -= .25
        lineas = _envolver(texto, disponible, puntos)
    for i, linea in enumerate(lineas):
        pagina.texto(MARGEN, y + (13 if len(lineas) == 1 else 8) + 9 * i, linea, puntos, GRIS)
    pagina.texto(x_pagina, y + 13, paginas, 8, GRIS)


def _portada(pagina, proyecto, version, fecha):
    x = MARGEN
    pagina.texto(x, 113, "Documento de presentación", 10, VERDE, True)
    pagina.texto(x, 149, "Propuesta Arquitectónica", 27, VERDE_OSCURO, True)
    y = pagina.bloque(x, 178, proyecto["nombre"], UTIL, 15, negrita=True) + 7
    pagina.rectangulo(x, y - 11, 57, 16, SUAVE)
    pagina.texto(x + 7, y, "Aceptada", 9, VERDE_OSCURO, True)
    pagina.texto(x + 69, y, f"{version['codigo_version']}    ·    Exportado el {fecha:%d/%m/%Y}", 10, GRIS)
    y += 30

    g = version["geometria"]
    terreno = g["terreno"]
    pagina.texto(x, y, "Datos del terreno", 15, VERDE_OSCURO, True)
    y += 13
    ficha = (("Frente", f"{terreno['frente']:g} m"), ("Fondo", f"{terreno['fondo']:g} m"),
             ("Área", f"{terreno['area_total']:g} m²"), ("Orientación", str(terreno["orientacion"]).capitalize()),
             ("Retiro", f"{terreno['retiro']:g} m"))
    ancho = (UTIL - 4 * 5) / 5
    for i, (etiqueta, valor) in enumerate(ficha):
        inicio = x + i * (ancho + 5)
        pagina.rectangulo(inicio, y, ancho, 43, BEIGE)
        pagina.texto(inicio + 8, y + 15, etiqueta, 9, GRIS)
        pagina.texto(inicio + 8, y + 32, valor, 10, VERDE_OSCURO, True)
    y += 69
    pagina.texto(x, y, "Preferencias del proyecto", 15, VERDE_OSCURO, True)
    y += 12
    preferencias = (("Estilo", g.get("estilo") or "Sin preferencia"), ("Plantas", g["numero_plantas"]),
                    ("Estacionamientos", g["estacionamientos"]), ("Ampliación", "Sí" if g["ampliacion"] else "No"))
    ancho = (UTIL - 3 * 5) / 4
    for i, (etiqueta, valor) in enumerate(preferencias):
        inicio = x + i * (ancho + 5)
        pagina.rectangulo(inicio, y, ancho, 43, BEIGE)
        pagina.texto(inicio + 8, y + 15, etiqueta, 9, GRIS)
        pagina.texto(inicio + 8, y + 32, valor, 10, VERDE_OSCURO, True)
    return y + 71


def _filas_requerimientos(geometria):
    # La versión conserva una entrada de balance por unidad solicitada.
    tipos = {e["id"]: e.get("tipo") or e["nombre"] for e in geometria["espacios"] if "id" in e}
    return Counter((tipos.get(e.get("id"), e["nombre"]), e["area_solicitada"])
                   for e in geometria["balance_areas"]["detalle"])


def _tabla(paginas, pagina, y, geometria):
    x = MARGEN
    columnas = (x + 9, x + 288, x + 347, x + 434)
    limite = ALTO - MARGEN - 32

    def encabezado(actual, posicion, continuacion=False):
        titulo = "Resumen de requerimientos" + (" (continuación)" if continuacion else "")
        actual.texto(x, posicion, titulo, 15, VERDE_OSCURO, True)
        actual.rectangulo(x, posicion + 11, UTIL, 24, SUAVE)
        for columna, texto in zip(columnas, ("Nombre del espacio", "Cantidad", "Área unitaria", "Área total")):
            actual.texto(columna, posicion + 27, texto, 9, VERDE_OSCURO, True)
        return posicion + 35

    def nueva():
        continuacion = Pagina()
        paginas.append(continuacion)
        return continuacion, encabezado(continuacion, 113, True)

    y = encabezado(pagina, y)
    filas = _filas_requerimientos(geometria)
    for (nombre, area), cantidad in filas.items():
        lineas = _envolver(nombre, 265, 10) or [""]
        alto = max(24, 12 * len(lineas) + 9)
        if y + alto > limite:
            pagina, y = nueva()
        for i, linea in enumerate(lineas):
            pagina.texto(columnas[0], y + 15 + 12 * i, linea)
        for columna, valor in zip(columnas[1:], (cantidad, f"{area:.2f} m²", f"{cantidad * area:.2f} m²")):
            pagina.texto(columna, y + 15, valor)
        y += alto
        pagina.linea(x, y, DERECHA, y, SUAVE)
    if y + 25 > limite:
        pagina, y = nueva()
    pagina.rectangulo(x, y, UTIL, 25, BEIGE)
    total = sum(area * cantidad for (_, area), cantidad in filas.items())
    for columna, valor in ((columnas[0], "Total solicitado"), (columnas[1], sum(filas.values())),
                           (columnas[3], f"{total:.2f} m²")):
        pagina.texto(columna, y + 16, valor, 10, VERDE_OSCURO, True)


def _cotas(pagina, izquierda, arriba, derecha, abajo, frente, fondo):
    a, b = arriba - 12, izquierda - 12
    pagina.linea(izquierda, a, derecha, a)
    pagina.linea(b, arriba, b, abajo)
    for x in (izquierda, derecha):
        pagina.linea(x - 2, a + 3, x + 2, a - 3)
        pagina.linea(x, a + 4, x, arriba - 2)
    for y in (arriba, abajo):
        pagina.linea(b - 3, y + 2, b + 3, y - 2)
        pagina.linea(b + 4, y, izquierda - 2, y)
    etiqueta = f"{frente:g} m"
    pagina.texto((izquierda + derecha - _ancho_texto(etiqueta, 9)) / 2, a - 5, etiqueta, 9, GRIS)
    pagina.emitir(f"q 0 1 -1 0 {b - 5:.3f} {ALTO - (arriba + abajo) / 2:.3f} cm")
    etiqueta = f"{fondo:g} m"
    pagina.texto(-_ancho_texto(etiqueta, 9) / 2, ALTO, etiqueta, 9, GRIS)
    pagina.emitir("Q")


def _norte(pagina, orientacion, x, y):
    dx, dy = {"NORTE": (0, 1), "SUR": (0, -1), "ESTE": (1, 0), "OESTE": (-1, 0)}[orientacion]
    pagina.texto(x - 4, y - 27, "N", 10, VERDE_OSCURO, True)
    px, py = x + dx * 17, y + dy * 17
    pagina.linea(x - dx * 10, y - dy * 10, px, py, VERDE_OSCURO, .8)
    pagina.trazo(((px, py), (px - dx * 8 + dy * 4, py - dy * 8 - dx * 4),
                  (px - dx * 8 - dy * 4, py - dy * 8 + dx * 4)), VERDE_OSCURO, relleno=True)


def _escala(pagina, puntos_metro, y):
    maximo = 132 / puntos_metro
    base = 10 ** floor(log10(maximo))
    metros = max(m * base for m in (1, 2, 5) if m * base <= maximo)
    ancho = metros * puntos_metro
    x = MARGEN + 6
    pagina.texto(x, y, "Escala gráfica", 8, GRIS)
    pagina.rectangulo(x, y + 6, ancho / 2, 4, VERDE_OSCURO)
    pagina.rectangulo(x + ancho / 2, y + 6, ancho / 2, 4, SUAVE)
    pagina.linea(x, y + 10, x + ancho, y + 10, VERDE_OSCURO)
    for i, valor in enumerate((0, metros / 2, metros)):
        pagina.texto(x + i * ancho / 2, y + 22, f"{valor:g}" + (" m" if i == 2 else ""), 8, GRIS)


def _leyenda_y_areas(pagina, simbolos, recintos):
    x, y = MARGEN, 697
    lado = UTIL / 2
    pagina.rectangulo(x, y, lado - 4, 78, BEIGE)
    pagina.rectangulo(x + lado + 4, y, lado - 4, 78, BEIGE)
    pagina.texto(x + 10, y + 16, "Leyenda arquitectónica", 10, VERDE_OSCURO, True)
    for i, nombre in enumerate(simbolos):
        columna = x + 10 + (i // 3) * 130
        base = y + 34 + (i % 3) * 16
        if nombre == "Circulación":
            pagina.rectangulo(columna, base - 5, 14, 5, SUAVE)
        else:
            pagina.linea(columna, base - 3, columna + 14, base - 3, *ESTILOS[nombre])
        pagina.texto(columna + 19, base, nombre, 7.5, GRIS)

    x += lado + 14
    pagina.texto(x, y + 16, "Cuadro de áreas · m²", 10, VERDE_OSCURO, True)
    solicitada = sum(e.get("area_solicitada", 0) for e in recintos if not e.get("es_circulacion"))
    recintos_area = sum(e["ancho"] * e["alto"] for e in recintos if not e.get("es_circulacion"))
    circulacion = sum(e["ancho"] * e["alto"] for e in recintos if e.get("es_circulacion"))
    for i, (nombre, valor) in enumerate((("Solicitada", solicitada), ("Recintos", recintos_area),
                                        ("Circulación", circulacion), ("Total distribuido", recintos_area + circulacion))):
        base = y + 32 + i * 13
        texto = f"{valor:.2f}"
        pagina.texto(x, base, nombre, 8.5, GRIS)
        pagina.texto(DERECHA - 12 - _ancho_texto(texto, 8.5), base, texto, 8.5)


def _etiqueta(pagina, recinto, rect, numero):
    x, y, ancho, alto = rect
    nombre = recinto["nombre"]
    medidas = f"{recinto['ancho']:g} × {recinto['alto']:g} m"
    area = f"{recinto['ancho'] * recinto['alto']:.2f} m²"
    puntos = 8
    relleno = SUAVE if recinto.get("es_circulacion") else BEIGE
    lineas = _envolver(nombre, ancho - 6, puntos)
    lineas += [medidas, area]
    if len(lineas) * 10 <= alto - 4 and all(_ancho_texto(l, puntos) <= ancho - 6 for l in lineas):
        for i, linea in enumerate(lineas):
            ancho_linea = _ancho_texto(linea, puntos)
            tx = x + (ancho - ancho_linea) / 2
            ty = y + (alto - len(lineas) * 10) / 2 + 10 * i
            pagina.rectangulo(tx - 1, ty, ancho_linea + 2, 10, relleno)
            pagina.texto(tx, ty + 8, linea, puntos)
        return None
    etiqueta = str(numero)
    tamaño = min(8, alto * .72, ancho / (_ancho_texto(etiqueta, 1) + .5))
    texto_x = x + (ancho - _ancho_texto(etiqueta, tamaño)) / 2
    pagina.rectangulo(texto_x - tamaño * .2, y + (alto - tamaño) / 2,
                      _ancho_texto(etiqueta, tamaño) + tamaño * .4, tamaño, relleno)
    pagina.texto(texto_x,
                 y + alto / 2 + tamaño * .32, etiqueta, tamaño, VERDE_OSCURO, True)
    return numero, nombre, medidas, area


def _plano(pagina, proyecto, version, numero):
    x = MARGEN
    pagina.texto(x, 114, "Planta Arquitectónica — Distribución 2D", 19, VERDE_OSCURO, True)
    y = pagina.bloque(x, 137, proyecto["nombre"], UTIL, 11, negrita=True) + 3
    pagina.texto(x, y, f"Planta {numero}   ·   {version['codigo_version']}   ·   Cotas en metros", 10, GRIS)
    g = version["geometria"]
    terreno = g["terreno"]
    frente, fondo = terreno["frente"], terreno["fondo"]
    recintos, aberturas = _planta(g, numero)
    x_min, x_max, y_min, y_max = x + 36, DERECHA - 30, y + 34, 622
    escala = min((x_max - x_min) / frente, (y_max - y_min) / fondo)
    origen_x = (x_min + x_max - frente * escala) / 2
    origen_y = (y_min + y_max + fondo * escala) / 2

    def punto(mx, my):
        return origen_x + mx * escala, origen_y - my * escala

    pagina.rectangulo(x, y + 18, UTIL, 632 - (y + 18), BEIGE)
    izquierda, arriba = punto(0, fondo)
    derecha, abajo = punto(frente, 0)
    pagina.rectangulo(izquierda, arriba, frente * escala, fondo * escala, BLANCO)
    for recinto in recintos:
        rx, ry = punto(recinto["x"], recinto["y"] + recinto["alto"])
        pagina.rectangulo(rx, ry, recinto["ancho"] * escala, recinto["alto"] * escala,
                          SUAVE if recinto.get("es_circulacion") else BEIGE)
    encontrados = set()
    for capa, (mx, my, mx2, my2), rayado in _lineas(terreno, recintos, aberturas):
        if capa == "PUERTAS" and rayado:
            continue
        nombre = {"MUROS": "Muros", "PUERTAS": "Puertas", "VENTANAS": "Ventanas",
                  "TERRENO": "Retiros" if rayado else "Contorno del terreno"}[capa]
        encontrados.add(nombre)
        pagina.linea(*punto(mx, my), *punto(mx2, my2), *ESTILOS[nombre])
    for capa, a in aberturas:
        if capa != "PUERTAS" or a.get("tipo") == "paso":
            continue
        cx, cy = punto(a["x"], a["y"])
        r = a["ancho"] * escala
        k = r * .55228475
        if a["orientacion"] == "horizontal":
            curva = ((cx + r, cy), (cx + r, cy - k), (cx + k, cy - r), (cx, cy - r))
        else:
            curva = ((cx, cy - r), (cx - k, cy - r), (cx - r, cy - k), (cx - r, cy))
        pagina.trazo(curva, VERDE, .6, "2 2", curva=True)
    fichas = []
    for i, recinto in enumerate(recintos, 1):
        rx, ry = punto(recinto["x"], recinto["y"] + recinto["alto"])
        ficha = _etiqueta(pagina, recinto, (rx, ry, recinto["ancho"] * escala, recinto["alto"] * escala), i)
        if ficha is not None:
            fichas.append(ficha)
    for i, (capa, reserva) in enumerate(_reservas(g, numero), len(recintos) + 1):
        rx, ry, ancho, alto = (reserva[k] for k in ("x", "y", "ancho", "alto"))
        izquierda_reserva, arriba_reserva = punto(rx, ry + alto)
        color = GRIS if capa == "ESTACIONAMIENTOS" else "#8A6A1F"
        pagina.rectangulo(izquierda_reserva, arriba_reserva, ancho * escala, alto * escala, BEIGE)
        for mx, my, mx2, my2 in _bordes(rx, ry, ancho, alto):
            pagina.linea(*punto(mx, my), *punto(mx2, my2), color, .8, "3 2")
        ficha = _etiqueta(pagina, {**reserva, "nombre": reserva["etiqueta"]},
                          (izquierda_reserva, arriba_reserva, ancho * escala, alto * escala), i)
        if ficha is not None:
            fichas.append(ficha)
    _cotas(pagina, izquierda, arriba, derecha, abajo, frente, fondo)
    _escala(pagina, escala, 652)
    _norte(pagina, terreno["orientacion"], DERECHA - 20, 665)
    if fichas:
        pagina.texto(x + 168, 659, "Elementos numerados: consulta la ficha de esta planta.", 8, GRIS)
    simbolos = [nombre for nombre in ESTILOS if nombre in encontrados]
    if any(e.get("es_circulacion") for e in recintos):
        simbolos.append("Circulación")
    _leyenda_y_areas(pagina, simbolos, recintos)
    return fichas


def _referencias(paginas, numero, fichas):
    for inicio in range(0, len(fichas), 20):
        pagina = Pagina()
        paginas.append(pagina)
        pagina.texto(MARGEN, 114, f"Referencias del plano   /   Planta {numero}", 19, VERDE_OSCURO, True)
        for i, (indice, nombre, medidas, area) in enumerate(fichas[inicio:inicio + 20]):
            y = 142 + i * 32
            pagina.texto(MARGEN, y, str(indice), 9, VERDE, True)
            pagina.bloque(MARGEN + 30, y, nombre, 280, 9)
            pagina.texto(DERECHA - 163, y, medidas, 9)
            pagina.texto(DERECHA - 70, y, area, 9)
            pagina.linea(MARGEN, y + 26, DERECHA, y + 26, SUAVE)


def _serializar(paginas, proyecto, codigo):
    objetos = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        f"<< /Type /Pages /Count {len(paginas)} /Kids [{' '.join(f'{5 + i * 2} 0 R' for i in range(len(paginas)))}] >>".encode(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    ]
    for numero, pagina in enumerate(paginas, 1):
        _encabezado(pagina)
        _pie(pagina, proyecto, codigo, numero, len(paginas))
        flujo = b"".join(pagina.operadores)
        objetos.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {ANCHO} {ALTO}] "
            f"/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {len(objetos) + 2} 0 R >>".encode()
        )
        objetos.append(f"<< /Length {len(flujo)} >>\nstream\n".encode() + flujo + b"endstream")
    salida = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = [0]
    for i, objeto in enumerate(objetos, 1):
        offsets.append(len(salida))
        salida.extend(f"{i} 0 obj\n".encode() + objeto + b"\nendobj\n")
    xref = len(salida)
    salida.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode())
    salida.extend("".join(f"{offset:010d} 00000 n \n" for offset in offsets[1:]).encode())
    salida.extend(f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
    return bytes(salida)


def generar_pdf(proyecto, version, fecha):
    portada = Pagina()
    paginas = [portada]
    y = _portada(portada, proyecto, version, fecha)
    geometria = version["geometria"]
    _tabla(paginas, portada, y, geometria)
    for planta in range(1, geometria["numero_plantas"] + 1):
        pagina = Pagina()
        paginas.append(pagina)
        fichas = _plano(pagina, proyecto, version, planta)
        _referencias(paginas, planta, fichas)
    return _serializar(paginas, proyecto, version["codigo_version"])
