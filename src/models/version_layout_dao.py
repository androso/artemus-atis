"""DAO para la tabla versiones_layout."""

from __future__ import annotations

import json
from typing import Any, Optional

from .conexion import ConexionBD


class VersionLayoutDAO:
    """Ejecuta operaciones SQL sobre la tabla versiones_layout."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def _hydrate(self, row: Any) -> dict[str, Any]:
        item = dict(row)
        item["geometria"] = json.loads(item.pop("geometria_json"))
        return item

    def crear(
        self,
        version_id: str,
        propuesta_id: str,
        numero: int,
        estado: str,
        area_solicitada: float,
        area_obtenida: float,
        geometria: dict[str, Any],
        fecha_generacion: str,
    ) -> dict[str, Any]:
        conn = self._bd.obtener_conexion()
        conn.execute(
            """
            INSERT INTO versiones_layout
                (id, propuesta_id, numero, estado, area_solicitada, area_obtenida,
                 geometria_json, fecha_generacion)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                version_id,
                propuesta_id,
                numero,
                estado,
                area_solicitada,
                area_obtenida,
                json.dumps(geometria, ensure_ascii=False),
                fecha_generacion,
            ),
        )
        return self.obtener_por_id(version_id)  # type: ignore[return-value]

    def obtener_por_id(self, version_id: str) -> Optional[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        row = conn.execute(
            """
            SELECT id, propuesta_id, numero, estado, area_solicitada, area_obtenida,
                   geometria_json, fecha_generacion
            FROM versiones_layout
            WHERE id = ?
            """,
            (version_id,),
        ).fetchone()
        return self._hydrate(row) if row else None

    def listar_por_propuesta(self, propuesta_id: str) -> list[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        rows = conn.execute(
            """
            SELECT id, propuesta_id, numero, estado, area_solicitada, area_obtenida,
                   geometria_json, fecha_generacion
            FROM versiones_layout
            WHERE propuesta_id = ?
            ORDER BY numero ASC
            """,
            (propuesta_id,),
        ).fetchall()
        return [self._hydrate(r) for r in rows]

    def obtener_siguiente_numero(self, propuesta_id: str) -> int:
        conn = self._bd.obtener_conexion()
        row = conn.execute(
            "SELECT COALESCE(MAX(numero), 0) AS max_num FROM versiones_layout WHERE propuesta_id = ?",
            (propuesta_id,),
        ).fetchone()
        return int(row["max_num"]) + 1 if row else 1

    def obtener_aceptada(self, propuesta_id: str) -> Optional[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        row = conn.execute(
            """
            SELECT id, propuesta_id, numero, estado, area_solicitada, area_obtenida,
                   geometria_json, fecha_generacion
            FROM versiones_layout
            WHERE propuesta_id = ? AND estado = 'ACEPTADA'
            ORDER BY numero DESC
            LIMIT 1
            """,
            (propuesta_id,),
        ).fetchone()
        return self._hydrate(row) if row else None

    def actualizar_estado(self, version_id: str, estado: str) -> None:
        conn = self._bd.obtener_conexion()
        conn.execute(
            "UPDATE versiones_layout SET estado = ? WHERE id = ?",
            (estado, version_id),
        )

    def marcar_otras_obsoletas(self, propuesta_id: str, excepto_version_id: str) -> None:
        conn = self._bd.obtener_conexion()
        conn.execute(
            """
            UPDATE versiones_layout
            SET estado = 'OBSOLETA'
            WHERE propuesta_id = ? AND id != ? AND estado != 'OBSOLETA'
            """,
            (propuesta_id, excepto_version_id),
        )
