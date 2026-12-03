"""Pruebas unitarias e integrales para US-08 (PDF/DXF), US-09 (Revisión) y US-10 (Resumen)."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from src.bootstrap import crear_aplicacion
from src.controllers import ErrorAutorizacion, ErrorNegocio, ErrorValidacion


class TestUS08US09US10(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.ctx = crear_aplicacion(
            db_path=":memory:",
            directorio_exportacion=self.tmpdir.name,
            jwt_secret="test-secret",
        )
        self.owner = self.ctx.auth_controller.registrar(
            "Elmer Garcia", "elmer@artemus.app", "Artemus2026!", "PROPIETARIO"
        )["usuario"]
        self.architect = self.ctx.auth_controller.registrar(
            "Arq. Isaac Medrano", "isaac@artemus.app", "Artemus2026!", "ARQUITECTO"
        )["usuario"]
        self.proyecto_id = self.ctx.proyecto_controller.crear_proyecto(
            self.owner["id"], "Casa San Miguel", "Proyecto residencial completo"
        )["proyecto"]["id"]

    def tearDown(self) -> None:
        self.ctx.cerrar()
        self.tmpdir.cleanup()

    def _preparar_propuesta_completa(self, aceptar: bool = True) -> dict:
        self.ctx.terreno_controller.registrar_terreno(
            self.proyecto_id, frente=12.0, fondo=18.0, area_total=216.0, orientacion="OESTE", retiro=1.0
        )
        self.ctx.espacio_controller.agregar_espacio(self.proyecto_id, "Sala-Comedor", "social", 1, 26.0)
        self.ctx.espacio_controller.agregar_espacio(self.proyecto_id, "Cocina", "servicio", 1, 10.0)
        self.ctx.espacio_controller.agregar_espacio(self.proyecto_id, "Dormitorio Principal", "privada", 1, 16.0)
        self.ctx.espacio_controller.agregar_espacio(self.proyecto_id, "Baño Completo", "servicio", 1, 5.0)
        self.ctx.preferencias_controller.guardar_preferencias(
            self.proyecto_id, estilo="Contemporáneo", numero_plantas=1, estacionamientos=2, ampliacion=True
        )
        v1 = self.ctx.propuesta_controller.generar_propuesta(self.proyecto_id)["version"]
        if aceptar:
            v1 = self.ctx.propuesta_controller.aceptar_propuesta(
                self.proyecto_id, v1["id"], confirmado=True
            )["version"]
        return v1

    # === US-08 ===
    def test_us08_rechaza_exportacion_si_no_esta_aceptada(self) -> None:
        self._preparar_propuesta_completa(aceptar=False)
        with self.assertRaises(ErrorNegocio):
            self.ctx.exportacion_controller.exportar(self.proyecto_id, "PDF")

    def test_us08_exportacion_pdf_y_dxf_validos_y_estandarizados(self) -> None:
        self._preparar_propuesta_completa(aceptar=True)

        pdf_res = self.ctx.exportacion_controller.exportar(self.proyecto_id, "PDF")
        self.assertTrue(pdf_res["nombre_archivo"].startswith("Casa_San_Miguel_v1_"))
        self.assertTrue(pdf_res["nombre_archivo"].endswith(".pdf"))
        pdf_bytes = pdf_res["contenido"]
        self.assertTrue(pdf_bytes.startswith(b"%PDF-1.4"))
        self.assertIn(b"xref", pdf_bytes)
        self.assertIn(b"trailer", pdf_bytes)
        self.assertIn(b"%%EOF", pdf_bytes)
        self.assertIn(b"ESCALA GRAFICA", pdf_bytes)
        self.assertIn(b"Cuadro Resumen", pdf_bytes)
        # Validar que cada offset de la tabla xref apunta exactamente a su objeto PDF
        xref_section = pdf_bytes.split(b"xref\n")[1].split(b"trailer")[0].strip().splitlines()
        for obj_num, entry in enumerate(xref_section[2:], start=1):
            offset = int(entry.split()[0])
            self.assertTrue(
                pdf_bytes[offset:].startswith(f"{obj_num} 0 obj".encode("ascii")),
                f"Offset xref inválido para objeto {obj_num}: {offset}",
            )
        self.assertTrue(Path(pdf_res["exportacion"]["ruta_archivo"]).is_file())

        dxf_res = self.ctx.exportacion_controller.exportar(self.proyecto_id, "DXF")
        self.assertTrue(dxf_res["nombre_archivo"].startswith("Casa_San_Miguel_v1_"))
        self.assertTrue(dxf_res["nombre_archivo"].endswith(".dxf"))
        dxf_text = dxf_res["contenido"].decode("utf-8")
        self.assertIn("$ACADVER\n1\nAC1009", dxf_text)
        self.assertIn("$INSUNITS\n70\n6", dxf_text)
        for capa in ("MUROS", "PUERTAS", "VENTANAS", "TEXTOS", "COTAS"):
            self.assertIn(f"\n{capa}\n", dxf_text)
        self.assertTrue(dxf_text.strip().endswith("EOF"))

        # Historial de exportaciones persistido
        hist = self.ctx.exportacion_controller.listar_exportaciones(self.proyecto_id)["exportaciones"]
        self.assertEqual(len(hist), 2)

    # === US-09 ===
    def test_us09_revision_arquitecto_reglas_y_notificacion(self) -> None:
        self._preparar_propuesta_completa(aceptar=True)

        # Un propietario no puede emitir dictamen técnico
        with self.assertRaises(ErrorAutorizacion):
            self.ctx.revision_controller.registrar_revision(
                self.proyecto_id, self.owner, "APROBADO"
            )

        # Ficha de auditoría consolidada
        ficha = self.ctx.revision_controller.obtener_ficha_auditoria(
            self.proyecto_id, self.architect
        )["ficha"]
        self.assertIsNotNone(ficha["terreno"])
        self.assertIsNotNone(ficha["version_aceptada"])
        self.assertGreater(len(ficha["espacios"]), 0)

        # Dictamen inválido rechazado
        with self.assertRaises(ErrorValidacion):
            self.ctx.revision_controller.registrar_revision(
                self.proyecto_id, self.architect, "RECHAZADO"
            )

        # REQUIERE_AJUSTES exige >= 20 caracteres
        with self.assertRaises(ErrorValidacion):
            self.ctx.revision_controller.registrar_revision(
                self.proyecto_id, self.architect, "REQUIERE_AJUSTES", "Muy corto"
            )

        # Registro válido de REQUIERE_AJUSTES con comentarios detallados
        rev = self.ctx.revision_controller.registrar_revision(
            self.proyecto_id,
            self.architect,
            "REQUIERE_AJUSTES",
            "Ampliar el pasillo principal a 1.20 m y mejorar ventilación natural de la cocina.",
        )
        self.assertTrue(rev["ok"])
        self.assertEqual(rev["revision"]["decision"], "REQUIERE_AJUSTES")
        self.assertEqual(rev["revision"]["arquitecto_id"], self.architect["id"])

        # Propietario recibe notificación
        notifs = self.ctx.revision_controller.listar_notificaciones(self.owner["id"])
        self.assertEqual(notifs["no_leidas"], 1)
        self.assertIn("Requiere Ajustes", notifs["notificaciones"][0]["mensaje"])

        # Marcar notificación como leída
        self.ctx.revision_controller.marcar_notificacion_leida(
            notifs["notificaciones"][0]["id"], self.owner["id"]
        )
        self.assertEqual(self.ctx.revision_controller.listar_notificaciones(self.owner["id"])["no_leidas"], 0)

    # === US-10 ===
    def test_us10_resumen_detecta_faltantes_y_enlaces_edicion(self) -> None:
        # Proyecto vacío -> debe reportar alertas y enlaces directos
        res_vacio = self.ctx.resumen_controller.obtener_resumen(self.proyecto_id)["resumen"]
        self.assertFalse(res_vacio["requisitos_completos"])
        self.assertEqual(len(res_vacio["faltantes"]), 3)
        self.assertIn("terreno", res_vacio["enlaces_edicion"])
        self.assertIn("espacios", res_vacio["enlaces_edicion"])
        self.assertIn("preferencias", res_vacio["enlaces_edicion"])

        # Proyecto completo -> requisitos_completos True
        self._preparar_propuesta_completa(aceptar=False)
        res_ok = self.ctx.resumen_controller.obtener_resumen(self.proyecto_id)["resumen"]
        self.assertTrue(res_ok["requisitos_completos"])
        self.assertEqual(res_ok["espacios"]["area_solicitada_total"], 57.0)


if __name__ == "__main__":
    unittest.main()
