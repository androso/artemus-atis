"""Raíz de composición que enlaza las 3 capas de Artemus App e inicializa datos demo."""

from __future__ import annotations

from dataclasses import dataclass

from src.controllers import (
    AuthController,
    EspacioController,
    ExportacionController,
    PreferenciasController,
    PropuestaController,
    ProyectoController,
    ResumenController,
    RevisionController,
    TerrenoController,
)
from src.models import ConexionBD
from src.views import (
    ArtemusViewsBundle,
    FrmEspacios,
    FrmGeneradorLayout,
    FrmLogin,
    FrmTerreno,
)


@dataclass
class ArtemusAppContext:
    """Contenedor de dependencias de la aplicación en sus 3 capas."""

    conexion_bd: ConexionBD
    auth_controller: AuthController
    proyecto_controller: ProyectoController
    terreno_controller: TerrenoController
    espacio_controller: EspacioController
    preferencias_controller: PreferenciasController
    propuesta_controller: PropuestaController
    exportacion_controller: ExportacionController
    revision_controller: RevisionController
    resumen_controller: ResumenController
    views: ArtemusViewsBundle

    def cerrar(self) -> None:
        self.conexion_bd.cerrar()


def crear_aplicacion(
    db_path: str = "artemus.db",
    directorio_exportacion: str = "exports",
    jwt_secret: str | None = None,
) -> ArtemusAppContext:
    """Construye la pila completa de Artemus App respetando las dependencias hacia abajo."""
    bd = ConexionBD(db_path=db_path)

    auth_ctrl = AuthController(bd, jwt_secret=jwt_secret)
    proyecto_ctrl = ProyectoController(bd)
    terreno_ctrl = TerrenoController(bd)
    espacio_ctrl = EspacioController(bd)
    preferencias_ctrl = PreferenciasController(bd)
    propuesta_ctrl = PropuestaController(bd)
    exportacion_ctrl = ExportacionController(bd, directorio_exportacion=directorio_exportacion)
    revision_ctrl = RevisionController(bd)
    resumen_ctrl = ResumenController(bd)

    views = ArtemusViewsBundle(
        frm_login=FrmLogin(auth_ctrl),
        frm_terreno=FrmTerreno(terreno_ctrl, proyecto_ctrl),
        frm_espacios=FrmEspacios(espacio_ctrl, preferencias_ctrl, resumen_ctrl),
        frm_generador_layout=FrmGeneradorLayout(propuesta_ctrl, exportacion_ctrl, revision_ctrl),
    )

    return ArtemusAppContext(
        conexion_bd=bd,
        auth_controller=auth_ctrl,
        proyecto_controller=proyecto_ctrl,
        terreno_controller=terreno_ctrl,
        espacio_controller=espacio_ctrl,
        preferencias_controller=preferencias_ctrl,
        propuesta_controller=propuesta_ctrl,
        exportacion_controller=exportacion_ctrl,
        revision_controller=revision_ctrl,
        resumen_controller=resumen_ctrl,
        views=views,
    )


def poblar_datos_demo(ctx: ArtemusAppContext) -> dict[str, str]:
    """Crea cuentas demo (propietario y arquitecto) y un proyecto de ejemplo si no existen."""
    correo_prop = "propietario@artemus.app"
    correo_arq = "arquitecto@artemus.app"

    try:
        reg_prop = ctx.auth_controller.registrar(
            nombre_completo="Steisy Benítez",
            correo=correo_prop,
            contrasena="Artemus2026!",
            rol="PROPIETARIO",
        )
        prop_id = reg_prop["usuario"]["id"]
    except Exception:
        login_prop = ctx.auth_controller.iniciar_sesion(correo_prop, "Artemus2026!")
        prop_id = login_prop["usuario"]["id"]

    try:
        ctx.auth_controller.registrar(
            nombre_completo="Arq. Isaac Medrano",
            correo=correo_arq,
            contrasena="Artemus2026!",
            rol="ARQUITECTO",
        )
    except Exception:
        pass

    proyectos = ctx.proyecto_controller.listar_proyectos({"id": prop_id, "rol": "PROPIETARIO"})["proyectos"]
    if not proyectos:
        proj = ctx.proyecto_controller.crear_proyecto(
            usuario_id=prop_id,
            nombre="Casa San Miguel",
            descripcion="Vivienda unifamiliar contemporánea de 1 planta con 3 dormitorios.",
        )["proyecto"]
        pid = proj["id"]
        ctx.terreno_controller.registrar_terreno(
            proyecto_id=pid,
            frente=12.0,
            fondo=18.0,
            area_total=216.0,
            orientacion="NORTE",
            retiro=1.0,
        )
        for tipo, zona, cant, area in [
            ("Sala-Comedor", "social", 1, 28.0),
            ("Cocina", "servicio", 1, 12.0),
            ("Dormitorio Principal", "privada", 1, 16.0),
            ("Dormitorio Secundario", "privada", 2, 12.0),
            ("Baño Completo", "servicio", 2, 5.0),
            ("Lavandería", "servicio", 1, 5.0),
        ]:
            ctx.espacio_controller.agregar_espacio(
                proyecto_id=pid,
                tipo=tipo,
                zona=zona,
                cantidad=cant,
                area_deseada=area,
            )
        ctx.preferencias_controller.guardar_preferencias(
            proyecto_id=pid,
            estilo="Contemporáneo",
            numero_plantas=1,
            estacionamientos=2,
            ampliacion=True,
        )
        ctx.propuesta_controller.generar_propuesta(pid)

    return {
        "propietario": f"{correo_prop} / Artemus2026!",
        "arquitecto": f"{correo_arq} / Artemus2026!",
    }
