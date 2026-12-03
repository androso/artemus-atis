"""Pruebas unitarias e integrales para US-05 (Generación 2D y Transacción), US-06 y US-07."""

from __future__ import annotations

import copy
import unittest

from src.bootstrap import crear_aplicacion
from src.controllers import ErrorNegocio, ErrorValidacion
from src.controllers.layout_engine import validar_geometria


class TestUS05US06US07Layout(unittest.TestCase):
    def setUp(self) -> None:
        self.ctx = crear_aplicacion(db_path=":memory:", jwt_secret="test-secret")
        user = self.ctx.auth_controller.registrar(
            "Anderson Fuentes", "anderson@artemus.app", "Artemus2026!", "PROPIETARIO"
        )["usuario"]
        self.proyecto_id = self.ctx.proyecto_controller.crear_proyecto(
            user["id"], "Residencia El Roble", "Vivienda familiar"
        )["proyecto"]["id"]

    def tearDown(self) -> None:
        self.ctx.cerrar()

    def _cargar_proyecto_valido(self, plantas: int = 1) -> None:
        self.ctx.terreno_controller.registrar_terreno(
            self.proyecto_id, frente=12.0, fondo=18.0, area_total=216.0, orientacion="NORTE", retiro=1.0
        )  # 10x16 = 160 m2 construibles por planta
        self.ctx.espacio_controller.agregar_espacio(self.proyecto_id, "Sala-Comedor", "social", 1, 26.0, planta_preferida=1)
        self.ctx.espacio_controller.agregar_espacio(self.proyecto_id, "Cocina", "servicio", 1, 12.0, planta_preferida=1)
        self.ctx.espacio_controller.agregar_espacio(self.proyecto_id, "Dormitorio Principal", "privada", 1, 16.0, planta_preferida=plantas)
        self.ctx.espacio_controller.agregar_espacio(self.proyecto_id, "Dormitorio Secundario", "privada", 2, 12.0, planta_preferida=plantas)
        self.ctx.espacio_controller.agregar_espacio(self.proyecto_id, "Baño Completo", "servicio", 2, 5.0, planta_preferida=1)
        self.ctx.preferencias_controller.guardar_preferencias(
            self.proyecto_id, estilo="Moderno", numero_plantas=plantas, estacionamientos=2, ampliacion=True
        )

    def test_us05_bloquea_cuando_faltan_requisitos(self) -> None:
        with self.assertRaises(ErrorValidacion) as ctx:
            self.ctx.propuesta_controller.generar_propuesta(self.proyecto_id)
        self.assertTrue(len(ctx.exception.detalles["pendientes"]) >= 3)

    def test_us05_rollback_en_sobreocupacion_practica_06(self) -> None:
        """Caso de error explícito de Práctica 06: rollback atómico sin escribir nada."""
        self.ctx.terreno_controller.registrar_terreno(
            self.proyecto_id, frente=8.0, fondo=10.0, area_total=80.0, orientacion="NORTE", retiro=1.0
        )  # 6x8 = 48 m2 construibles
        self.ctx.espacio_controller.agregar_espacio(self.proyecto_id, "Sala-Comedor", "social", 1, 30.0)
        self.ctx.espacio_controller.agregar_espacio(self.proyecto_id, "Dormitorio Principal", "privada", 2, 20.0)
        self.ctx.espacio_controller.agregar_espacio(self.proyecto_id, "Baño Completo", "servicio", 1, 5.0)
        self.ctx.preferencias_controller.guardar_preferencias(
            self.proyecto_id, estilo="Moderno", numero_plantas=1, estacionamientos=0, ampliacion=False
        )

        with self.assertRaises(ErrorNegocio) as ctx:
            self.ctx.propuesta_controller.generar_propuesta(self.proyecto_id)
        self.assertIn("superan el área construible", ctx.exception.mensaje)

        # Verificar que el rollback no dejó ninguna propuesta ni versión ni cambió el estado
        estado_prop = self.ctx.propuesta_controller.listar_versiones(self.proyecto_id)
        self.assertIsNone(estado_prop["propuesta"])
        self.assertEqual(estado_prop["versiones"], [])

    def test_us05_generacion_sin_solapes_y_version_1_multiplanta(self) -> None:
        self._cargar_proyecto_valido(plantas=2)
        res = self.ctx.propuesta_controller.generar_propuesta(self.proyecto_id)
        self.assertTrue(res["ok"])
        self.assertEqual(res["mensaje"], "Propuesta generada. Se creó la versión 1.")
        v1 = res["version"]
        self.assertEqual(v1["numero"], 1)
        self.assertEqual(v1["estado"], "BORRADOR")

        geom = v1["geometria"]
        conflictos = validar_geometria(geom["espacios"], 12.0, 18.0, 1.0)
        self.assertEqual(conflictos, [])
        plantas_presentes = {e["planta"] for e in geom["espacios"]}
        self.assertEqual(plantas_presentes, {1, 2})
        self.assertGreater(geom["balance_areas"]["total_obtenida"], 0)

    def test_us06_edicion_colisiones_regeneracion_y_restauracion_inmutable(self) -> None:
        self._cargar_proyecto_valido(plantas=1)
        v1 = self.ctx.propuesta_controller.generar_propuesta(self.proyecto_id)["version"]

        # 1) Provocar colisión moviendo habitación 1 encima de habitación 0 -> debe bloquearse
        espacios_colision = copy.deepcopy(v1["geometria"]["espacios"])
        espacios_colision[1]["x"] = espacios_colision[0]["x"]
        espacios_colision[1]["y"] = espacios_colision[0]["y"]
        with self.assertRaises(ErrorNegocio) as ctx:
            self.ctx.propuesta_controller.editar_layout(self.proyecto_id, v1["id"], espacios_colision)
        self.assertTrue(any(c["tipo"] == "SOLAPE" for c in ctx.exception.detalles["conflictos"]))

        # 2) Provocar invasión de retiro -> debe bloquearse
        espacios_fuera = copy.deepcopy(v1["geometria"]["espacios"])
        espacios_fuera[0]["x"] = 0.0  # menor que retiro 1.0
        with self.assertRaises(ErrorNegocio) as ctx2:
            self.ctx.propuesta_controller.editar_layout(self.proyecto_id, v1["id"], espacios_fuera)
        self.assertTrue(any(c["tipo"] == "FUERA_DE_LIMITES" for c in ctx2.exception.detalles["conflictos"]))

        # 3) Edición válida -> crea versión 2 sin borrar v1
        espacios_validos = copy.deepcopy(v1["geometria"]["espacios"])
        espacios_validos[0]["ancho"] = max(1.0, round(espacios_validos[0]["ancho"] - 0.5, 2))
        v2 = self.ctx.propuesta_controller.editar_layout(self.proyecto_id, v1["id"], espacios_validos)["version"]
        self.assertEqual(v2["numero"], 2)

        # 4) Regenerar -> crea versión 3 alternativa
        v3 = self.ctx.propuesta_controller.regenerar_propuesta(self.proyecto_id)["version"]
        self.assertEqual(v3["numero"], 3)

        # 5) Restaurar v1 -> crea versión 4 preservando v1..v3 intactas
        v4 = self.ctx.propuesta_controller.restaurar_version(self.proyecto_id, v1["id"])["version"]
        self.assertEqual(v4["numero"], 4)
        self.assertEqual(v4["geometria"]["restaurada_desde"], 1)

        historial = self.ctx.propuesta_controller.listar_versiones(self.proyecto_id)["versiones"]
        self.assertEqual([v["numero"] for v in historial], [1, 2, 3, 4])

    def test_us07_aceptacion_requiere_confirmacion_y_congela_version(self) -> None:
        self._cargar_proyecto_valido(plantas=1)
        v1 = self.ctx.propuesta_controller.generar_propuesta(self.proyecto_id)["version"]

        # Sin confirmación explícita -> error
        with self.assertRaises(ErrorValidacion):
            self.ctx.propuesta_controller.aceptar_propuesta(self.proyecto_id, v1["id"], confirmado=False)

        # Con confirmación explícita -> congelada en solo lectura y pendiente de revisión
        acep = self.ctx.propuesta_controller.aceptar_propuesta(self.proyecto_id, v1["id"], confirmado=True)
        self.assertTrue(acep["ok"])
        self.assertEqual(acep["version"]["estado"], "ACEPTADA")
        self.assertEqual(acep["propuesta"]["estado"], "ACEPTADA_PENDIENTE_REVISION")

        # Intentar editar la versión aceptada -> bloqueado
        with self.assertRaises(ErrorNegocio):
            self.ctx.propuesta_controller.editar_layout(
                self.proyecto_id, v1["id"], v1["geometria"]["espacios"]
            )


if __name__ == "__main__":
    unittest.main()
