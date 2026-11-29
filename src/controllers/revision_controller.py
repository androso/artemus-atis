"""Controlador de revisión técnica por arquitecto y notificaciones (US-09)."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from src.models.conexion import ConexionBD
from src.models.espacio_dao import EspacioDAO
from src.models.notificacion_dao import NotificacionDAO
from src.models.preferencias_dao import PreferenciasDAO
from src.models.propuesta_dao import PropuestaDAO
from src.models.proyecto_dao import ProyectoDAO
from src.models.revision_dao import RevisionDAO
from src.models.terreno_dao import TerrenoDAO
from src.models.version_layout_dao import VersionLayoutDAO

from .exceptions import ErrorAutorizacion, ErrorNegocio, ErrorNoEncontrado, ErrorValidacion
from .terreno_controller import TerrenoController

DECISIONES_VALIDAS = {"APROBADO", "REQUIERE_AJUSTES"}
MIN_CARACTERES_OBSERVACION = 20


class RevisionController:
    """Gestiona la auditoría técnica del arquitecto, dictámenes y notificaciones al propietario."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd
        self._proyecto_dao = ProyectoDAO(conexion_bd)
        self._terreno_dao = TerrenoDAO(conexion_bd)
        self._espacio_dao = EspacioDAO(conexion_bd)
        self._preferencias_dao = PreferenciasDAO(conexion_bd)
        self._propuesta_dao = PropuestaDAO(conexion_bd)
        self._version_dao = VersionLayoutDAO(conexion_bd)
        self._revision_dao = RevisionDAO(conexion_bd)
        self._notificacion_dao = NotificacionDAO(conexion_bd)

    def obtener_ficha_auditoria(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        """Entrega la ficha técnica completa en una sola vista de auditoría (US-09 AC1)."""
        proyecto = self._proyecto_dao.obtener_por_id(proyecto_id)
        if not proyecto:
            raise ErrorNoEncontrado("Proyecto no encontrado.")
        if usuario["rol"] != "ARQUITECTO" and proyecto["usuario_id"] != usuario["id"]:
            raise ErrorAutorizacion("No tiene permisos para consultar esta ficha de auditoría.")

        terreno = self._terreno_dao.obtener_por_proyecto(proyecto_id)
        if terreno:
            terreno["area_construible"] = TerrenoController.calcular_area_construible(
                terreno["frente"], terreno["fondo"], terreno["retiro"]
            )
        espacios = self._espacio_dao.listar_por_proyecto(proyecto_id)
        preferencias = self._preferencias_dao.obtener_por_proyecto(proyecto_id)
        propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
        version_aceptada = (
            self._version_dao.obtener_aceptada(propuesta["id"]) if propuesta else None
        )
        revisiones = self._revision_dao.listar_por_proyecto(proyecto_id)

        return {
            "ok": True,
            "ficha": {
                "proyecto": proyecto,
                "terreno": terreno,
                "espacios": espacios,
                "preferencias": preferencias,
                "propuesta": propuesta,
                "version_aceptada": version_aceptada,
                "revisiones": revisiones,
            },
        }

    def registrar_revision(
        self,
        proyecto_id: str,
        arquitecto: dict[str, Any],
        decision: Any,
        comentarios_tecnicos: Any = "",
        version_id: str | None = None,
    ) -> dict[str, Any]:
        """Registra el dictamen técnico (Aprobado / Requiere Ajustes) y notifica al propietario."""
        if arquitecto.get("rol") != "ARQUITECTO":
            raise ErrorAutorizacion("Solo usuarios con rol ARQUITECTO pueden emitir dictámenes técnicos.")

        proyecto = self._proyecto_dao.obtener_por_id(proyecto_id)
        if not proyecto:
            raise ErrorNoEncontrado("Proyecto no encontrado.")

        propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
        if not propuesta:
            raise ErrorNegocio("El proyecto no cuenta con una propuesta aceptada para revisión.")

        version = (
            self._version_dao.obtener_por_id(version_id)
            if version_id
            else self._version_dao.obtener_aceptada(propuesta["id"])
        )
        if not version or version["propuesta_id"] != propuesta["id"] or version["estado"] != "ACEPTADA":
            raise ErrorNegocio("Solo se pueden revisar versiones que hayan sido aceptadas por el propietario.")

        decision_limpia = str(decision or "").strip().upper()
        if decision_limpia not in DECISIONES_VALIDAS:
            raise ErrorValidacion(
                "El dictamen debe ser exclusivamente 'APROBADO' o 'REQUIERE_AJUSTES'.",
                errores_campos={"decision": "Seleccione APROBADO o REQUIERE_AJUSTES."},
            )

        comentario_limpio = str(comentarios_tecnicos or "").strip()
        if decision_limpia == "REQUIERE_AJUSTES" and len(comentario_limpio) < MIN_CARACTERES_OBSERVACION:
            raise ErrorValidacion(
                f"Cuando el dictamen es 'Requiere Ajustes', las observaciones técnicas son obligatorias "
                f"(mínimo {MIN_CARACTERES_OBSERVACION} caracteres).",
                errores_campos={
                    "comentarios_tecnicos": (
                        f"Ingrese al menos {MIN_CARACTERES_OBSERVACION} caracteres detallando los ajustes."
                    )
                },
            )

        ahora = datetime.now(timezone.utc).isoformat()
        etiqueta_decision = "Aprobado" if decision_limpia == "APROBADO" else "Requiere Ajustes"
        resumen_obs = f" Observaciones: {comentario_limpio}" if comentario_limpio else ""
        mensaje_notif = (
            f"El arquitecto {arquitecto['nombre_completo']} revisó la versión {version['numero']} "
            f"del proyecto '{proyecto['nombre']}'. Dictamen: {etiqueta_decision}.{resumen_obs}"
        )

        with self._bd.transaccion():
            revision = self._revision_dao.crear(
                revision_id=str(uuid.uuid4()),
                version_id=version["id"],
                arquitecto_id=arquitecto["id"],
                decision=decision_limpia,
                comentarios_tecnicos=comentario_limpio,
                fecha_revision=ahora,
            )
            self._propuesta_dao.actualizar_estado(propuesta["id"], decision_limpia)
            self._proyecto_dao.actualizar_estado(proyecto_id, decision_limpia)
            notificacion = self._notificacion_dao.crear(
                notificacion_id=str(uuid.uuid4()),
                usuario_id=proyecto["usuario_id"],
                proyecto_id=proyecto_id,
                mensaje=mensaje_notif,
                fecha_creacion=ahora,
            )

        return {
            "ok": True,
            "mensaje": f"Dictamen '{etiqueta_decision}' registrado y notificado al propietario.",
            "revision": revision,
            "notificacion": notificacion,
        }

    def listar_notificaciones(self, usuario_id: str) -> dict[str, Any]:
        notifs = self._notificacion_dao.listar_por_usuario(usuario_id)
        no_leidas = sum(1 for n in notifs if not n["leida"])
        return {"ok": True, "notificaciones": notifs, "no_leidas": no_leidas}

    def marcar_notificacion_leida(self, notificacion_id: str, usuario_id: str) -> dict[str, Any]:
        with self._bd.transaccion():
            ok = self._notificacion_dao.marcar_leida(notificacion_id, usuario_id)
        if not ok:
            raise ErrorNoEncontrado("Notificación no encontrada.")
        return {"ok": True, "mensaje": "Notificación marcada como leída."}
