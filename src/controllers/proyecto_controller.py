"""Controlador de gestión de proyectos residenciales."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from src.models.conexion import ConexionBD
from src.models.proyecto_dao import ProyectoDAO

from .exceptions import ErrorAutorizacion, ErrorNoEncontrado, ErrorValidacion


class ProyectoController:
    """Administra el ciclo de vida básico de los proyectos residenciales."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd
        self._proyecto_dao = ProyectoDAO(conexion_bd)

    def crear_proyecto(
        self,
        usuario_id: str,
        nombre: str,
        descripcion: str = "",
    ) -> dict[str, Any]:
        nombre_limpio = (nombre or "").strip()
        if len(nombre_limpio) < 2:
            raise ErrorValidacion(
                "El nombre del proyecto debe tener al menos 2 caracteres.",
                errores_campos={"nombre": "Ingrese un nombre válido para el proyecto."},
            )
        proyecto_id = str(uuid.uuid4())
        fecha = datetime.now(timezone.utc).isoformat()
        with self._bd.transaccion():
            proyecto = self._proyecto_dao.crear(
                proyecto_id=proyecto_id,
                usuario_id=usuario_id,
                nombre=nombre_limpio,
                descripcion=(descripcion or "").strip(),
                estado="BORRADOR",
                fecha_creacion=fecha,
            )
        return {"ok": True, "proyecto": proyecto, "mensaje": "Proyecto creado correctamente."}

    def listar_proyectos(self, usuario: dict[str, Any]) -> dict[str, Any]:
        if usuario["rol"] == "ARQUITECTO":
            proyectos = self._proyecto_dao.listar_para_arquitecto()
        else:
            proyectos = self._proyecto_dao.listar_por_usuario(usuario["id"])
        return {"ok": True, "proyectos": proyectos}

    def obtener_proyecto(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        proyecto = self._proyecto_dao.obtener_por_id(proyecto_id)
        if not proyecto:
            raise ErrorNoEncontrado("Proyecto no encontrado.")
        if usuario["rol"] != "ARQUITECTO" and proyecto["usuario_id"] != usuario["id"]:
            raise ErrorAutorizacion("No tiene permisos para acceder a este proyecto.")
        return {"ok": True, "proyecto": proyecto}

    def eliminar_proyecto(self, proyecto_id: str, usuario: dict[str, Any]) -> dict[str, Any]:
        proyecto = self._proyecto_dao.obtener_por_id(proyecto_id)
        if not proyecto:
            raise ErrorNoEncontrado("Proyecto no encontrado.")
        if proyecto["usuario_id"] != usuario["id"]:
            raise ErrorAutorizacion("Solo el propietario puede eliminar este proyecto.")
        with self._bd.transaccion():
            self._proyecto_dao.eliminar(proyecto_id)
        return {"ok": True, "mensaje": "Proyecto eliminado correctamente."}
