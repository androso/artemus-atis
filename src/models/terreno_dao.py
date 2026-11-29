"""DAO para la tabla terrenos."""

from __future__ import annotations

from typing import Any, Optional

from .conexion import ConexionBD


class TerrenoDAO:
    """Ejecuta operaciones SQL sobre la tabla terrenos."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def obtener_por_proyecto(self, proyecto_id: str) -> Optional[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        row = conn.execute(
            """
            SELECT id, proyecto_id, frente, fondo, area_total, orientacion, retiro
            FROM terrenos
            WHERE proyecto_id = ?
            """,
            (proyecto_id,),
        ).fetchone()
        return dict(row) if row else None

    def guardar(
        self,
        terreno_id: str,
        proyecto_id: str,
        frente: float,
        fondo: float,
        area_total: float,
        orientacion: str,
        retiro: float,
    ) -> dict[str, Any]:
        conn = self._bd.obtener_conexion()
        existente = self.obtener_por_proyecto(proyecto_id)
        if existente:
            conn.execute(
                """
                UPDATE terrenos
                SET frente = ?, fondo = ?, area_total = ?, orientacion = ?, retiro = ?
                WHERE proyecto_id = ?
                """,
                (frente, fondo, area_total, orientacion, retiro, proyecto_id),
            )
        else:
            conn.execute(
                """
                INSERT INTO terrenos (id, proyecto_id, frente, fondo, area_total, orientacion, retiro)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (terreno_id, proyecto_id, frente, fondo, area_total, orientacion, retiro),
            )
        return self.obtener_por_proyecto(proyecto_id)  # type: ignore[return-value]
