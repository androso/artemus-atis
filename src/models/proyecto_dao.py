"""SQL operations for residential projects."""

from __future__ import annotations

from typing import Any

from .conexion import ConexionBD


ESQUEMA_SQL = """
CREATE TABLE IF NOT EXISTS proyectos (
    proyecto_id TEXT PRIMARY KEY,
    usuario_id TEXT NOT NULL,
    nombre TEXT NOT NULL,
    descripcion TEXT NOT NULL DEFAULT '',
    estado TEXT NOT NULL DEFAULT 'BORRADOR',
    fecha_creacion TEXT NOT NULL,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(usuario_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_proyectos_usuario_id
    ON proyectos(usuario_id);
"""

_SELECT_PROYECTO = """
    SELECT p.proyecto_id, p.usuario_id, p.nombre, p.descripcion, p.estado,
           p.fecha_creacion, u.nombre_completo AS propietario_nombre
    FROM proyectos AS p
    JOIN usuarios AS u ON u.usuario_id = p.usuario_id
"""


class ProyectoDAO:
    """Reads and writes the ``proyectos`` table."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def crear(
        self,
        proyecto_id: str,
        usuario_id: str,
        nombre: str,
        descripcion: str,
        estado: str,
        fecha_creacion: str,
    ) -> dict[str, Any]:
        with self._bd.bloqueo:
            conn = self._bd.obtener_conexion()
            conn.execute(
                """
                INSERT INTO proyectos
                    (proyecto_id, usuario_id, nombre, descripcion, estado, fecha_creacion)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (proyecto_id, usuario_id, nombre, descripcion, estado, fecha_creacion),
            )
            row = conn.execute(
                _SELECT_PROYECTO + " WHERE p.proyecto_id = ?",
                (proyecto_id,),
            ).fetchone()
        return dict(row)

    def obtener_por_id(self, proyecto_id: str) -> dict[str, Any] | None:
        with self._bd.bloqueo:
            row = self._bd.obtener_conexion().execute(
                _SELECT_PROYECTO + " WHERE p.proyecto_id = ?",
                (proyecto_id,),
            ).fetchone()
        return dict(row) if row else None

    def listar_por_usuario(self, usuario_id: str) -> list[dict[str, Any]]:
        with self._bd.bloqueo:
            rows = self._bd.obtener_conexion().execute(
                _SELECT_PROYECTO + " WHERE p.usuario_id = ? ORDER BY p.fecha_creacion DESC, p.nombre",
                (usuario_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def listar_todos(self) -> list[dict[str, Any]]:
        with self._bd.bloqueo:
            rows = self._bd.obtener_conexion().execute(
                _SELECT_PROYECTO + " ORDER BY p.fecha_creacion DESC, p.nombre",
            ).fetchall()
        return [dict(row) for row in rows]

    def actualizar_estado(self, proyecto_id: str, estado: str) -> None:
        with self._bd.bloqueo:
            self._bd.obtener_conexion().execute(
                "UPDATE proyectos SET estado = ? WHERE proyecto_id = ?",
                (estado, proyecto_id),
            )

    def eliminar(self, proyecto_id: str) -> bool:
        with self._bd.bloqueo:
            cursor = self._bd.obtener_conexion().execute(
                "DELETE FROM proyectos WHERE proyecto_id = ?",
                (proyecto_id,),
            )
        return cursor.rowcount > 0
