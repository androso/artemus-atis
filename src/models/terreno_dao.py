"""SQL operations for the plot of land linked to a project."""

from __future__ import annotations

from typing import Any

from .conexion import ConexionBD


ESQUEMA_SQL = """
CREATE TABLE IF NOT EXISTS terrenos (
    terreno_id TEXT PRIMARY KEY,
    proyecto_id TEXT NOT NULL UNIQUE,
    frente REAL NOT NULL CHECK (frente > 0),
    fondo REAL NOT NULL CHECK (fondo > 0),
    area_total REAL NOT NULL CHECK (area_total > 0),
    orientacion TEXT NOT NULL CHECK (orientacion IN ('NORTE', 'SUR', 'ESTE', 'OESTE')),
    retiro REAL NOT NULL DEFAULT 1.0 CHECK (retiro >= 0),
    fecha_actualizacion TEXT NOT NULL,
    FOREIGN KEY (proyecto_id) REFERENCES proyectos(proyecto_id) ON DELETE CASCADE
);
"""

_SELECT_TERRENO = """
    SELECT terreno_id, proyecto_id, frente, fondo, area_total, orientacion, retiro,
           fecha_actualizacion
    FROM terrenos
    WHERE proyecto_id = ?
"""


class TerrenoDAO:
    """Reads and writes the ``terrenos`` table (one row per project)."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def guardar(
        self,
        terreno_id: str,
        proyecto_id: str,
        frente: float,
        fondo: float,
        area_total: float,
        orientacion: str,
        retiro: float,
        fecha_actualizacion: str,
    ) -> dict[str, Any]:
        """Insert the project's plot, or update it in place if it already exists.

        On update the existing ``terreno_id`` is kept and ``terreno_id`` is ignored.
        """
        with self._bd.bloqueo:
            conn = self._bd.obtener_conexion()
            conn.execute(
                """
                INSERT INTO terrenos
                    (terreno_id, proyecto_id, frente, fondo, area_total, orientacion, retiro,
                     fecha_actualizacion)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (proyecto_id) DO UPDATE SET
                    frente = excluded.frente,
                    fondo = excluded.fondo,
                    area_total = excluded.area_total,
                    orientacion = excluded.orientacion,
                    retiro = excluded.retiro,
                    fecha_actualizacion = excluded.fecha_actualizacion
                """,
                (terreno_id, proyecto_id, frente, fondo, area_total, orientacion, retiro, fecha_actualizacion),
            )
            row = conn.execute(_SELECT_TERRENO, (proyecto_id,)).fetchone()
        return dict(row)

    def obtener_por_proyecto(self, proyecto_id: str) -> dict[str, Any] | None:
        with self._bd.bloqueo:
            row = self._bd.obtener_conexion().execute(_SELECT_TERRENO, (proyecto_id,)).fetchone()
        return dict(row) if row else None
