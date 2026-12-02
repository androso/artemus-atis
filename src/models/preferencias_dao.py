"""SQL operations for a project's housing preferences (US-04)."""

from __future__ import annotations

from typing import Any

from .conexion import ConexionBD


ESQUEMA_SQL = """
CREATE TABLE IF NOT EXISTS preferencias_vivienda (
    preferencia_id TEXT PRIMARY KEY,
    proyecto_id TEXT NOT NULL UNIQUE,
    estilo TEXT NOT NULL,
    numero_plantas INTEGER NOT NULL CHECK (numero_plantas BETWEEN 1 AND 3),
    estacionamientos INTEGER NOT NULL CHECK (estacionamientos BETWEEN 0 AND 10),
    ampliacion INTEGER NOT NULL CHECK (ampliacion IN (0, 1)),
    FOREIGN KEY (proyecto_id) REFERENCES proyectos(proyecto_id) ON DELETE CASCADE
);
"""

_SELECT_PREFERENCIAS = """
    SELECT preferencia_id, proyecto_id, estilo, numero_plantas,
           estacionamientos, ampliacion
    FROM preferencias_vivienda
"""


class PreferenciasDAO:
    """Reads and writes the preference record for each project."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    @staticmethod
    def _normalizar(row: Any) -> dict[str, Any]:
        preferencias = dict(row)
        preferencias["ampliacion"] = bool(preferencias["ampliacion"])
        return preferencias

    def obtener_por_proyecto(self, proyecto_id: str) -> dict[str, Any] | None:
        with self._bd.bloqueo:
            row = self._bd.obtener_conexion().execute(
                _SELECT_PREFERENCIAS + " WHERE proyecto_id = ?",
                (proyecto_id,),
            ).fetchone()
        return self._normalizar(row) if row else None

    def guardar(
        self,
        preferencia_id: str,
        proyecto_id: str,
        estilo: str,
        numero_plantas: int,
        estacionamientos: int,
        ampliacion: bool,
    ) -> dict[str, Any]:
        with self._bd.bloqueo:
            conn = self._bd.obtener_conexion()
            conn.execute(
                """
                INSERT INTO preferencias_vivienda
                    (preferencia_id, proyecto_id, estilo, numero_plantas,
                     estacionamientos, ampliacion)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(proyecto_id) DO UPDATE SET
                    estilo = excluded.estilo,
                    numero_plantas = excluded.numero_plantas,
                    estacionamientos = excluded.estacionamientos,
                    ampliacion = excluded.ampliacion
                """,
                (
                    preferencia_id,
                    proyecto_id,
                    estilo,
                    numero_plantas,
                    estacionamientos,
                    int(ampliacion),
                ),
            )
            row = conn.execute(
                _SELECT_PREFERENCIAS + " WHERE proyecto_id = ?",
                (proyecto_id,),
            ).fetchone()
        return self._normalizar(row)
