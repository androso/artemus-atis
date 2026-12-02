"""Composition root for the minimum auth application slice."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from src.controllers.auth_controller import AuthController
from src.controllers.exceptions import ErrorValidacion
from src.models.conexion import ConexionBD
from src.views.frm_login import FrmLogin


@dataclass
class ArtemusAppContext:
    """Dependencies shared by the HTTP server and the auth view."""

    conexion_bd: ConexionBD
    auth_controller: AuthController
    frm_login: FrmLogin

    def cerrar(self) -> None:
        self.conexion_bd.cerrar()


def crear_aplicacion(
    db_path: str = "artemus.db",
    jwt_secret: str | bytes | None = None,
    reloj: Callable[[], float] | None = None,
) -> ArtemusAppContext:
    conexion_bd = ConexionBD(db_path)
    try:
        auth_controller = AuthController(conexion_bd, jwt_secret=jwt_secret, reloj=reloj)
    except Exception:
        conexion_bd.cerrar()
        raise
    return ArtemusAppContext(
        conexion_bd=conexion_bd,
        auth_controller=auth_controller,
        frm_login=FrmLogin(auth_controller),
    )


def poblar_datos_demo(ctx: ArtemusAppContext) -> dict[str, str]:
    """Idempotently create the two demo identities when explicitly requested."""
    cuentas = (
        ("Steisy Benítez", "propietario@artemus.app", "PROPIETARIO"),
        ("Arq. Isaac Medrano", "arquitecto@artemus.app", "ARQUITECTO"),
    )
    for nombre, correo, rol in cuentas:
        if ctx.auth_controller.usuario_existe(correo):
            continue
        try:
            ctx.auth_controller.registrar(
                nombre_completo=nombre,
                correo=correo,
                contrasena="Artemus2026!",
                rol=rol,
            )
        except ErrorValidacion:
            # A concurrent startup can win the same unique-email insert.
            if not ctx.auth_controller.usuario_existe(correo):
                raise
    return {"propietario": "propietario@artemus.app", "arquitecto": "arquitecto@artemus.app"}
