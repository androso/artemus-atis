"""Pruebas de archivos técnicos y del flujo de descarga de propuestas aceptadas."""

from datetime import date, datetime, timedelta, timezone
import http.client
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import test_us05_us06_us07_layout as layout
from src.controllers.exportacion_controller import ExportacionController
from src.controllers.exportacion_formatos import generar_dxf
from src.controllers.exportacion_pdf import generar_pdf
from src.controllers.layout_engine import generar_geometria_2d
from src.views.web_server import COOKIE_NAME


def geometria():
    recintos = [
        {"nombre": "Sala", "x": 1.25, "y": 2, "ancho": 4, "alto": 3, "planta": 1},
        {"nombre": "Dormitorio", "x": 1.25, "y": 2, "ancho": 4, "alto": 3, "planta": 2},
    ]
    fila = {"nombre": "Sala", "planta": 1, "area_solicitada": 13, "area_obtenida": 12, "diferencia": -1}
    return {
        "terreno": {"frente": 10, "fondo": 15, "area_total": 150, "orientacion": "SUR", "retiro": 1},
        "numero_plantas": 2, "estilo": "Moderno", "ampliacion": True, "estacionamientos": 1,
        "espacios": recintos,
        "puertas": [{"planta": 1, "x": 2, "y": 2, "ancho": 1, "orientacion": "horizontal", "tipo": "puerta"}],
        "ventanas": [{"planta": 2, "x": 2, "y": 5, "ancho": 1.5, "orientacion": "horizontal"}],
        "balance_areas": {
            "detalle": [{**fila, "nombre": f"Recinto {i}"} for i in range(85)],
            "total_solicitada": 1105, "total_obtenida": 1020, "total_circulacion": 0, "total_construida": 1020,
        },
    }


class TestFormatos(unittest.TestCase):
    def setUp(self):
        self.proyecto = {"nombre": "Casa Álvarez (norte)", "descripcion": "Descripción del proyecto"}
        self.version = {"codigo_version": "v2.1", "geometria": geometria()}
        self.fecha = date(2026, 12, 3)

    def test_pdf_objetos_streams_paginacion_y_planos(self):
        contenido = generar_pdf(self.proyecto, self.version, self.fecha)
        self.assertTrue(contenido.startswith(b"%PDF-1.4\n"))
        final = re.search(rb"startxref\n(\d+)\n%%EOF\n$", contenido)
        self.assertIsNotNone(final)
        referencias = contenido[int(final[1]):].splitlines()
        self.assertEqual(referencias[0], b"xref")
        cantidad = int(referencias[1].split()[1])
        for numero, entrada in enumerate(referencias[3:2 + cantidad], 1):
            self.assertTrue(contenido[int(entrada[:10]):].startswith(f"{numero} 0 obj\n".encode()))
        streams = re.findall(rb"/Length (\d+) >>\nstream\n(.*?)endstream", contenido, re.S)
        for largo, stream in streams:
            self.assertEqual(int(largo), len(stream))
        planos = [stream for _, stream in streams if b"Planta Arquitect" in stream]
        self.assertEqual(len(planos), 2)
        self.assertIn(b"Planta 1", planos[0])
        self.assertIn(b"Planta 2", planos[1])
        res = [stream for _, stream in streams if b"Resumen de requerimientos" in stream]
        self.assertGreater(len(res), 1)
        self.assertIn(b"Recinto 84", res[-1])
        self.assertIn(b"03/12/2026", contenido)
        self.assertIn(b"/MediaBox [0 0 595.276 841.89]", contenido)
        for numero, (_, stream) in enumerate(streams, 1):
            self.assertIn("Sistema de diseño arquitectónico".encode("cp1252"), stream)
            self.assertIn(f"Página {numero} de {len(streams)}".encode("cp1252"), stream)
        for stream in res:
            for titulo in ("Nombre del espacio", "Cantidad", "Área unitaria", "Área total"):
                self.assertIn(titulo.encode("cp1252"), stream)

    def test_pdf_una_planta_suma_unidades_y_conserva_acentos(self):
        g = generar_geometria_2d(layout.TERRENO_BASE, layout.ESPACIOS_CASA, layout._preferencias())
        contenido = generar_pdf(self.proyecto, {**self.version, "geometria": g}, self.fecha)
        self.assertEqual(contenido.count(b"Planta Arquitect"), 1)
        self.assertIn("Casa Álvarez \\(norte\\)".encode("cp1252"), contenido)
        self.assertIn("Baño Completo".encode("cp1252"), contenido)
        self.assertIn("96.00 m²".encode("cp1252"), contenido)
        self.assertIn(b"Cuadro de", contenido)

    def test_pdf_terreno_ancho_o_angosto_conserva_escala_y_margenes(self):
        nombre = "Ñandú y diseño de habitación (ÁÉÍÓÚ) " + "Terraza panorámica " * 4
        for frente, fondo in ((100, 5), (5, 100)):
            with self.subTest(frente=frente, fondo=fondo):
                g = geometria()
                g["terreno"].update(frente=frente, fondo=fondo, area_total=frente * fondo)
                g["espacios"][0].update(nombre=nombre, ancho=2, alto=2)
                g["espacios"][1].update(ancho=2, alto=2)
                g["ventanas"][0]["y"] = 4
                contenido = generar_pdf({**self.proyecto, "nombre": nombre}, {**self.version, "geometria": g}, self.fecha)
                planos = [flujo for flujo in re.findall(rb"stream\n(.*?)endstream", contenido, re.S)
                          if b"Planta Arquitect" in flujo]
                self.assertEqual(len(planos), 2)
                for plano in planos:
                    # El rectángulo blanco representa el terreno a una única escala en ambos ejes.
                    rect = re.search(rb"1\.00000 1\.00000 1\.00000 rg ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+) re f", plano)
                    x, y, ancho, alto = map(float, rect.groups())
                    self.assertAlmostEqual(ancho / frente, alto / fondo, places=3)
                    self.assertGreaterEqual(min(x, y), 42.51)
                    self.assertLess(x + ancho, 595.276 - 42.51)
                    self.assertLess(y + alto, 841.89 - 42.51)
                self.assertIn("Ñandú y diseño de habitación".encode("cp1252"), contenido)
                self.assertIn(b"Referencias del plano", contenido)

    def test_dxf_secciones_capas_unidades_y_desplazamiento(self):
        contenido = generar_dxf(self.proyecto, self.version, self.fecha)
        lineas = contenido.decode("ascii").splitlines()
        pares = list(zip(lineas[::2], lineas[1::2], strict=True))
        self.assertEqual(pares[-1], ("0", "EOF"))
        secciones = [pares[i + 1][1] for i, par in enumerate(pares) if par == ("0", "SECTION")]
        self.assertEqual(secciones, ["HEADER", "CLASSES", "TABLES", "BLOCKS", "ENTITIES", "OBJECTS"])
        self.assertEqual(pares[pares.index(("9", "$INSUNITS")) + 1], ("70", "6"))
        for capa in ("MUROS", "PUERTAS", "VENTANAS", "TEXTOS", "COTAS", "TERRENO"):
            self.assertIn(("2", capa), pares)
        for etiqueta in ("Planta 1", "Planta 2"):
            self.assertIn(("1", etiqueta), pares)
        lineas_dxf = []
        entidad = {}
        for codigo, valor in pares:
            if codigo == "0":
                if entidad.get("0") == "LINE":
                    lineas_dxf.append(entidad)
                entidad = {}
            entidad[codigo] = valor
        bordes = [tuple(float(e[k]) for k in ("10", "20", "11", "21"))
                  for e in lineas_dxf if e.get("8") == "TERRENO"]
        self.assertIn((0, 0, 10, 0), bordes)
        self.assertIn((13, 0, 23, 0), bordes)
        muros = [tuple(float(e[k]) for k in ("10", "20", "11", "21"))
                 for e in lineas_dxf if e.get("8") == "MUROS"]
        self.assertIn((1.25, 2, 1.25, 5), muros)
        self.assertIn((14.25, 2, 14.25, 5), muros)


    def test_exporta_estacionamientos_y_reserva_del_plano_aceptado(self):
        g = geometria()
        g["estacionamientos_geom"] = [{"planta": 1, "x": 6, "y": 2, "ancho": 2.5, "alto": 5, "etiqueta": "Estac. 1"}]
        g["zona_ampliacion"] = {"planta": 1, "x": 1, "y": 8, "ancho": 3, "alto": 4, "etiqueta": "Reserva Ampliación Futura"}
        v = {**self.version, "geometria": g}
        pdf = generar_pdf(self.proyecto, v, self.fecha)
        dxf = generar_dxf(self.proyecto, v, self.fecha)
        for palabra in ("Estac. 1", "Reserva", "Ampliación", "Futura"):
            self.assertTrue(palabra.encode("cp1252") in pdf, f"Falta {palabra} en el PDF")
        pares = list(zip(dxf.decode("cp1252").splitlines()[::2], dxf.decode("cp1252").splitlines()[1::2]))
        for capa, etiqueta in (("ESTACIONAMIENTOS", "Estac. 1"), ("AMPLIACION", "Reserva Ampliación Futura")):
            self.assertIn(("8", capa), pares)
            self.assertIn(("1", etiqueta), pares)


class TestDescargas(layout._ServidorPropuestaHTTP):
    def setUp(self):
        directorio = self.enterContext(TemporaryDirectory())
        self.exports = Path(directorio) / "exports"
        with patch("src.bootstrap.ExportacionController",
                   side_effect=lambda bd, exports="exports": ExportacionController(bd, self.exports)):
            super().setUp()
        self.base = f"/api/proyectos/{self.proyecto_id}"
        self._preparar_proyecto()
        status, datos = self._generar()
        self.assertEqual(status, 201, datos)
        self.version = datos["version"]
        self.vid = self.version["version_id"]

    def descargar(self, ruta, cookie=None):
        headers = {"Cookie": f"{COOKIE_NAME}={cookie}"} if cookie else {}
        conexion = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        try:
            conexion.request("GET", ruta, headers=headers)
            respuesta = conexion.getresponse()
            return respuesta.status, dict(respuesta.getheaders()), respuesta.read()
        finally:
            conexion.close()

    def aceptar(self):
        status, body, _ = self._request("POST", f"{self.base}/versiones/{self.vid}/aceptar",
                                        {"confirmado": True}, self.duena)
        self.assertEqual(status, 200, body)

    def test_autenticacion_borrador_y_propietario_ajeno(self):
        for formato in ("pdf", "dxf"):
            ruta = f"{self.base}/exportar/{formato}"
            for cookie, status in ((None, 401), (self.otro, 404), (self.duena, 422), (self.arquitecto, 422)):
                self.assertEqual(self.descargar(ruta, cookie)[0], status)
            self.assertEqual(self.descargar(f"{ruta}?version_id={self.vid}", self.duena)[0], 422)
            self.assertEqual(self.descargar(f"{ruta}?version_id=", self.duena)[0], 400)
        self.assertFalse(self.exports.exists())

    def test_aceptada_descargable_para_ambos_roles_sin_mutaciones(self):
        self.aceptar()
        with patch("src.controllers.exportacion_controller.datetime", wraps=datetime) as reloj:
            reloj.now.return_value = datetime(2026, 12, 3, tzinfo=timezone(timedelta(hours=-6)))
            for cookie in (self.duena, self.arquitecto):
                for formato in ("pdf", "dxf"):
                    query = f"?version_id={self.vid}" if formato == "pdf" else ""
                    status, headers, contenido = self.descargar(f"{self.base}/exportar/{formato}{query}", cookie)
                    self.assertEqual(status, 200, contenido)
                    nombre = f"Casa_Ana_v1_20261203.{formato}"
                    self.assertEqual(headers["Content-Disposition"], f'attachment; filename="{nombre}"')
                    self.assertEqual(headers["Content-Type"], f"application/{formato}")
                    self.assertEqual(int(headers["Content-Length"]), len(contenido))
                    self.assertEqual((self.exports / self.proyecto_id / self.vid / nombre).read_bytes(), contenido)
        _, datos, _ = self._request("GET", self.ruta, cookie=self.duena)
        self.assertEqual(datos["version_activa"]["geometria"], self.version["geometria"])
        self.assertEqual(datos["version_activa"]["estado"], "ACEPTADA")
        self.assertEqual(self._estado_proyecto(), "ACEPTADA_PENDIENTE_REVISION")

    def test_restaurar_borrador_no_cambia_exportacion_aceptada(self):
        self.aceptar()
        for formato in ("pdf", "dxf"):
            ruta = f"{self.base}/exportar/{formato}"
            self.assertEqual(self.descargar(ruta, self.duena)[0], 200)
        status, resultado, _ = self._request("POST", f"{self.base}/versiones/{self.vid}/restaurar", cookie=self.duena)
        self.assertEqual(status, 201, resultado)
        borrador = resultado["version"]["version_id"]
        for formato in ("pdf", "dxf"):
            ruta = f"{self.base}/exportar/{formato}"
            status, encabezados, contenido = self.descargar(ruta, self.arquitecto)
            self.assertEqual(status, 200, contenido)
            self.assertIn("_v1_", encabezados["Content-Disposition"])
            self.assertEqual(self.descargar(f"{ruta}?version_id={borrador}", self.duena)[0], 422)

    def test_version_ajena_y_proyecto_inexistente_o_eliminado(self):
        self.aceptar()
        _, datos, _ = self._request("POST", "/api/proyectos", {"nombre": "Otro proyecto"}, self.duena)
        otro_id = datos["proyecto"]["proyecto_id"]
        self.assertEqual(self.descargar(f"/api/proyectos/{otro_id}/exportar/pdf?version_id={self.vid}", self.duena)[0], 404)
        self.assertEqual(self.descargar("/api/proyectos/no-existe/exportar/dxf", self.duena)[0], 404)
        self.assertEqual(self._request("DELETE", self.base, cookie=self.duena)[0], 200)
        self.assertEqual(self.descargar(f"{self.base}/exportar/pdf", self.arquitecto)[0], 404)
