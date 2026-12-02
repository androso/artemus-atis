"""SQL operations for users."""

from __future__ import annotations

import sqlite3
from typing import Any

from .conexion import ConexionBD


class UsuarioDuplicadoError(Exception):
    """The database uniqueness constraint rejected a duplicate user record."""


class UsuarioDAO:
    """Reads and writes the ``usuarios`` table."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def crear(
        self,
        usuario_id: str,
        nombre_completo: str,
        correo: str,
        password_hash: str,
        rol: str,
        fecha_registro: str,
    ) -> dict[str, Any]:
        correo_normalizado = correo.strip().lower()
        with self._bd.bloqueo:
            conn = self._bd.obtener_conexion()
            try:
                conn.execute(
                    """
                    INSERT INTO usuarios
                        (usuario_id, nombre_completo, correo, password_hash, rol, fecha_registro)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (usuario_id, nombre_completo, correo_normalizado, password_hash, rol, fecha_registro),
                )
            except sqlite3.IntegrityError as exc:
                raise UsuarioDuplicadoError("No se pudo insertar el usuario.") from exc
            row = conn.execute(
                """
                SELECT usuario_id, nombre_completo, correo, password_hash, rol, fecha_registro
                FROM usuarios WHERE usuario_id = ?
                """,
                (usuario_id,),
            ).fetchone()
        return dict(row)

    def obtener_por_correo(self, correo: str) -> dict[str, Any] | None:
        correo_normalizado = correo.strip().lower()
        with self._bd.bloqueo:
            row = self._bd.obtener_conexion().execute(
                """
                SELECT usuario_id, nombre_completo, correo, password_hash, rol, fecha_registro
                FROM usuarios WHERE correo = ?
                """,
                (correo_normalizado,),
            ).fetchone()
        return dict(row) if row else None

    def obtener_por_id(self, usuario_id: str) -> dict[str, Any] | None:
        with self._bd.bloqueo:
            row = self._bd.obtener_conexion().execute(
                """
                SELECT usuario_id, nombre_completo, correo, password_hash, rol, fecha_registro
                FROM usuarios WHERE usuario_id = ?
                """,
                (usuario_id,),
            ).fetchone()
        return dict(row) if row else None
