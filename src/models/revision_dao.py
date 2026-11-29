"""DAO para la tabla revisiones_tecnicas."""

from __future__ import annotations

from typing import Any

from .conexion import ConexionBD


class RevisionDAO:
    """Ejecuta operaciones SQL sobre la tabla revisiones_tecnicas."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def crear(
        self,
        revision_id: str,
        version_id: str,
        arquitecto_id: str,
        decision: str,
        comentarios_tecnicos: str,
        fecha_revision: str,
    ) -> dict[str, Any]:
        conn = self._bd.obtener_conexion()
        conn.execute(
            """
            INSERT INTO revisiones_tecnicas
                (id, version_id, arquitecto_id, decision, comentarios_tecnicos, fecha_revision)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (revision_id, version_id, arquitecto_id, decision, comentarios_tecnicos, fecha_revision),
        )
        row = conn.execute(
            """
            SELECT r.id, r.version_id, r.arquitecto_id, r.decision,
                   r.comentarios_tecnicos, r.fecha_revision,
                   u.nombre_completo AS arquitecto_nombre,
                   u.correo AS arquitecto_correo
            FROM revisiones_tecnicas r
            JOIN usuarios u ON u.id = r.arquitecto_id
            WHERE r.id = ?
            """,
            (revision_id,),
        ).fetchone()
        return dict(row)

    def listar_por_proyecto(self, proyecto_id: str) -> list[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        rows = conn.execute(
            """
            SELECT r.id, r.version_id, v.numero AS version_numero,
                   r.arquitecto_id, r.decision, r.comentarios_tecnicos, r.fecha_revision,
                   u.nombre_completo AS arquitecto_nombre,
                   u.correo AS arquitecto_correo
            FROM revisiones_tecnicas r
            JOIN versiones_layout v ON v.id = r.version_id
            JOIN propuestas pr ON pr.id = v.propuesta_id
            JOIN usuarios u ON u.id = r.arquitecto_id
            WHERE pr.proyecto_id = ?
            ORDER BY r.fecha_revision DESC
            """,
            (proyecto_id,),
        ).fetchall()
        return [dict(r) for r in rows]
