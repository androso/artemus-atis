"""Validación independiente de la estructura DXF R2000 emitida por Artemus."""

from datetime import date
import re
import unittest

from src.controllers.exportacion_formatos import generar_dxf
from test_us08_exportacion import geometria


SECCIONES = ["HEADER", "CLASSES", "TABLES", "BLOCKS", "ENTITIES", "OBJECTS"]
TABLAS = {
    "VPORT": "AcDbViewportTableRecord", "LTYPE": "AcDbLinetypeTableRecord", "LAYER": "AcDbLayerTableRecord",
    "STYLE": "AcDbTextStyleTableRecord", "VIEW": "AcDbViewTableRecord", "UCS": "AcDbUCSTableRecord",
    "APPID": "AcDbRegAppTableRecord", "DIMSTYLE": "AcDbDimStyleTableRecord", "BLOCK_RECORD": "AcDbBlockTableRecord",
}


def pares_dxf(contenido):
    lineas = contenido.decode("cp1252").split("\r\n")
    if not lineas or lineas.pop() != "":
        raise ValueError("Terminación de línea incompleta")
    return [(int(codigo), valor) for codigo, valor in zip(lineas[::2], lineas[1::2], strict=True)]


def separar_secciones(pares):
    secciones = {}
    i = 0
    while i < len(pares) and pares[i] == (0, "SECTION"):
        codigo, nombre = pares[i + 1]
        if codigo != 2 or nombre in secciones:
            raise ValueError("Cabecera de sección inválida")
        inicio = i + 2
        i = inicio
        while i < len(pares) and pares[i] not in ((0, "ENDSEC"), (0, "SECTION"), (0, "EOF")):
            i += 1
        if i >= len(pares) or pares[i] != (0, "ENDSEC"):
            raise ValueError(f"Sección incompleta: {nombre}")
        secciones[nombre] = pares[inicio:i]
        i += 1
    if list(secciones) != SECCIONES or pares[i:] != [(0, "EOF")]:
        raise ValueError("Secuencia de secciones incompleta")
    return secciones


def registros(pares):
    resultado = []
    for codigo, valor in pares:
        if codigo == 0:
            resultado.append((valor, []))
        elif resultado:
            resultado[-1][1].append((codigo, valor))
        else:
            raise ValueError("Datos sin registro")
    return resultado


def validar_dxf(pares):
    secciones = separar_secciones(pares)
    cabecera = secciones["HEADER"]
    clases = registros(secciones["CLASSES"])
    if any(tipo != "CLASS" or not {1, 2, 3, 90, 280, 281} <= set(dict(datos)) for tipo, datos in clases):
        raise ValueError("CLASSES incompleta")
    clases_declaradas = {dict(datos)[1] for _, datos in clases}
    if not {"LAYOUT", "ACDBDICTIONARYWDFLT", "ACDBPLACEHOLDER"} <= clases_declaradas:
        raise ValueError("Clase de objeto sin definición")

    identificadores = {}
    secciones_registros = {nombre: registros(secciones[nombre]) for nombre in SECCIONES[2:]}
    for lista in secciones_registros.values():
        for tipo, datos in lista:
            if tipo == "ENDTAB":
                continue
            codigo = 105 if tipo == "DIMSTYLE" else 5
            handles = [v for c, v in datos if c == codigo]
            if len(handles) != 1 or not re.fullmatch("[0-9A-F]+", handles[0]) or not int(handles[0], 16):
                raise ValueError("Identificador inválido")
            handle = handles[0]
            if handle in identificadores:
                raise ValueError(f"Identificador duplicado: {handle}")
            identificadores[handle] = tipo, datos
    for _, datos in identificadores.values():
        for codigo, valor in datos:
            if codigo in (330, 340, 350, 360, 390) and valor != "0" and valor not in identificadores:
                raise ValueError(f"Referencia inexistente: {valor}")
    for variable, esperado in (("$ACADVER", (1, "AC1015")), ("$DWGCODEPAGE", (3, "ANSI_1252")),
                               ("$INSUNITS", (70, "6"))):
        if cabecera[cabecera.index((9, variable)) + 1] != esperado:
            raise ValueError(f"Variable de cabecera incorrecta: {variable}")
    codigo, semilla = cabecera[cabecera.index((9, "$HANDSEED")) + 1]
    if codigo != 5 or int(semilla, 16) <= max(int(h, 16) for h in identificadores):
        raise ValueError("Semilla de identificadores inválida")

    tablas = {}
    activa = None
    for tipo, pares_registro in secciones_registros["TABLES"]:
        datos = dict(pares_registro)
        if tipo == "TABLE":
            nombre = datos[2]
            if activa or nombre in tablas or datos[330] != "0" or datos[100] not in ("AcDbSymbolTable", "AcDbDimStyleTable"):
                raise ValueError("Tabla incorrecta")
            if nombre == "DIMSTYLE" and datos[71] != str(sum(codigo == 340 for codigo, _ in pares_registro)):
                raise ValueError("Referencias adicionales DIMSTYLE incompletas")
            activa = nombre, datos[5], int(datos[70])
            tablas[nombre] = {}
        elif tipo == "ENDTAB":
            if activa is None or len(tablas[activa[0]]) != activa[2]:
                raise ValueError("Tabla incompleta")
            activa = None
        else:
            if (activa is None or tipo != activa[0] or datos[330] != activa[1]
                    or datos[100] != TABLAS[tipo] or datos[2] in tablas[tipo]
                    or (100, "AcDbSymbolTableRecord") not in pares_registro):
                raise ValueError("Registro de tabla inválido")
            tablas[tipo][datos[2]] = datos
    if activa or set(tablas) != set(TABLAS):
        raise ValueError("Tablas incompletas")

    objetos = secciones_registros["OBJECTS"]
    if not objetos or objetos[0][0] != "DICTIONARY" or dict(objetos[0][1]).get(330) != "0":
        raise ValueError("Diccionario raíz ausente")

    def entradas(datos):
        return dict(zip((v for c, v in datos if c == 3), (v for c, v in datos if c == 350), strict=True))

    raiz = dict(objetos[0][1])[5]
    diccionarios = entradas(objetos[0][1])
    for nombre, tipo in (("ACAD_GROUP", "DICTIONARY"), ("ACAD_LAYOUT", "DICTIONARY"),
                         ("ACAD_PLOTSTYLENAME", "ACDBDICTIONARYWDFLT")):
        encontrado, datos = identificadores[diccionarios[nombre]]
        if encontrado != tipo or dict(datos)[330] != raiz:
            raise ValueError("Propietario de diccionario incorrecto")
    layouts = diccionarios["ACAD_LAYOUT"]
    vistas = entradas(identificadores[layouts][1])
    trama = diccionarios["ACAD_PLOTSTYLENAME"]
    normal = entradas(identificadores[trama][1])["Normal"]
    tipo_normal, datos_normal = identificadores[normal]
    if tipo_normal != "ACDBPLACEHOLDER" or dict(datos_normal)[330] != trama or dict(identificadores[trama][1])[340] != normal:
        raise ValueError("Estilo de trazado inválido")
    for capa in tablas["LAYER"].values():
        if capa[6] not in tablas["LTYPE"] or capa[390] != normal:
            raise ValueError("Referencia simbólica de capa inválida")

    for nombre, espacio in (("Model", "*Model_Space"), ("Layout1", "*Paper_Space")):
        bloque = tablas["BLOCK_RECORD"][espacio]
        tipo, datos = identificadores[bloque[340]]
        i = datos.index((100, "AcDbLayout"))
        if (tipo != "LAYOUT" or bloque[340] != vistas[nombre] or (100, "AcDbPlotSettings") not in datos[:i]
                or [handle for codigo, handle in datos[:i] if codigo == 330] != [layouts, layouts]
                or dict(datos[i:])[330] != bloque[5] or dict(datos[i:])[1] != nombre):
            raise ValueError("Enlace entre bloque y layout inválido")
    pendientes = set(tablas["BLOCK_RECORD"])
    bloques = secciones_registros["BLOCKS"]
    for inicio, fin in zip(bloques[::2], bloques[1::2], strict=True):
        tipo_inicio, datos_inicio = inicio
        tipo_fin, datos_fin = fin
        bloque = dict(datos_inicio)
        nombre = bloque[2]
        if (tipo_inicio, tipo_fin) != ("BLOCK", "ENDBLK") or nombre not in pendientes:
            raise ValueError("Definición de bloque incompleta")
        papel = "1" if nombre == "*Paper_Space" else "0"
        if (bloque[330] != tablas["BLOCK_RECORD"][nombre][5] or dict(datos_fin)[330] != bloque[330]
                or bloque.get(67, "0") != papel or dict(datos_fin).get(67, "0") != papel):
            raise ValueError("Propietario de bloque incorrecto")
        pendientes.remove(nombre)
    if pendientes:
        raise ValueError("Definición de bloque ausente")

    modelo = tablas["BLOCK_RECORD"]["*Model_Space"][5]
    for tipo, datos in secciones_registros["ENTITIES"]:
        entidad = dict(datos)
        if (entidad[330] != modelo or entidad[8] not in tablas["LAYER"]
                or entidad.get(6, "BYLAYER") not in tablas["LTYPE"]):
            raise ValueError("Propietario o referencia de entidad inválido")
        subclases = [v for c, v in datos if c == 100]
        esperadas = {
            "LINE": ["AcDbEntity", "AcDbLine"], "ARC": ["AcDbEntity", "AcDbCircle", "AcDbArc"],
            "TEXT": ["AcDbEntity", "AcDbText", "AcDbText"],
        }
        if subclases != esperadas[tipo] or (tipo == "TEXT" and entidad[7] not in tablas["STYLE"]):
            raise ValueError("Subclase o estilo de entidad inválido")


class TestEstructuraDxf(unittest.TestCase):
    def setUp(self):
        g = geometria()
        g["espacios"][0]["nombre"] = "Baño Ñandú — Álvarez ² · Ω 50%"
        self.contenido = generar_dxf({}, {"geometria": g}, date(2026, 12, 3))
        self.pares = pares_dxf(self.contenido)

    def test_estructura_r2000_y_codificacion(self):
        validar_dxf(self.pares)
        self.assertIn("Baño Ñandú — Álvarez ² · \\U+03A9 50\\U+0025".encode("cp1252"), self.contenido)

    def test_detecta_handle_duplicado_y_problematico(self):
        i = next(i for i, par in enumerate(self.pares) if par == (0, "LINE"))
        j = next(j for j in range(i + 1, len(self.pares)) if self.pares[j] == (0, "LINE"))
        pares = self.pares.copy()
        pares[j + 1] = pares[i + 1]
        with self.assertRaisesRegex(ValueError, "duplicado"):
            validar_dxf(pares)
        pares[j + 1] = (5, "XYZ")
        with self.assertRaisesRegex(ValueError, "inválido"):
            validar_dxf(pares)

    def test_detecta_referencia_rota_y_propietario_valido_pero_incorrecto(self):
        i = next(i for i, par in enumerate(self.pares) if par == (0, "LINE"))
        pares = self.pares.copy()
        pares[i + 2] = (330, "FFFF")
        with self.assertRaisesRegex(ValueError, "Referencia inexistente"):
            validar_dxf(pares)
        bloques = registros(separar_secciones(pares)["BLOCKS"])
        pares[i + 2] = (330, dict(bloques[2][1])[330])
        with self.assertRaisesRegex(ValueError, "entidad inválido"):
            validar_dxf(pares)

    def test_detecta_seccion_truncada_y_layout_cruzado(self):
        with self.assertRaisesRegex(ValueError, "Sección incompleta: OBJECTS"):
            validar_dxf(self.pares[:-2])
        pares = self.pares.copy()
        primero, segundo = [i for i, par in enumerate(pares) if par == (0, "LAYOUT")]
        a = max(i for i in range(primero, segundo) if pares[i][0] == 330)
        b = max(i for i in range(segundo, len(pares)) if pares[i][0] == 330)
        pares[a], pares[b] = pares[b], pares[a]
        with self.assertRaisesRegex(ValueError, "Enlace entre bloque y layout inválido"):
            validar_dxf(pares)
