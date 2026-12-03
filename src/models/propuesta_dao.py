"""SQL operations for a project's conceptual proposal (US-05)."""

from __future__ import annotations

from typing import Any

from .conexion import ConexionBD


# One proposal per project. Its versions live in ``versiones_layout``.
ESQUEMA_SQL = """
CREATE TABLE IF NOT EXISTS propuestas (
    propuesta_id TEXT PRIMARY KEY,
    proyecto_id TEXT NOT NULL UNIQUE,
    estado TEXT NOT NULL DEFAULT 'BORRADOR',
    fecha_creacion TEXT NOT NULL,
    FOREIGN KEY (proyecto_id) REFERENCES proyectos(proyecto_id) ON DELETE CASCADE
);
"""

_SELECT_PROPUESTA = "SELECT propuesta_id, proyecto_id, estado, fecha_creacion FROM propuestas"


class PropuestaDAO:
    """Reads and writes rows in ``propuestas``."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def crear(self, propuesta_id: str, proyecto_id: str, estado: str, fecha_creacion: str) -> dict[str, Any]:
        with self._bd.bloqueo:
            conn = self._bd.obtener_conexion()
            conn.execute(
                "INSERT INTO propuestas (propuesta_id, proyecto_id, estado, fecha_creacion) VALUES (?, ?, ?, ?)",
                (propuesta_id, proyecto_id, estado, fecha_creacion),
            )
            row = conn.execute(_SELECT_PROPUESTA + " WHERE propuesta_id = ?", (propuesta_id,)).fetchone()
        return dict(row)

    def obtener_por_proyecto(self, proyecto_id: str) -> dict[str, Any] | None:
        with self._bd.bloqueo:
            row = self._bd.obtener_conexion().execute(
                _SELECT_PROPUESTA + " WHERE proyecto_id = ?", (proyecto_id,)
            ).fetchone()
        return dict(row) if row else None

    def actualizar_estado(self, propuesta_id: str, estado: str) -> None:
        with self._bd.bloqueo:
            self._bd.obtener_conexion().execute(
                "UPDATE propuestas SET estado = ? WHERE propuesta_id = ?", (estado, propuesta_id)
            )
