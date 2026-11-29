"""DAO para la tabla exportaciones."""

from __future__ import annotations

from typing import Any

from .conexion import ConexionBD


class ExportacionDAO:
    """Ejecuta operaciones SQL sobre la tabla exportaciones."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def crear(
        self,
        exportacion_id: str,
        version_id: str,
        formato: str,
        nombre_archivo: str,
        ruta_archivo: str,
        fecha_exportacion: str,
    ) -> dict[str, Any]:
        conn = self._bd.obtener_conexion()
        conn.execute(
            """
            INSERT INTO exportaciones
                (id, version_id, formato, nombre_archivo, ruta_archivo, fecha_exportacion)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (exportacion_id, version_id, formato, nombre_archivo, ruta_archivo, fecha_exportacion),
        )
        row = conn.execute(
            """
            SELECT id, version_id, formato, nombre_archivo, ruta_archivo, fecha_exportacion
            FROM exportaciones
            WHERE id = ?
            """,
            (exportacion_id,),
        ).fetchone()
        return dict(row)

    def listar_por_version(self, version_id: str) -> list[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        rows = conn.execute(
            """
            SELECT id, version_id, formato, nombre_archivo, ruta_archivo, fecha_exportacion
            FROM exportaciones
            WHERE version_id = ?
            ORDER BY fecha_exportacion DESC
            """,
            (version_id,),
        ).fetchall()
        return [dict(r) for r in rows]
