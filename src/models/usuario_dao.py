"""DAO para la tabla usuarios."""

from __future__ import annotations

from typing import Any, Optional

from .conexion import ConexionBD


class UsuarioDAO:
    """Ejecuta operaciones SQL sobre la tabla usuarios."""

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
        conn = self._bd.obtener_conexion()
        conn.execute(
            """
            INSERT INTO usuarios (id, nombre_completo, correo, password_hash, rol, fecha_registro)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (usuario_id, nombre_completo, correo.lower(), password_hash, rol, fecha_registro),
        )
        return self.obtener_por_id(usuario_id)  # type: ignore[return-value]

    def obtener_por_correo(self, correo: str) -> Optional[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        row = conn.execute(
            """
            SELECT id, nombre_completo, correo, password_hash, rol, fecha_registro
            FROM usuarios
            WHERE correo = ?
            """,
            (correo.lower(),),
        ).fetchone()
        return dict(row) if row else None

    def obtener_por_id(self, usuario_id: str) -> Optional[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        row = conn.execute(
            """
            SELECT id, nombre_completo, correo, password_hash, rol, fecha_registro
            FROM usuarios
            WHERE id = ?
            """,
            (usuario_id,),
        ).fetchone()
        return dict(row) if row else None
