"""Pruebas de vistas (capa_presentacion), seed demo, variantes 2D y aislamiento RBAC."""

from __future__ import annotations

import tempfile
import unittest

from src.bootstrap import crear_aplicacion, poblar_datos_demo
from src.controllers import ErrorAutorizacion
from src.controllers.layout_engine import validar_geometria


class TestVistasDemoYSeguridad(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.ctx = crear_aplicacion(
            db_path=":memory:",
            directorio_exportacion=self.tmpdir.name,
            jwt_secret="demo-test-secret",
        )

    def tearDown(self) -> None:
        self.ctx.cerrar()
        self.tmpdir.cleanup()

    def test_poblar_datos_demo_es_idempotente_y_funcional(self) -> None:
        info1 = poblar_datos_demo(self.ctx)
        info2 = poblar_datos_demo(self.ctx)
        self.assertEqual(info1, info2)

        login_owner = self.ctx.views.frm_login.iniciar_sesion(
            {"correo": "propietario@artemus.app", "contrasena": "Artemus2026!"}
        )
        proyectos = self.ctx.views.frm_terreno.listar_proyectos(login_owner["usuario"])["proyectos"]
        self.assertEqual(len(proyectos), 1)
        pid = proyectos[0]["id"]

        # Probar todas las variantes del generador (0..3) sin solapes
        for _ in range(3):
            res = self.ctx.views.frm_generador_layout.regenerar_layout(pid)
            geom = res["version"]["geometria"]
            t = geom["terreno"]
            self.assertEqual(validar_geometria(geom["espacios"], t["frente"], t["fondo"], t["retiro"]), [])

    def test_aislamiento_entre_propietarios_y_eliminacion(self) -> None:
        u1 = self.ctx.views.frm_login.registrar_usuario(
            {
                "nombre_completo": "Propietario A",
                "correo": "a@artemus.app",
                "contrasena": "Artemus2026!",
                "rol": "PROPIETARIO",
            }
        )["usuario"]
        u2 = self.ctx.views.frm_login.registrar_usuario(
            {
                "nombre_completo": "Propietario B",
                "correo": "b@artemus.app",
                "contrasena": "Artemus2026!",
                "rol": "PROPIETARIO",
            }
        )["usuario"]

        pid = self.ctx.views.frm_terreno.crear_proyecto(u1, {"nombre": "Casa Privada A"})["proyecto"]["id"]

        # Propietario B no puede acceder ni eliminar el proyecto de A
        with self.assertRaises(ErrorAutorizacion):
            self.ctx.views.frm_terreno.obtener_proyecto(pid, u2)
        with self.assertRaises(ErrorAutorizacion):
            self.ctx.views.frm_terreno.eliminar_proyecto(pid, u2)

        # Propietario A sí puede eliminarlo
        res_del = self.ctx.views.frm_terreno.eliminar_proyecto(pid, u1)
        self.assertTrue(res_del["ok"])
        self.assertEqual(self.ctx.views.frm_terreno.listar_proyectos(u1)["proyectos"], [])

    def test_exportacion_multiplanta_pdf_y_dxf(self) -> None:
        u = self.ctx.views.frm_login.registrar_usuario(
            {
                "nombre_completo": "Propietario Multi",
                "correo": "multi@artemus.app",
                "contrasena": "Artemus2026!",
                "rol": "PROPIETARIO",
            }
        )["usuario"]
        pid = self.ctx.views.frm_terreno.crear_proyecto(u, {"nombre": "Casa Dos Plantas"})["proyecto"]["id"]
        self.ctx.views.frm_terreno.guardar_terreno(
            pid, {"frente": 10.0, "fondo": 14.0, "area_total": 140.0, "retiro": 1.0, "orientacion": "SUR"}
        )
        self.ctx.views.frm_espacios.agregar_espacio(
            pid, {"tipo": "Sala-Comedor", "zona": "social", "cantidad": 1, "area_deseada": 24.0, "planta_preferida": 1}
        )
        self.ctx.views.frm_espacios.agregar_espacio(
            pid, {"tipo": "Cocina", "zona": "servicio", "cantidad": 1, "area_deseada": 10.0, "planta_preferida": 1}
        )
        self.ctx.views.frm_espacios.agregar_espacio(
            pid, {"tipo": "Baño Completo", "zona": "servicio", "cantidad": 1, "area_deseada": 4.5, "planta_preferida": 1}
        )
        self.ctx.views.frm_espacios.agregar_espacio(
            pid, {"tipo": "Dormitorio Principal", "zona": "privada", "cantidad": 1, "area_deseada": 16.0, "planta_preferida": 2}
        )
        self.ctx.views.frm_espacios.agregar_espacio(
            pid, {"tipo": "Dormitorio Secundario", "zona": "privada", "cantidad": 2, "area_deseada": 11.0, "planta_preferida": 2}
        )
        self.ctx.views.frm_espacios.guardar_preferencias(
            pid, {"estilo": "Tropical", "numero_plantas": 2, "estacionamientos": 1, "ampliacion": False}
        )
        resumen = self.ctx.views.frm_espacios.consultar_resumen(pid)["resumen"]
        self.assertTrue(resumen["requisitos_completos"])

        v1 = self.ctx.views.frm_generador_layout.generar_layout(pid)["version"]
        self.ctx.views.frm_generador_layout.aceptar_version(pid, v1["id"], confirmado=True)

        pdf = self.ctx.views.frm_generador_layout.exportar_archivo(pid, "PDF")
        self.assertIn(b"PLANTA 1 DE 2", pdf["contenido"])
        self.assertIn(b"PLANTA 2 DE 2", pdf["contenido"])

        dxf = self.ctx.views.frm_generador_layout.exportar_archivo(pid, "DXF")
        dxf_txt = dxf["contenido"].decode("utf-8")
        self.assertIn("PLANTA 1 - ESCALA 1:1", dxf_txt)
        self.assertIn("PLANTA 2 - ESCALA 1:1", dxf_txt)


if __name__ == "__main__":
    unittest.main()
