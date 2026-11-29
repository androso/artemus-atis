"""Pruebas unitarias e integrales para US-02 (Terreno), US-03 (Espacios) y US-04 (Preferencias)."""

from __future__ import annotations

import unittest

from src.bootstrap import crear_aplicacion
from src.controllers import ErrorValidacion


class TestUS02US03US04(unittest.TestCase):
    def setUp(self) -> None:
        self.ctx = crear_aplicacion(db_path=":memory:", jwt_secret="test-secret")
        user = self.ctx.auth_controller.registrar(
            "Propietario Uno", "owner@artemus.app", "Artemus2026!", "PROPIETARIO"
        )["usuario"]
        self.proyecto_id = self.ctx.proyecto_controller.crear_proyecto(
            user["id"], "Casa Prueba", "Proyecto de pruebas"
        )["proyecto"]["id"]

    def tearDown(self) -> None:
        self.ctx.cerrar()

    # === US-02 ===
    def test_us02_rechaza_dimensiones_no_positivas_y_sin_orientacion(self) -> None:
        with self.assertRaises(ErrorValidacion) as ctx:
            self.ctx.terreno_controller.registrar_terreno(
                self.proyecto_id, frente=0, fondo=-5, area_total=-10, orientacion=""
            )
        campos = ctx.exception.errores_campos
        self.assertIn("frente", campos)
        self.assertIn("fondo", campos)
        self.assertIn("area_total", campos)
        self.assertIn("orientacion", campos)

    def test_us02_consistencia_geometrica_advierte_pero_guarda(self) -> None:
        res = self.ctx.terreno_controller.registrar_terreno(
            self.proyecto_id, frente=10.0, fondo=20.0, area_total=260.0, orientacion="NORTE", retiro=1.0
        )
        self.assertTrue(res["ok"])
        self.assertTrue(len(res["advertencias"]) >= 1)
        self.assertIn("Inconsistencia geométrica", res["advertencias"][0])
        self.assertEqual(res["terreno"]["area_construible"], 144.0)  # (10-2)*(20-2)

    def test_us02_terreno_regular_sin_advertencias(self) -> None:
        res = self.ctx.terreno_controller.registrar_terreno(
            self.proyecto_id, frente=12.0, fondo=18.0, area_total=216.0, orientacion="ESTE", retiro=1.0
        )
        self.assertEqual(res["advertencias"], [])
        self.assertEqual(res["terreno"]["orientacion"], "ESTE")

    # === US-03 ===
    def test_us03_crud_catalogo_personalizado_minimos_y_sobreocupacion(self) -> None:
        self.ctx.terreno_controller.registrar_terreno(
            self.proyecto_id, frente=10.0, fondo=12.0, area_total=120.0, orientacion="SUR", retiro=1.0
        )  # construible = 8*10 = 80 m2

        # Rechaza dormitorio principal < 9 m2 y baño completo < 3 m2
        with self.assertRaises(ErrorValidacion):
            self.ctx.espacio_controller.agregar_espacio(
                self.proyecto_id, "Dormitorio Principal", "privada", 1, 7.0
            )
        with self.assertRaises(ErrorValidacion):
            self.ctx.espacio_controller.agregar_espacio(
                self.proyecto_id, "Baño Completo", "servicio", 1, 2.0
            )

        # Agregar espacio de catálogo y personalizado
        e1 = self.ctx.espacio_controller.agregar_espacio(
            self.proyecto_id, "Sala-Comedor", "social", 1, 30.0
        )["espacio"]
        e2 = self.ctx.espacio_controller.agregar_espacio(
            self.proyecto_id, "Taller Creativo", "social", 1, 60.0, es_personalizado=True
        )
        self.assertTrue(e2["espacio"]["es_personalizado"])
        self.assertTrue(e2["ocupacion"]["sobreocupado"])
        self.assertEqual(e2["ocupacion"]["exceso_m2"], 10.0)  # 90 - 80

        # Editar reduce el área y elimina la advertencia
        editado = self.ctx.espacio_controller.editar_espacio(
            self.proyecto_id, e2["espacio"]["id"], "Taller Creativo", "social", 1, 20.0
        )
        self.assertFalse(editado["ocupacion"]["sobreocupado"])

        # Eliminar
        eliminado = self.ctx.espacio_controller.eliminar_espacio(self.proyecto_id, e1["id"])
        self.assertEqual(eliminado["ocupacion"]["area_solicitada_total"], 20.0)

    # === US-04 ===
    def test_us04_preferencias_validacion_y_distribucion_niveles(self) -> None:
        with self.assertRaises(ErrorValidacion) as ctx:
            self.ctx.preferencias_controller.guardar_preferencias(
                self.proyecto_id, estilo="", numero_plantas=5, estacionamientos=-1
            )
        self.assertIn("estilo", ctx.exception.errores_campos)
        self.assertIn("numero_plantas", ctx.exception.errores_campos)
        self.assertIn("estacionamientos", ctx.exception.errores_campos)

        esp = self.ctx.espacio_controller.agregar_espacio(
            self.proyecto_id, "Dormitorio Principal", "privada", 1, 16.0
        )["espacio"]

        pref = self.ctx.preferencias_controller.guardar_preferencias(
            self.proyecto_id,
            estilo="Minimalista",
            numero_plantas=2,
            estacionamientos=2,
            ampliacion=True,
            distribucion_niveles={esp["id"]: 2},
        )
        self.assertTrue(pref["ok"])
        self.assertEqual(pref["preferencias"]["numero_plantas"], 2)
        espacios = self.ctx.espacio_controller.listar_espacios(self.proyecto_id)["espacios"]
        self.assertEqual(espacios[0]["planta_preferida"], 2)


if __name__ == "__main__":
    unittest.main()
