"""DAO para la tabla notificaciones."""

from __future__ import annotations

from typing import Any

from .conexion import ConexionBD


class NotificacionDAO:
    """Ejecuta operaciones SQL sobre la tabla notificaciones."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def crear(
        self,
        notificacion_id: str,
        usuario_id: str,
        proyecto_id: str,
        mensaje: str,
        fecha_creacion: str,
    ) -> dict[str, Any]:
        conn = self._bd.obtener_conexion()
        conn.execute(
            """
            INSERT INTO notificaciones (id, usuario_id, proyecto_id, mensaje, leida, fecha_creacion)
            VALUES (?, ?, ?, ?, 0, ?)
            """,
            (notificacion_id, usuario_id, proyecto_id, mensaje, fecha_creacion),
        )
        row = conn.execute(
            """
            SELECT id, usuario_id, proyecto_id, mensaje, leida, fecha_creacion
            FROM notificaciones
            WHERE id = ?
            """,
            (notificacion_id,),
        ).fetchone()
        item = dict(row)
        item["leida"] = bool(item["leida"])
        return item

    def listar_por_usuario(self, usuario_id: str) -> list[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        rows = conn.execute(
            """
            SELECT n.id, n.usuario_id, n.proyecto_id, p.nombre AS proyecto_nombre,
                   n.mensaje, n.leida, n.fecha_creacion
            FROM notificaciones n
            JOIN proyectos p ON p.id = n.proyecto_id
            WHERE n.usuario_id = ?
            ORDER BY n.fecha_creacion DESC
            """,
            (usuario_id,),
        ).fetchall()
        result = []
        for r in rows:
            item = dict(r)
            item["leida"] = bool(item["leida"])
            result.append(item)
        return result

    def marcar_leida(self, notificacion_id: str, usuario_id: str) -> bool:
        conn = self._bd.obtener_conexion()
        cur = conn.execute(
            "UPDATE notificaciones SET leida = 1 WHERE id = ? AND usuario_id = ?",
            (notificacion_id, usuario_id),
        )
        return cur.rowcount > 0
