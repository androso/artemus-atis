"""DAO para la tabla propuestas."""

from __future__ import annotations

from typing import Any, Optional

from .conexion import ConexionBD


class PropuestaDAO:
    """Ejecuta operaciones SQL sobre la tabla propuestas."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def crear(
        self,
        propuesta_id: str,
        proyecto_id: str,
        estado: str,
        fecha_creacion: str,
    ) -> dict[str, Any]:
        conn = self._bd.obtener_conexion()
        conn.execute(
            """
            INSERT INTO propuestas (id, proyecto_id, estado, fecha_creacion)
            VALUES (?, ?, ?, ?)
            """,
            (propuesta_id, proyecto_id, estado, fecha_creacion),
        )
        return self.obtener_por_id(propuesta_id)  # type: ignore[return-value]

    def obtener_por_id(self, propuesta_id: str) -> Optional[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        row = conn.execute(
            """
            SELECT id, proyecto_id, estado, fecha_creacion
            FROM propuestas
            WHERE id = ?
            """,
            (propuesta_id,),
        ).fetchone()
        return dict(row) if row else None

    def obtener_por_proyecto(self, proyecto_id: str) -> Optional[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        row = conn.execute(
            """
            SELECT id, proyecto_id, estado, fecha_creacion
            FROM propuestas
            WHERE proyecto_id = ?
            """,
            (proyecto_id,),
        ).fetchone()
        return dict(row) if row else None

    def actualizar_estado(self, propuesta_id: str, estado: str) -> None:
        conn = self._bd.obtener_conexion()
        conn.execute(
            "UPDATE propuestas SET estado = ? WHERE id = ?",
            (estado, propuesta_id),
        )
