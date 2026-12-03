"""Technical audit, verdicts and owner notifications (US-09)."""

from datetime import datetime, timezone
from uuid import uuid4

from src.models.revision_dao import RevisionDAO
from src.models.notificacion_dao import NotificacionDAO
from src.models.proyecto_dao import ProyectoDAO
from src.models.propuesta_dao import PropuestaDAO
from src.models.version_layout_dao import VersionLayoutDAO
from src.models.terreno_dao import TerrenoDAO
from src.models.espacio_dao import EspacioDAO
from src.models.preferencias_dao import PreferenciasDAO
from .proyecto_controller import ProyectoController
from .terreno_controller import TerrenoController
from .exceptions import ErrorAutorizacion, ErrorNegocio, ErrorValidacion, ErrorNoEncontrado

DECISIONES_VALIDAS = {"APROBADO", "REQUIERE_AJUSTES"}
MIN_CARACTERES_OBSERVACION = 20


class RevisionController:
    def __init__(self, conexion_bd):
        self._bd = conexion_bd
        self._revisiones = RevisionDAO(conexion_bd)
        self._notificaciones = NotificacionDAO(conexion_bd)
        self._proyectos = ProyectoDAO(conexion_bd)
        self._propuestas = PropuestaDAO(conexion_bd)
        self._versiones = VersionLayoutDAO(conexion_bd)

    def obtener_ficha_auditoria(self, proyecto_id, usuario) -> dict:
        with self._bd.bloqueo:
            if usuario.get("rol") not in {"ARQUITECTO", "PROPIETARIO"}:
                raise ErrorAutorizacion("No tiene permiso para consultar la auditoría.")
            proyecto = ProyectoController(self._bd).verificar_acceso(proyecto_id, usuario)
            terreno = TerrenoDAO(self._bd).obtener_por_proyecto(proyecto_id)
            if terreno:
                area = TerrenoController.calcular_area_construible(
                    terreno["frente"], terreno["fondo"], terreno["area_total"], terreno["retiro"])
                terreno.update(area_construible=area, area_construible_planta=area)
            propuesta = self._propuestas.obtener_por_proyecto(proyecto_id)
            version = self._versiones.obtener_aceptada(propuesta["propuesta_id"]) if propuesta else None
            if version:
                version["es_activa"] = True
            return {"ok": True, "proyecto": proyecto, "terreno": terreno,
                    "espacios": EspacioDAO(self._bd).listar_por_proyecto(proyecto_id),
                    "preferencias": PreferenciasDAO(self._bd).obtener_por_proyecto(proyecto_id),
                    "propuesta": propuesta,
                    "version_aceptada": version,
                    "revisiones": self._revisiones.listar_por_proyecto(proyecto_id)}

    def registrar_revision(self, proyecto_id, arquitecto, decision, comentarios_tecnicos="", version_id=None) -> dict:
        if arquitecto.get("rol") != "ARQUITECTO":
            raise ErrorAutorizacion("Solo un arquitecto puede emitir un dictamen técnico.")
        if not isinstance(decision, str) or decision not in DECISIONES_VALIDAS:
            raise ErrorValidacion("Dictamen inválido.", campos={"decision": "Seleccione APROBADO o REQUIERE_AJUSTES."})
        if not isinstance(comentarios_tecnicos, str):
            raise ErrorValidacion("Las observaciones deben ser texto.", campos={"comentarios_tecnicos": "Ingrese texto."})
        comentarios = comentarios_tecnicos.strip()
        if decision == "REQUIERE_AJUSTES" and len(comentarios) < MIN_CARACTERES_OBSERVACION:
            raise ErrorValidacion("Describa los ajustes técnicos.", campos={"comentarios_tecnicos": "Ingrese al menos 20 caracteres."})
        with self._bd.transaccion():
            proyecto = ProyectoController(self._bd).verificar_acceso(proyecto_id, arquitecto)
            propuesta = self._propuestas.obtener_por_proyecto(proyecto_id)
            version = self._versiones.obtener_aceptada(propuesta["propuesta_id"]) if propuesta else None
            if version is None or (version_id is not None and version_id != version["version_id"]):
                raise ErrorNegocio("Solo se puede dictaminar una versión ACEPTADA del proyecto.")
            fecha = datetime.now(timezone.utc).isoformat()
            revision = self._revisiones.crear(str(uuid4()), version["version_id"], arquitecto["usuario_id"], decision, comentarios, fecha)
            self._propuestas.actualizar_estado(propuesta["propuesta_id"], decision)
            self._proyectos.actualizar_estado(proyecto_id, decision)
            self._notificaciones.crear(str(uuid4()), proyecto["usuario_id"], proyecto_id,
                f"Revisión técnica de {proyecto['nombre']}: {decision}. {comentarios}", fecha)
            revision["arquitecto_nombre"] = arquitecto["nombre_completo"]
            return {"ok": True, "revision": revision, "estado_proyecto": decision}

    def listar_notificaciones(self, usuario_id):
        return {"ok": True, "notificaciones": self._notificaciones.listar_por_usuario(usuario_id)}

    def marcar_notificacion_leida(self, notificacion_id, usuario_id):
        with self._bd.transaccion():
            if not self._notificaciones.marcar_leida(notificacion_id, usuario_id):
                raise ErrorNoEncontrado("Notificación no encontrada.")
        return {"ok": True, "leida": True}
