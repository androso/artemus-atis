"""Pruebas avanzadas: concurrencia, escaleras alineadas, ampliación, comparador y seguridad HTTP."""

from __future__ import annotations

import concurrent.futures
import copy
import json
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from src.bootstrap import crear_aplicacion
from src.views.web_server import crear_servidor_http


class TestCaracteristicasAvanzadas(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.ctx = crear_aplicacion(
            db_path=":memory:",
            directorio_exportacion=self.tmpdir.name,
            jwt_secret="adv-secret",
        )
        self.owner = self.ctx.auth_controller.registrar(
            "Propietario Avanzado", "adv.owner@artemus.app", "Artemus2026!", "PROPIETARIO"
        )["usuario"]
        self.arch = self.ctx.auth_controller.registrar(
            "Arq. Avanzado", "adv.arch@artemus.app", "Artemus2026!", "ARQUITECTO"
        )["usuario"]

    def tearDown(self) -> None:
        self.ctx.cerrar()
        self.tmpdir.cleanup()

    def _crear_proyecto_completo(self, nombre: str, plantas: int = 2, ampliacion: bool = True, estac: int = 2) -> str:
        pid = self.ctx.proyecto_controller.crear_proyecto(self.owner["id"], nombre)["proyecto"]["id"]
        self.ctx.terreno_controller.registrar_terreno(
            pid, frente=14.0, fondo=22.0, area_total=308.0, orientacion="NORTE", retiro=1.0
        )
        self.ctx.espacio_controller.agregar_espacio(pid, "Sala-Comedor", "social", 1, 26.0, planta_preferida=1)
        self.ctx.espacio_controller.agregar_espacio(pid, "Cocina", "servicio", 1, 12.0, planta_preferida=1)
        self.ctx.espacio_controller.agregar_espacio(pid, "Baño Completo", "servicio", 1, 5.0, planta_preferida=1)
        self.ctx.espacio_controller.agregar_espacio(pid, "Dormitorio Principal", "privada", 1, 16.0, planta_preferida=plantas)
        self.ctx.espacio_controller.agregar_espacio(pid, "Dormitorio Secundario", "privada", 2, 12.0, planta_preferida=plantas)
        self.ctx.preferencias_controller.guardar_preferencias(
            pid, estilo="Moderno", numero_plantas=plantas, estacionamientos=estac, ampliacion=ampliacion
        )
        return pid

    def test_escalera_alineada_verticalmente_ampliacion_y_estacionamientos(self) -> None:
        pid = self._crear_proyecto_completo("Casa Multi Completa", plantas=2, ampliacion=True, estac=2)
        v1 = self.ctx.propuesta_controller.generar_propuesta(pid)["version"]
        geom = v1["geometria"]

        escaleras = [e for e in geom["espacios"] if e["tipo"] == "Escalera"]
        self.assertEqual(len(escaleras), 2)
        self.assertEqual(
            (escaleras[0]["x"], escaleras[0]["y"], escaleras[0]["ancho"], escaleras[0]["alto"]),
            (escaleras[1]["x"], escaleras[1]["y"], escaleras[1]["ancho"], escaleras[1]["alto"]),
        )

        self.assertIsNotNone(geom["zona_ampliacion"])
        self.assertGreaterEqual(geom["zona_ampliacion"]["area"], 6.0)
        self.assertEqual(len(geom["estacionamientos_geom"]), 2)

        # Aceptar, revisar y verificar que PDF y DXF reflejan ampliación, estacionamiento y dictamen
        self.ctx.propuesta_controller.aceptar_propuesta(pid, v1["id"], confirmado=True)
        self.ctx.revision_controller.registrar_revision(
            pid, self.arch, "APROBADO", "Escaleras correctamente alineadas entre niveles."
        )
        pdf = self.ctx.exportacion_controller.exportar(pid, "PDF")["contenido"]
        self.assertIn(b"Ampliacion Futura", pdf)
        self.assertIn(b"Estac. 1", pdf)
        self.assertIn(b"Revision Tecnica", pdf)

        dxf = self.ctx.exportacion_controller.exportar(pid, "DXF")["contenido"].decode("utf-8")
        self.assertIn("AMPLIACION FUTURA", dxf)
        self.assertIn("Estac. 1", dxf)

    def test_recalculo_aberturas_al_editar_y_comparador_versiones(self) -> None:
        pid = self._crear_proyecto_completo("Casa Editable", plantas=1, ampliacion=False, estac=0)
        v1 = self.ctx.propuesta_controller.generar_propuesta(pid)["version"]

        # Redimensionar primer recinto y verificar recálculo de aberturas
        espacios_ed = copy.deepcopy(v1["geometria"]["espacios"])
        espacios_ed[0]["ancho"] = max(1.5, round(espacios_ed[0]["ancho"] - 0.5, 2))
        v2 = self.ctx.propuesta_controller.editar_layout(pid, v1["id"], espacios_ed)["version"]
        self.assertIn("puertas", v2["geometria"])
        self.assertIn("ventanas", v2["geometria"])
        self.assertGreater(len(v2["geometria"]["ventanas"]), 0)

        # Comparar v1 vs v2
        comp = self.ctx.propuesta_controller.comparar_versiones(pid, v1["id"], v2["id"])
        self.assertTrue(comp["ok"])
        self.assertEqual(comp["comparacion"]["version_a"]["numero"], 1)
        self.assertEqual(comp["comparacion"]["version_b"]["numero"], 2)
        self.assertNotEqual(comp["comparacion"]["delta_total"], 0.0)

    def test_paginacion_pdf_con_muchos_espacios(self) -> None:
        pid = self.ctx.proyecto_controller.crear_proyecto(self.owner["id"], "Residencia Grande")["proyecto"]["id"]
        self.ctx.terreno_controller.registrar_terreno(
            pid, frente=24.0, fondo=28.0, area_total=672.0, orientacion="ESTE", retiro=1.0
        )
        self.ctx.espacio_controller.agregar_espacio(pid, "Sala-Comedor", "social", 1, 32.0)
        self.ctx.espacio_controller.agregar_espacio(pid, "Cocina", "servicio", 1, 14.0)
        self.ctx.espacio_controller.agregar_espacio(pid, "Dormitorio Principal", "privada", 1, 18.0)
        self.ctx.espacio_controller.agregar_espacio(pid, "Dormitorio Secundario", "privada", 8, 12.0)
        self.ctx.espacio_controller.agregar_espacio(pid, "Baño Completo", "servicio", 6, 5.0)
        self.ctx.espacio_controller.agregar_espacio(pid, "Estudio", "social", 2, 10.0)
        self.ctx.preferencias_controller.guardar_preferencias(
            pid, estilo="Contemporáneo", numero_plantas=1, estacionamientos=2, ampliacion=False
        )
        v1 = self.ctx.propuesta_controller.generar_propuesta(pid)["version"]
        self.ctx.propuesta_controller.aceptar_propuesta(pid, v1["id"], confirmado=True)
        pdf = self.ctx.exportacion_controller.exportar(pid, "PDF")["contenido"]
        self.assertIn(b"continuacion", pdf)

    def test_concurrencia_transacciones_multiples_hilos(self) -> None:
        pids = [self._crear_proyecto_completo(f"Casa Hilo {i}", plantas=1) for i in range(6)]

        def _generar(pid: str) -> int:
            return self.ctx.propuesta_controller.generar_propuesta(pid)["version"]["numero"]

        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            resultados = list(pool.map(_generar, pids))
        self.assertEqual(resultados, [1, 1, 1, 1, 1, 1])

    def test_cabeceras_seguridad_json_invalido_y_endpoint_comparar(self) -> None:
        server = crear_servidor_http(self.ctx.views, host="127.0.0.1", port=0)
        port = server.server_address[1]
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            # 1) Cabeceras de seguridad en GET /api/health
            with urlopen(f"http://127.0.0.1:{port}/api/health", timeout=5) as resp:
                self.assertEqual(resp.headers.get("X-Content-Type-Options"), "nosniff")
                self.assertEqual(resp.headers.get("X-Frame-Options"), "DENY")
                self.assertEqual(resp.headers.get("Referrer-Policy"), "no-referrer")

            # 2) JSON mal formado -> 400 Bad Request
            bad_req = Request(
                f"http://127.0.0.1:{port}/api/auth/login",
                data=b"{json-roto",
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with self.assertRaises(HTTPError) as err_ctx:
                urlopen(bad_req, timeout=5)
            try:
                self.assertEqual(err_ctx.exception.code, 400)
                body = json.loads(err_ctx.exception.read())
                self.assertIn("mal formado", body["error"])
            finally:
                err_ctx.exception.close()

            # 3) Endpoint /propuesta/comparar
            login = self.ctx.auth_controller.iniciar_sesion("adv.owner@artemus.app", "Artemus2026!")
            pid = self._crear_proyecto_completo("Casa Cmp HTTP", plantas=1)
            v1 = self.ctx.propuesta_controller.generar_propuesta(pid)["version"]
            v2 = self.ctx.propuesta_controller.regenerar_propuesta(pid)["version"]

            cmp_req = Request(
                f"http://127.0.0.1:{port}/api/proyectos/{pid}/propuesta/comparar?v1={v1['id']}&v2={v2['id']}",
                headers={"Authorization": f"Bearer {login['token']}"},
            )
            with urlopen(cmp_req, timeout=5) as resp:
                data = json.loads(resp.read())
                self.assertTrue(data["ok"])
                self.assertEqual(data["comparacion"]["version_a"]["numero"], 1)
                self.assertEqual(data["comparacion"]["version_b"]["numero"], 2)
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
