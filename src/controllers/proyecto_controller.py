"""Business rules for residential projects and per-role access to them."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from src.models.conexion import ConexionBD
from src.models.proyecto_dao import ProyectoDAO

from .exceptions import ErrorNegocio, ErrorNoEncontrado, ErrorPermiso, ErrorValidacion


ESTADO_INICIAL = "BORRADOR"
ESTADO_PENDIENTE_REVISION = "ACEPTADA_PENDIENTE_REVISION"
ESTADOS_REQUISITOS_CONGELADOS = frozenset({ESTADO_PENDIENTE_REVISION, "APROBADO", "REQUIERE_AJUSTES"})
NOMBRE_MAXIMO = 120
DESCRIPCION_MAXIMA = 500


class ProyectoController:
    """Creates, lists and deletes projects, and decides who can see each one.

    A PROPIETARIO only sees and edits their own projects. An ARQUITECTO can read
    every project but never edits one.
    """

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._proyecto_dao = ProyectoDAO(conexion_bd)

    def crear_proyecto(
        self,
        usuario: dict[str, Any],
        nombre: Any,
        descripcion: Any = "",
    ) -> dict[str, Any]:
        if usuario["rol"] != "PROPIETARIO":
            raise ErrorPermiso("Solo un propietario puede crear proyectos.")

        errores: dict[str, str] = {}
        nombre_limpio = nombre.strip() if isinstance(nombre, str) else ""
        if not nombre_limpio:
            errores["nombre"] = "Ingrese el nombre del proyecto."
        elif len(nombre_limpio) > NOMBRE_MAXIMO:
            errores["nombre"] = f"El nombre no puede superar {NOMBRE_MAXIMO} caracteres."

        if descripcion is None:
            descripcion = ""
        if not isinstance(descripcion, str):
            errores["descripcion"] = "La descripción debe ser texto."
            descripcion_limpia = ""
        else:
            descripcion_limpia = descripcion.strip()
            if len(descripcion_limpia) > DESCRIPCION_MAXIMA:
                errores["descripcion"] = f"La descripción no puede superar {DESCRIPCION_MAXIMA} caracteres."

        if errores:
            raise ErrorValidacion("Revise los datos del proyecto.", campos=errores)

        proyecto = self._proyecto_dao.crear(
            proyecto_id=str(uuid.uuid4()),
            usuario_id=usuario["usuario_id"],
            nombre=nombre_limpio,
            descripcion=descripcion_limpia,
            estado=ESTADO_INICIAL,
            fecha_creacion=datetime.now(timezone.utc).isoformat(),
        )
        return {"ok": True, "proyecto": proyecto}

    def listar_proyectos(self, usuario: dict[str, Any]) -> dict[str, Any]:
        if usuario["rol"] == "ARQUITECTO":
            proyectos = self._proyecto_dao.listar_todos()
        else:
            proyectos = self._proyecto_dao.listar_por_usuario(usuario["usuario_id"])
        return {"ok": True, "proyectos": proyectos}

    def obtener_proyecto(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        return {"ok": True, "proyecto": self.verificar_acceso(proyecto_id, usuario)}

    def eliminar_proyecto(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        self.verificar_acceso(proyecto_id, usuario, solo_propietario=True)
        self._proyecto_dao.eliminar(proyecto_id)
        return {"ok": True, "eliminado": True}

    def verificar_requisitos_editables(self, proyecto_id: str, usuario: dict[str, Any]) -> None:
        """Call within the same transaction as the requirements write."""
        proyecto = self.verificar_acceso(proyecto_id, usuario, solo_propietario=True)
        if proyecto["estado"] in ESTADOS_REQUISITOS_CONGELADOS:
            raise ErrorNegocio("Los requisitos de una propuesta aceptada están congelados después de la aceptación.")

    def verificar_acceso(
        self,
        proyecto_id: str,
        usuario: dict[str, Any],
        solo_propietario: bool = False,
    ) -> dict[str, Any]:
        """Return the project if ``usuario`` may use it, or raise.

        Another owner's project is reported as missing, so its existence is not
        revealed. An architect gets ErrorPermiso when ``solo_propietario`` is set.
        """
        proyecto = self._proyecto_dao.obtener_por_id(proyecto_id)
        es_dueno = proyecto is not None and proyecto["usuario_id"] == usuario["usuario_id"]
        es_arquitecto = usuario["rol"] == "ARQUITECTO"
        if proyecto is None or not (es_dueno or es_arquitecto):
            raise ErrorNoEncontrado("Proyecto no encontrado.")
        if solo_propietario and not es_dueno:
            raise ErrorPermiso("Solo el propietario del proyecto puede modificarlo.")
        return proyecto
