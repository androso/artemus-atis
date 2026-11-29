"""Pruebas unitarias e integrales para US-01 (Registro, inicio de sesión, JWT y RBAC)."""

from __future__ import annotations

import unittest

from src.controllers import AuthController, ErrorAutenticacion, ErrorValidacion
from src.models import ConexionBD


class TestUS01Auth(unittest.TestCase):
    def setUp(self) -> None:
        self.bd = ConexionBD(":memory:")
        self.auth = AuthController(self.bd, jwt_secret="secreto-prueba-artemus", inactividad_segundos=3600)

    def tearDown(self) -> None:
        self.bd.cerrar()

    def test_registro_y_redireccion_por_rol(self) -> None:
        prop = self.auth.registrar("Steisy Benítez", "steisy@artemus.app", "Seguro2026!", "PROPIETARIO")
        self.assertTrue(prop["ok"])
        self.assertEqual(prop["ruta_redireccion"], "/propietario")
        self.assertEqual(prop["usuario"]["rol"], "PROPIETARIO")
        self.assertNotIn("password_hash", prop["usuario"])

        arq = self.auth.registrar("Isaac Medrano", "isaac@artemus.app", "Seguro2026!", "ARQUITECTO")
        self.assertEqual(arq["ruta_redireccion"], "/arquitecto")
        self.assertEqual(arq["usuario"]["rol"], "ARQUITECTO")

    def test_validacion_correo_rfc5322_y_contrasena_fuerte(self) -> None:
        with self.assertRaises(ErrorValidacion) as ctx:
            self.auth.registrar("A", "correo-invalido", "debil", "ADMIN")
        campos = ctx.exception.errores_campos
        self.assertIn("nombre_completo", campos)
        self.assertIn("correo", campos)
        self.assertIn("contrasena", campos)
        self.assertIn("rol", campos)

        # Contraseña sin símbolo especial
        with self.assertRaises(ErrorValidacion):
            self.auth.registrar("Anderson Fuentes", "anderson@artemus.app", "SinSimbolo1", "PROPIETARIO")

    def test_credenciales_invalidas_no_exponen_detalles(self) -> None:
        self.auth.registrar("Elmer Garcia", "elmer@artemus.app", "ClaveSegura1!", "PROPIETARIO")

        # Contraseña incorrecta
        with self.assertRaises(ErrorAutenticacion) as ctx1:
            self.auth.iniciar_sesion("elmer@artemus.app", "Incorrecta1!")
        self.assertEqual(ctx1.exception.mensaje, "Credenciales inválidas")

        # Correo inexistente -> mismo mensaje genérico
        with self.assertRaises(ErrorAutenticacion) as ctx2:
            self.auth.iniciar_sesion("noexiste@artemus.app", "ClaveSegura1!")
        self.assertEqual(ctx2.exception.mensaje, "Credenciales inválidas")

    def test_expiracion_por_inactividad_60_min_y_cierre_inmediato(self) -> None:
        self.auth.registrar("Aníbal Campos", "anibal@artemus.app", "ClaveSegura1!", "PROPIETARIO")
        t0 = 1_700_000_000.0
        login = self.auth.iniciar_sesion("anibal@artemus.app", "ClaveSegura1!", ahora_ts=t0)
        token = login["token"]

        # Activo a los 30 minutos (renueva ventana deslizante)
        u = self.auth.obtener_usuario_sesion(token, ahora_ts=t0 + 1800)
        self.assertEqual(u["correo"], "anibal@artemus.app")

        # Sigue activo 50 minutos después de la última actividad
        u2 = self.auth.obtener_usuario_sesion(token, ahora_ts=t0 + 1800 + 3000)
        self.assertEqual(u2["correo"], "anibal@artemus.app")

        # Expira tras >60 minutos de inactividad
        with self.assertRaises(ErrorAutenticacion):
            self.auth.obtener_usuario_sesion(token, ahora_ts=t0 + 1800 + 3000 + 3601)

        # Cierre voluntario revoca el token de inmediato
        login2 = self.auth.iniciar_sesion("anibal@artemus.app", "ClaveSegura1!")
        self.auth.cerrar_sesion(login2["token"])
        with self.assertRaises(ErrorAutenticacion):
            self.auth.obtener_usuario_sesion(login2["token"])

    def test_token_manipulado_es_rechazado(self) -> None:
        reg = self.auth.registrar("Usuario Test", "test@artemus.app", "ClaveSegura1!", "PROPIETARIO")
        partes = reg["token"].split(".")
        manipulado = f"{partes[0]}.{partes[1]}.firma_falsa"
        with self.assertRaises(ErrorAutenticacion):
            self.auth.obtener_usuario_sesion(manipulado)


if __name__ == "__main__":
    unittest.main()
