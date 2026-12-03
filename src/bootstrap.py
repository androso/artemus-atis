"""Composition root for the Artemus application."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from src.controllers.auth_controller import AuthController
from src.controllers.espacio_controller import EspacioController
from src.controllers.exceptions import ErrorValidacion
from src.controllers.preferencias_controller import PreferenciasController
from src.controllers.propuesta_controller import PropuestaController
from src.controllers.proyecto_controller import ProyectoController
from src.controllers.terreno_controller import TerrenoController
from src.models.conexion import ConexionBD
from src.views.frm_login import FrmLogin
from src.views.frm_espacios import FrmEspacios
from src.views.frm_propuesta import FrmPropuesta
from src.views.frm_terreno import FrmTerreno


@dataclass
class ArtemusAppContext:
    """Dependencies shared by the HTTP server and the views."""

    conexion_bd: ConexionBD
    auth_controller: AuthController
    frm_login: FrmLogin
    espacio_controller: EspacioController
    preferencias_controller: PreferenciasController
    frm_espacios: FrmEspacios
    proyecto_controller: ProyectoController
    terreno_controller: TerrenoController
    frm_terreno: FrmTerreno
    propuesta_controller: PropuestaController
    frm_propuesta: FrmPropuesta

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
    proyecto_controller = ProyectoController(conexion_bd)
    terreno_controller = TerrenoController(conexion_bd, proyecto_controller)
    preferencias_controller = PreferenciasController(conexion_bd, proyecto_controller)
    espacio_controller = EspacioController(conexion_bd, proyecto_controller)
    propuesta_controller = PropuestaController(conexion_bd, proyecto_controller)
    return ArtemusAppContext(
        conexion_bd=conexion_bd,
        auth_controller=auth_controller,
        frm_login=FrmLogin(auth_controller),
        espacio_controller=espacio_controller,
        preferencias_controller=preferencias_controller,
        frm_espacios=FrmEspacios(espacio_controller, preferencias_controller),
        proyecto_controller=proyecto_controller,
        terreno_controller=terreno_controller,
        frm_terreno=FrmTerreno(terreno_controller, proyecto_controller),
        propuesta_controller=propuesta_controller,
        frm_propuesta=FrmPropuesta(propuesta_controller),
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
