"""DAO para la tabla proyectos."""

from __future__ import annotations

from typing import Any, Optional

from .conexion import ConexionBD


class ProyectoDAO:
    """Ejecuta operaciones SQL sobre la tabla proyectos."""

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
        conn = self._bd.obtener_conexion()
        conn.execute(
            """
            INSERT INTO proyectos (id, usuario_id, nombre, descripcion, estado, fecha_creacion)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (proyecto_id, usuario_id, nombre, descripcion, estado, fecha_creacion),
        )
        return self.obtener_por_id(proyecto_id)  # type: ignore[return-value]

    def obtener_por_id(self, proyecto_id: str) -> Optional[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        row = conn.execute(
            """
            SELECT p.id, p.usuario_id, p.nombre, p.descripcion, p.estado,
                   p.fecha_creacion, p.resumen_actual_json,
                   u.nombre_completo AS propietario_nombre,
                   u.correo AS propietario_correo
            FROM proyectos p
            JOIN usuarios u ON u.id = p.usuario_id
            WHERE p.id = ?
            """,
            (proyecto_id,),
        ).fetchone()
        return dict(row) if row else None

    def listar_por_usuario(self, usuario_id: str) -> list[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        rows = conn.execute(
            """
            SELECT id, usuario_id, nombre, descripcion, estado, fecha_creacion
            FROM proyectos
            WHERE usuario_id = ?
            ORDER BY fecha_creacion DESC
            """,
            (usuario_id,),
        ).fetchall()
        return [dict(r) for r in rows]

    def listar_para_arquitecto(self) -> list[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        rows = conn.execute(
            """
            SELECT p.id, p.usuario_id, p.nombre, p.descripcion, p.estado, p.fecha_creacion,
                   u.nombre_completo AS propietario_nombre,
                   u.correo AS propietario_correo,
                   pr.id AS propuesta_id,
                   pr.estado AS propuesta_estado
            FROM proyectos p
            JOIN usuarios u ON u.id = p.usuario_id
            LEFT JOIN propuestas pr ON pr.proyecto_id = p.id
            WHERE p.estado IN ('PENDIENTE_REVISION', 'APROBADO', 'REQUIERE_AJUSTES')
               OR pr.estado IN ('ACEPTADA_PENDIENTE_REVISION', 'APROBADO', 'REQUIERE_AJUSTES')
            ORDER BY p.fecha_creacion DESC
            """,
        ).fetchall()
        return [dict(r) for r in rows]

    def actualizar_estado(self, proyecto_id: str, estado: str) -> None:
        conn = self._bd.obtener_conexion()
        conn.execute(
            "UPDATE proyectos SET estado = ? WHERE id = ?",
            (estado, proyecto_id),
        )

    def guardar_resumen(self, proyecto_id: str, resumen_json: str) -> None:
        conn = self._bd.obtener_conexion()
        conn.execute(
            "UPDATE proyectos SET resumen_actual_json = ? WHERE id = ?",
            (resumen_json, proyecto_id),
        )

    def eliminar(self, proyecto_id: str) -> bool:
        conn = self._bd.obtener_conexion()
        cur = conn.execute("DELETE FROM proyectos WHERE id = ?", (proyecto_id,))
        return cur.rowcount > 0
