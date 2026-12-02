"""SQL operations for the spaces required by a residential project."""

from __future__ import annotations

from typing import Any

from .conexion import ConexionBD


ESQUEMA_SQL = """
CREATE TABLE IF NOT EXISTS espacios_requeridos (
    espacio_id TEXT PRIMARY KEY,
    proyecto_id TEXT NOT NULL,
    tipo TEXT NOT NULL,
    zona TEXT NOT NULL CHECK (zona IN ('social', 'privada', 'servicio')),
    cantidad INTEGER NOT NULL CHECK (cantidad BETWEEN 1 AND 10),
    area_deseada REAL NOT NULL CHECK (area_deseada > 0),
    es_personalizado INTEGER NOT NULL DEFAULT 0 CHECK (es_personalizado IN (0, 1)),
    planta_preferida INTEGER NOT NULL DEFAULT 1 CHECK (planta_preferida BETWEEN 1 AND 3),
    FOREIGN KEY (proyecto_id) REFERENCES proyectos(proyecto_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_espacios_requeridos_proyecto_id
    ON espacios_requeridos(proyecto_id);
"""

_SELECT_ESPACIO = """
    SELECT espacio_id, proyecto_id, tipo, zona, cantidad, area_deseada,
           es_personalizado, planta_preferida
    FROM espacios_requeridos
"""


class EspacioDAO:
    """Reads and writes rows in ``espacios_requeridos``."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    @staticmethod
    def _normalizar(row: Any) -> dict[str, Any]:
        espacio = dict(row)
        espacio["es_personalizado"] = bool(espacio["es_personalizado"])
        return espacio

    def crear(
        self,
        espacio_id: str,
        proyecto_id: str,
        tipo: str,
        zona: str,
        cantidad: int,
        area_deseada: float,
        es_personalizado: bool = False,
        planta_preferida: int = 1,
    ) -> dict[str, Any]:
        with self._bd.bloqueo:
            conn = self._bd.obtener_conexion()
            conn.execute(
                """
                INSERT INTO espacios_requeridos
                    (espacio_id, proyecto_id, tipo, zona, cantidad, area_deseada,
                     es_personalizado, planta_preferida)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    espacio_id,
                    proyecto_id,
                    tipo,
                    zona,
                    cantidad,
                    area_deseada,
                    int(es_personalizado),
                    planta_preferida,
                ),
            )
            row = conn.execute(_SELECT_ESPACIO + " WHERE espacio_id = ?", (espacio_id,)).fetchone()
        return self._normalizar(row)

    def listar_por_proyecto(self, proyecto_id: str) -> list[dict[str, Any]]:
        with self._bd.bloqueo:
            rows = self._bd.obtener_conexion().execute(
                _SELECT_ESPACIO + " WHERE proyecto_id = ? ORDER BY rowid",
                (proyecto_id,),
            ).fetchall()
        return [self._normalizar(row) for row in rows]

    def obtener_por_id(self, espacio_id: str) -> dict[str, Any] | None:
        with self._bd.bloqueo:
            row = self._bd.obtener_conexion().execute(
                _SELECT_ESPACIO + " WHERE espacio_id = ?",
                (espacio_id,),
            ).fetchone()
        return self._normalizar(row) if row else None

    def actualizar(
        self,
        espacio_id: str,
        tipo: str,
        zona: str,
        cantidad: int,
        area_deseada: float,
        planta_preferida: int | None = None,
        es_personalizado: bool | None = None,
    ) -> dict[str, Any] | None:
        with self._bd.bloqueo:
            cursor = self._bd.obtener_conexion().execute(
                """
                UPDATE espacios_requeridos
                SET tipo = ?, zona = ?, cantidad = ?, area_deseada = ?,
                    planta_preferida = COALESCE(?, planta_preferida),
                    es_personalizado = COALESCE(?, es_personalizado)
                WHERE espacio_id = ?
                """,
                (
                    tipo,
                    zona,
                    cantidad,
                    area_deseada,
                    planta_preferida,
                    int(es_personalizado) if es_personalizado is not None else None,
                    espacio_id,
                ),
            )
            if cursor.rowcount == 0:
                return None
            row = self._bd.obtener_conexion().execute(
                _SELECT_ESPACIO + " WHERE espacio_id = ?",
                (espacio_id,),
            ).fetchone()
        return self._normalizar(row) if row else None

    def actualizar_plantas_preferidas(self, proyecto_id: str, distribucion_niveles: dict[str, int]) -> None:
        """Update canonical room levels for this project only."""
        if not distribucion_niveles:
            return
        with self._bd.bloqueo:
            self._bd.obtener_conexion().executemany(
                """
                UPDATE espacios_requeridos
                SET planta_preferida = ?
                WHERE proyecto_id = ? AND espacio_id = ?
                """,
                [
                    (nivel, proyecto_id, espacio_id)
                    for espacio_id, nivel in distribucion_niveles.items()
                ],
            )

    def eliminar(self, espacio_id: str) -> bool:
        with self._bd.bloqueo:
            cursor = self._bd.obtener_conexion().execute(
                "DELETE FROM espacios_requeridos WHERE espacio_id = ?",
                (espacio_id,),
            )
        return cursor.rowcount > 0
