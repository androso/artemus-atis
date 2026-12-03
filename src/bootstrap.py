"""Composition root for the Artemus application."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from src.controllers.auth_controller import AuthController
from src.controllers.espacio_controller import EspacioController
from src.controllers.exceptions import ErrorValidacion
from src.controllers.planos_controller import PlanosController
from src.controllers.preferencias_controller import PreferenciasController
from src.controllers.revision_controller import RevisionController
from src.controllers.propuesta_controller import PropuestaController
from src.controllers.exportacion_controller import ExportacionController
from src.controllers.proyecto_controller import ProyectoController
from src.controllers.resumen_controller import ResumenController
from src.controllers.terreno_controller import TerrenoController
from src.models.conexion import ConexionBD
from src.models.planos_dao import PlanDatabase
from src.models.usuario_dao import UsuarioDAO
from src.views.frm_login import FrmLogin
from src.views.frm_espacios import FrmEspacios
from src.views.frm_generador_layout import FrmGeneradorLayout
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
    resumen_controller: ResumenController
    proyecto_controller: ProyectoController
    terreno_controller: TerrenoController
    frm_terreno: FrmTerreno
    propuesta_controller: PropuestaController
    frm_generador_layout: FrmGeneradorLayout
    plan_db: PlanDatabase
    planos: PlanosController

    def cerrar(self) -> None:
        try:
            self.plan_db.close()
        finally:
            self.conexion_bd.cerrar()


def crear_aplicacion(
    db_path: str = "artemus.db",
    jwt_secret: str | bytes | None = None,
    reloj: Callable[[], float] | None = None,
    plans_db_path: str = ":memory:",
    seed_plans: bool = True,
    directorio_exportacion: str = "exports",
) -> ArtemusAppContext:
    conexion_bd = ConexionBD(db_path)
    try:
        auth_controller = AuthController(conexion_bd, jwt_secret=jwt_secret, reloj=reloj)
        plan_db = PlanDatabase(plans_db_path)
    except Exception:
        conexion_bd.cerrar()
        raise
    proyecto_controller = ProyectoController(conexion_bd)
    terreno_controller = TerrenoController(conexion_bd, proyecto_controller)
    preferencias_controller = PreferenciasController(conexion_bd, proyecto_controller)
    espacio_controller = EspacioController(conexion_bd, proyecto_controller)
    propuesta_controller = PropuestaController(conexion_bd, proyecto_controller)
    resumen_controller = ResumenController(conexion_bd, proyecto_controller)
    return ArtemusAppContext(
        conexion_bd=conexion_bd,
        auth_controller=auth_controller,
        frm_login=FrmLogin(auth_controller),
        espacio_controller=espacio_controller,
        preferencias_controller=preferencias_controller,
        frm_espacios=FrmEspacios(espacio_controller, preferencias_controller, resumen_controller),
        resumen_controller=resumen_controller,
        proyecto_controller=proyecto_controller,
        terreno_controller=terreno_controller,
        frm_terreno=FrmTerreno(terreno_controller, proyecto_controller),
        propuesta_controller=propuesta_controller,
        frm_generador_layout=FrmGeneradorLayout(
            propuesta_controller,
            ExportacionController(conexion_bd, directorio_exportacion),
            RevisionController(conexion_bd),
        ),
        plan_db=plan_db,
        planos=PlanosController(plan_db, conexion_bd, seed=seed_plans),
    )


def poblar_datos_demo(ctx: ArtemusAppContext) -> dict[str, str]:
    """Idempotently create the demo identities and the demo project when explicitly requested."""
    cuentas = (
        ("Steisy Benítez", "propietario@artemus.app", "PROPIETARIO"),
        ("Arq. Isaac Medrano", "arquitecto@artemus.app", "ARQUITECTO"),
    )
    propietario_nuevo = False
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
        else:
            propietario_nuevo = propietario_nuevo or rol == "PROPIETARIO"
    if propietario_nuevo:
        _poblar_proyecto_demo(ctx, "propietario@artemus.app")
    return {"propietario": "propietario@artemus.app", "arquitecto": "arquitecto@artemus.app"}


PROYECTO_DEMO = "Casa San Miguel"
# (tipo, zona, cantidad, área deseada en m²): six space types for a one-floor house.
ESPACIOS_DEMO = (
    ("Sala-Comedor", "social", 1, 22.0),
    ("Cocina", "servicio", 1, 10.0),
    ("Dormitorio Principal", "privada", 1, 14.0),
    ("Dormitorio Secundario", "privada", 2, 10.0),
    ("Baño Completo", "servicio", 2, 4.5),
    ("Lavandería", "servicio", 1, 4.0),
)


def _poblar_proyecto_demo(ctx: ArtemusAppContext, correo: str) -> None:
    """Create the demo project once: a 12×18 m plot, its spaces, preferences and v1."""
    usuario = UsuarioDAO(ctx.conexion_bd).obtener_por_correo(correo)
    if usuario is None:
        return
    proyecto_id = ctx.proyecto_controller.crear_proyecto(
        usuario, PROYECTO_DEMO, "Vivienda de ejemplo con propuesta 2D inicial."
    )["proyecto"]["proyecto_id"]
    ctx.terreno_controller.registrar_terreno(proyecto_id, usuario, 12, 18, 216, "Norte", 1.0)
    for tipo, zona, cantidad, area in ESPACIOS_DEMO:
        ctx.espacio_controller.agregar_espacio(proyecto_id, usuario, tipo, zona, cantidad, area)
    ctx.preferencias_controller.guardar_preferencias(
        proyecto_id, usuario, "Contemporáneo", 1, 1, True, None
    )
    ctx.propuesta_controller.generar_propuesta(proyecto_id, usuario)
