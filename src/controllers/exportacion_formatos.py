"""Geometría vectorial compartida y serialización DXF ASCII en metros."""

from collections import defaultdict


CAPAS = {"0": 7, "MUROS": 7, "PUERTAS": 30, "VENTANAS": 4, "TEXTOS": 7, "COTAS": 8, "TERRENO": 3, "ESTACIONAMIENTOS": 8, "AMPLIACION": 30}


def _bordes(x, y, ancho, alto):
    return [(x, y, x + ancho, y), (x + ancho, y, x + ancho, y + alto),
            (x, y + alto, x + ancho, y + alto), (x, y, x, y + alto)]


def _muros(recintos, aberturas):
    tramos = defaultdict(list)
    vanos = defaultdict(list)
    for recinto in recintos:
        for x, y, x2, y2 in _bordes(*(recinto[k] for k in ("x", "y", "ancho", "alto"))):
            if y == y2:
                tramos[True, round(y, 6)].append((x, x2))
            else:
                tramos[False, round(x, 6)].append((y, y2))
    for abertura in aberturas:
        horizontal = abertura["orientacion"] == "horizontal"
        x, y = abertura["x"], abertura["y"]
        linea, inicio = (y, x) if horizontal else (x, y)
        vanos[horizontal, round(linea, 6)].append((inicio, inicio + abertura["ancho"]))
    for (horizontal, linea), intervalos in tramos.items():
        huecos = vanos[horizontal, linea]
        limites = sorted({round(p, 6) for par in intervalos + huecos for p in par})
        for inicio, fin in zip(limites, limites[1:]):
            medio = (inicio + fin) / 2
            if any(a <= medio <= b for a, b in intervalos) and not any(a <= medio <= b for a, b in huecos):
                yield (inicio, linea, fin, linea) if horizontal else (linea, inicio, linea, fin)


def _planta(geometria, numero):
    recintos = [e for e in geometria["espacios"] if e.get("planta", 1) == numero]
    aberturas = [(capa, a) for clave, capa in (("puertas", "PUERTAS"), ("ventanas", "VENTANAS"))
                 for a in geometria[clave] if a.get("planta", 1) == numero]
    return recintos, aberturas


def _reservas(geometria, planta):
    """Site allocations are part of the accepted layout, not habitable rooms."""
    if planta != 1:
        return []
    reservas = [("ESTACIONAMIENTOS", b) for b in geometria.get("estacionamientos_geom", [])]
    if geometria.get("zona_ampliacion"):
        reservas.append(("AMPLIACION", geometria["zona_ampliacion"]))
    return reservas


def _lineas(terreno, recintos, aberturas):
    frente, fondo, retiro = (terreno[k] for k in ("frente", "fondo", "retiro"))
    for borde in _bordes(0, 0, frente, fondo):
        yield "TERRENO", borde, False
    construible = (
        terreno.get("origen_x", retiro), terreno.get("origen_y", retiro),
        terreno.get("ancho_construible", frente - 2 * retiro),
        terreno.get("fondo_construible", fondo - 2 * retiro),
    )
    if construible != (0, 0, frente, fondo):
        for borde in _bordes(*construible):
            yield "TERRENO", borde, True
    for muro in _muros(recintos, [a for _, a in aberturas]):
        yield "MUROS", muro, False
    for capa, abertura in aberturas:
        x, y, ancho = (abertura[k] for k in ("x", "y", "ancho"))
        horizontal = abertura["orientacion"] == "horizontal"
        dx, dy = (ancho, 0) if horizontal else (0, ancho)
        yield capa, (x, y, x + dx, y + dy), abertura.get("tipo") == "paso"
        if capa == "VENTANAS":
            ox, oy = (0, .025) if horizontal else (.025, 0)
            for signo in (-1, 1):
                yield capa, (x + signo * ox, y + signo * oy, x + dx + signo * ox, y + dy + signo * oy), False
        elif abertura.get("tipo") != "paso":
            yield capa, (x, y, x - dy, y + dx), False


class _Dxf2000:
    """Escribe registros AC1015 con un único asignador de identificadores."""

    def __init__(self):
        self.pares = []
        self.siguiente = 1
        self.raiz = self.handle()
        self.grupos = self.handle()
        self.layouts = self.handle()
        self.estilos_trazado = self.handle()
        self.normal = self.handle()
        self.modelo = self.handle()
        self.papel = self.handle()
        self.layout_modelo = self.handle()
        self.layout_papel = self.handle()

    def handle(self):
        valor = f"{self.siguiente:X}"
        self.siguiente += 1
        return valor

    def escribir(self, *datos):
        self.pares.extend(str(dato) for dato in datos)

    def seccion(self, nombre):
        self.escribir(0, "SECTION", 2, nombre)

    def registro(self, tipo, propietario, *datos, handle=None, codigo=5):
        self.escribir(0, tipo, codigo, handle or self.handle(), 330, propietario, *datos)

    def encabezado(self, ancho, fondo):
        self.seccion("HEADER")
        self.escribir(9, "$ACADVER", 1, "AC1015",
                      9, "$DWGCODEPAGE", 3, "ANSI_1252",
                      9, "$INSBASE", 10, 0, 20, 0, 30, 0,
                      9, "$EXTMIN", 10, -1.1, 20, -.85, 30, 0,
                      9, "$EXTMAX", 10, ancho, 20, fondo + 1, 30, 0,
                      9, "$CLAYER", 8, "0", 9, "$CELTYPE", 6, "BYLAYER",
                      9, "$TEXTSTYLE", 7, "STANDARD", 9, "$DIMSTYLE", 2, "STANDARD",
                      9, "$TILEMODE", 70, 1,
                      9, "$MEASUREMENT", 70, 1, 9, "$INSUNITS", 70, 6, 9, "$LUNITS", 70, 2,
                      9, "$HANDSEED", 5, "")
        self.indice_semilla = len(self.pares) - 1
        self.escribir(0, "ENDSEC")
        self.seccion("CLASSES")
        for tipo, clase in (("ACDBDICTIONARYWDFLT", "AcDbDictionaryWithDefault"),
                            ("ACDBPLACEHOLDER", "AcDbPlaceHolder"), ("LAYOUT", "AcDbLayout")):
            self.escribir(0, "CLASS", 1, tipo, 2, clase, 3, "ObjectDBX Classes", 90, 0, 280, 0, 281, 0)
        self.escribir(0, "ENDSEC")

    def tabla(self, tipo, filas):
        handle = self.handle()
        self.escribir(0, "TABLE", 2, tipo, 5, handle, 330, 0, 100, "AcDbSymbolTable", 70, len(filas))
        if tipo == "DIMSTYLE":
            # 71 cuenta referencias adicionales del control DIMSTYLE, no sus filas.
            self.escribir(100, "AcDbDimStyleTable", 71, 0)
        for nombre, clase, datos, identificador in filas:
            self.registro(tipo, handle, 100, "AcDbSymbolTableRecord", 100, clase, 2, nombre, *datos,
                          handle=identificador, codigo=105 if tipo == "DIMSTYLE" else 5)
        self.escribir(0, "ENDTAB")

    def tablas(self, ancho, fondo):
        self.seccion("TABLES")
        alto_vista = max(fondo + 3, (ancho + 3) / 1.5)
        self.tabla("VPORT", [("*ACTIVE", "AcDbViewportTableRecord", (
            70, 0, 10, 0, 20, 0, 11, 1, 21, 1, 12, ancho / 2, 22, fondo / 2,
            13, 0, 23, 0, 14, 1, 24, 1, 15, 1, 25, 1,
            16, 0, 26, 0, 36, 1, 17, 0, 27, 0, 37, 0,
            40, alto_vista, 41, 1.5, 42, 50, 43, 0, 44, 0, 50, 0, 51, 0,
            71, 0, 72, 100, 73, 1, 74, 3, 75, 0, 76, 0, 77, 0, 78, 0, 281, 0,
        ), None)])
        tipos_linea = [(nombre, "AcDbLinetypeTableRecord", (70, 0, 3, descripcion, 72, 65, 73, 0, 40, 0), None)
                      for nombre, descripcion in (("BYBLOCK", ""), ("BYLAYER", ""), ("CONTINUOUS", "Solid line"))]
        tipos_linea.append(("DASHED", "AcDbLinetypeTableRecord",
                           (70, 0, 3, "Dashed line", 72, 65, 73, 2, 40, .5, 49, .35, 74, 0, 49, -.15, 74, 0), None))
        self.tabla("LTYPE", tipos_linea)
        self.tabla("LAYER", [(nombre, "AcDbLayerTableRecord", (
            70, 0, 62, color, 6, "CONTINUOUS", 290, 1, 370, -3, 390, self.normal,
        ), None) for nombre, color in CAPAS.items()])
        estilo = self.handle()
        self.tabla("STYLE", [("STANDARD", "AcDbTextStyleTableRecord",
                             (70, 0, 40, 0, 41, 1, 50, 0, 71, 0, 42, .2, 3, "txt", 4, ""), estilo)])
        self.tabla("VIEW", [])
        self.tabla("UCS", [])
        self.tabla("APPID", [("ACAD", "AcDbRegAppTableRecord", (70, 0), None)])
        self.tabla("DIMSTYLE", [("STANDARD", "AcDbDimStyleTableRecord", (70, 0, 340, estilo), None)])
        self.tabla("BLOCK_RECORD", [
            ("*Model_Space", "AcDbBlockTableRecord", (340, self.layout_modelo), self.modelo),
            ("*Paper_Space", "AcDbBlockTableRecord", (340, self.layout_papel), self.papel),
        ])
        self.escribir(0, "ENDSEC")

    def bloques(self):
        self.seccion("BLOCKS")
        for nombre, handle in (("*Model_Space", self.modelo), ("*Paper_Space", self.papel)):
            espacio = (67, 1) if handle == self.papel else ()
            self.registro("BLOCK", handle, 100, "AcDbEntity", *espacio, 8, "0",
                          100, "AcDbBlockBegin", 2, nombre, 70, 0, 10, 0, 20, 0, 30, 0, 3, nombre, 1, "")
            self.registro("ENDBLK", handle, 100, "AcDbEntity", *espacio, 8, "0", 100, "AcDbBlockEnd")
        self.escribir(0, "ENDSEC")

    def objetos(self, ancho, fondo):
        self.seccion("OBJECTS")
        self.registro("DICTIONARY", "0", 100, "AcDbDictionary", 280, 0, 281, 1,
                      3, "ACAD_GROUP", 350, self.grupos, 3, "ACAD_LAYOUT", 350, self.layouts,
                      3, "ACAD_PLOTSTYLENAME", 350, self.estilos_trazado, handle=self.raiz)
        self.registro("DICTIONARY", self.raiz, 100, "AcDbDictionary", 280, 0, 281, 1, handle=self.grupos)
        self.registro("DICTIONARY", self.raiz, 100, "AcDbDictionary", 280, 0, 281, 1,
                      3, "Model", 350, self.layout_modelo, 3, "Layout1", 350, self.layout_papel, handle=self.layouts)
        self.registro("ACDBDICTIONARYWDFLT", self.raiz, 100, "AcDbDictionary", 280, 0, 281, 1,
                      3, "Normal", 350, self.normal, 100, "AcDbDictionaryWithDefault", 340, self.normal,
                      handle=self.estilos_trazado)
        self.registro("ACDBPLACEHOLDER", self.estilos_trazado, handle=self.normal)
        self.layout("Model", self.modelo, self.layout_modelo, 0, ancho, fondo)
        self.layout("Layout1", self.papel, self.layout_papel, 1, 297, 210)
        self.escribir(0, "ENDSEC")

    def layout(self, nombre, bloque, handle, orden, ancho, fondo):
        self.escribir(0, "LAYOUT", 5, handle, 102, "{ACAD_REACTORS", 330, self.layouts, 102, "}",
                      330, self.layouts, 100, "AcDbPlotSettings",
                      1, "", 2, "none_device", 4, "", 6, "",
                      40, 0, 41, 0, 42, 0, 43, 0, 44, 0, 45, 0, 46, 0, 47, 0,
                      48, 0, 49, 0, 140, 0, 141, 0, 142, 1, 143, 1,
                      70, 1024 if orden == 0 else 0, 72, 1, 73, 0, 74, 0,
                      7, "", 75, 16, 147, 1, 148, 0, 149, 0,
                      100, "AcDbLayout", 1, nombre, 70, 1, 71, orden,
                      10, 0, 20, 0, 11, ancho, 21, fondo,
                      12, 0, 22, 0, 32, 0, 14, 0, 24, 0, 34, 0, 15, ancho, 25, fondo, 35, 0,
                      146, 0, 13, 0, 23, 0, 33, 0, 16, 1, 26, 0, 36, 0, 17, 0, 27, 1, 37, 0,
                      76, 0, 330, bloque)

    def entidad(self, tipo, capa, subclase, *datos, discontinua=False):
        estilo = (6, "DASHED") if discontinua else ()
        self.registro(tipo, self.modelo, 100, "AcDbEntity", 8, capa, *estilo, 100, subclase, *datos)

    def linea(self, capa, x, y, x2, y2, desplazamiento, discontinua=False):
        self.entidad("LINE", capa, "AcDbLine", 10, round(x + desplazamiento, 8), 20, y, 30, 0,
                     11, round(x2 + desplazamiento, 8), 21, y2, 31, 0, discontinua=discontinua)

    def texto(self, capa, x, y, leyenda, altura):
        limpio = _texto_dxf(leyenda)
        self.entidad("TEXT", capa, "AcDbText", 10, x, 20, y, 30, 0, 40, altura, 1, limpio,
                     50, 0, 41, 1, 51, 0, 7, "STANDARD", 71, 0, 72, 0,
                     11, 0, 21, 0, 31, 0, 100, "AcDbText", 73, 0)

    def terminar(self):
        self.escribir(0, "EOF")
        self.pares[self.indice_semilla] = f"{self.siguiente:X}"
        return ("\r\n".join(self.pares) + "\r\n").encode("cp1252")


def _texto_dxf(texto):
    """Usa ANSI_1252 y escapes DXF para caracteres fuera de esa página de códigos."""
    resultado = []
    for caracter in " ".join(texto.split()):
        if caracter not in "%\\" and caracter.isprintable() and caracter.encode("cp1252", "ignore"):
            resultado.append(caracter)
        else:
            unidades = caracter.encode("utf-16-be", "surrogatepass")
            resultado.extend(f"\\U+{unidades[i:i + 2].hex().upper()}" for i in range(0, len(unidades), 2))
    return "".join(resultado)


def generar_dxf(proyecto, version, fecha):
    geometria = version["geometria"]
    terreno = geometria["terreno"]
    frente, fondo = terreno["frente"], terreno["fondo"]
    ancho_total = frente + (geometria["numero_plantas"] - 1) * (frente + max(3, frente * .1))
    dxf = _Dxf2000()
    dxf.encabezado(ancho_total, fondo)
    dxf.tablas(ancho_total, fondo)
    dxf.bloques()
    dxf.seccion("ENTITIES")
    entidad, linea, texto = dxf.entidad, dxf.linea, dxf.texto
    for numero in range(1, geometria["numero_plantas"] + 1):
        offset = (numero - 1) * (frente + max(3, frente * .1))
        recintos, aberturas = _planta(geometria, numero)
        for capa, bordes, discontinua in _lineas(terreno, recintos, aberturas):
            linea(capa, *bordes, offset, discontinua)
        for capa, abertura in aberturas:
            if capa == "PUERTAS" and abertura.get("tipo") != "paso":
                inicio = 0 if abertura["orientacion"] == "horizontal" else 90
                entidad("ARC", capa, "AcDbCircle", 10, offset + abertura["x"], 20, abertura["y"], 30, 0,
                        40, abertura["ancho"], 100, "AcDbArc", 50, inicio, 51, inicio + 90, discontinua=True)
        for capa, reserva in _reservas(geometria, numero):
            x, y, ancho, alto = (reserva[k] for k in ("x", "y", "ancho", "alto"))
            for borde in _bordes(x, y, ancho, alto):
                linea(capa, *borde, offset, True)
            etiqueta = reserva["etiqueta"]
            tamaño = min(.2, ancho / (max(len(etiqueta), 16) * .75), alto / 6)
            texto(capa, offset + x + tamaño, y + alto / 2, etiqueta, tamaño)
            texto("COTAS", offset + x + tamaño, y + alto / 2 - tamaño * 1.6,
                  f"{ancho:g} x {alto:g} m", tamaño)
        texto("TEXTOS", offset, fondo + .5, f"Planta {numero}", .35)
        for e in recintos:
            x, y, ancho, alto = (e[k] for k in ("x", "y", "ancho", "alto"))
            etiqueta = e["nombre"]
            tamaño = min(.2, ancho / (max(len(etiqueta), 16) * .75), alto / 6)
            texto("TEXTOS", offset + x + tamaño, y + alto / 2, etiqueta, tamaño)
            texto("COTAS", offset + x + tamaño, y + alto / 2 - tamaño * 1.6,
                  f"{ancho:g} x {alto:g} m", tamaño)
        linea("COTAS", 0, -.5, frente, -.5, offset)
        linea("COTAS", -.5, 0, -.5, fondo, offset)
        texto("COTAS", offset + frente / 2, -.85, f"{frente:g} m", .2)
        texto("COTAS", offset - 1.1, fondo / 2, f"{fondo:g} m", .2)
    dxf.escribir(0, "ENDSEC")
    dxf.objetos(ancho_total, fondo)
    return dxf.terminar()
