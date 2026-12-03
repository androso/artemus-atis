"""SQL operations for the immutable 2D layout versions of a proposal (US-05)."""

from __future__ import annotations

import json
from typing import Any

from .conexion import ConexionBD


# A version is immutable once written. Only ``estado`` may change (a new generation
# marks older drafts OBSOLETA, and US-07 accepts a version), so the trigger rejects
# an UPDATE of any other column. ``geometria_json`` holds the whole layout: rooms,
# circulation, doors, windows, parking, expansion area and the area balance.
ESQUEMA_SQL = """
CREATE TABLE IF NOT EXISTS versiones_layout (
    version_id TEXT PRIMARY KEY,
    propuesta_id TEXT NOT NULL,
    numero INTEGER NOT NULL CHECK (numero >= 1),
    estado TEXT NOT NULL CHECK (estado IN ('BORRADOR', 'ACEPTADA', 'OBSOLETA')),
    area_solicitada REAL NOT NULL CHECK (area_solicitada >= 0),
    area_obtenida REAL NOT NULL CHECK (area_obtenida >= 0),
    geometria_json TEXT NOT NULL,
    fecha_generacion TEXT NOT NULL,
    FOREIGN KEY (propuesta_id) REFERENCES propuestas(propuesta_id) ON DELETE CASCADE,
    UNIQUE (propuesta_id, numero)
);

CREATE INDEX IF NOT EXISTS idx_versiones_layout_propuesta_id
    ON versiones_layout(propuesta_id);

CREATE TRIGGER IF NOT EXISTS trg_versiones_layout_inmutables
BEFORE UPDATE OF version_id, propuesta_id, numero, area_solicitada, area_obtenida,
    geometria_json, fecha_generacion
ON versiones_layout
BEGIN
    SELECT RAISE(ABORT, 'Una versión de layout es inmutable; solo puede cambiar su estado.');
END;
"""

_SELECT_VERSION = """
    SELECT version_id, propuesta_id, numero, estado, area_solicitada, area_obtenida,
           geometria_json, fecha_generacion
    FROM versiones_layout
"""


def version_mayor(version: dict[str, Any]) -> int:
    """Major number of a version: each generation starts a new one (US-05)."""
    return int(version["geometria"].get("version_mayor", version["numero"]))


def version_menor(version: dict[str, Any]) -> int:
    """Minor number: each manual edit or restore of that major adds one (US-06)."""
    return int(version["geometria"].get("version_menor", 0))


def _hidratar(row: Any) -> dict[str, Any]:
    # ``numero`` is the sequential, unique number of the version. The code shown to
    # the user (v1.0, v1.1, v2.0) comes from the major and minor numbers stored in
    # the geometry when the version was written; older versions have neither and
    # read as v<numero>.0.
    version = dict(row)
    version["geometria"] = json.loads(version.pop("geometria_json"))
    version["codigo_version"] = f"v{version_mayor(version)}.{version_menor(version)}"
    return version


class VersionLayoutDAO:
    """Writes layout versions once and reads them back; it never rewrites geometry."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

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
        with self._bd.bloqueo:
            conn = self._bd.obtener_conexion()
            conn.execute(
                """
                INSERT INTO versiones_layout
                    (version_id, propuesta_id, numero, estado, area_solicitada, area_obtenida,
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
            row = conn.execute(_SELECT_VERSION + " WHERE version_id = ?", (version_id,)).fetchone()
        return _hidratar(row)

    def listar_por_propuesta(self, propuesta_id: str) -> list[dict[str, Any]]:
        """Every version of the proposal, newest first."""
        with self._bd.bloqueo:
            rows = self._bd.obtener_conexion().execute(
                _SELECT_VERSION + " WHERE propuesta_id = ? ORDER BY numero DESC", (propuesta_id,)
            ).fetchall()
        return [_hidratar(row) for row in rows]

    def obtener_por_id(self, version_id: str) -> dict[str, Any] | None:
        with self._bd.bloqueo:
            row = self._bd.obtener_conexion().execute(
                _SELECT_VERSION + " WHERE version_id = ?", (version_id,)
            ).fetchone()
        return _hidratar(row) if row else None

    def obtener_siguiente_numero(self, propuesta_id: str) -> int:
        with self._bd.bloqueo:
            row = self._bd.obtener_conexion().execute(
                "SELECT COALESCE(MAX(numero), 0) + 1 FROM versiones_layout WHERE propuesta_id = ?",
                (propuesta_id,),
            ).fetchone()
        return int(row[0])

    def marcar_borradores_obsoletos(self, propuesta_id: str) -> None:
        """Mark every BORRADOR version OBSOLETA; an ACEPTADA version is left alone."""
        with self._bd.bloqueo:
            self._bd.obtener_conexion().execute(
                "UPDATE versiones_layout SET estado = 'OBSOLETA' WHERE propuesta_id = ? AND estado = 'BORRADOR'",
                (propuesta_id,),
            )

    def actualizar_estado(self, version_id: str, estado: str) -> None:
        with self._bd.bloqueo:
            self._bd.obtener_conexion().execute(
                "UPDATE versiones_layout SET estado = ? WHERE version_id = ?", (estado, version_id)
            )

    def obtener_aceptada(self, propuesta_id: str) -> dict[str, Any] | None:
        with self._bd.bloqueo:
            row = self._bd.obtener_conexion().execute(
                _SELECT_VERSION + " WHERE propuesta_id = ? AND estado = 'ACEPTADA' ORDER BY numero DESC LIMIT 1",
                (propuesta_id,),
            ).fetchone()
        return _hidratar(row) if row else None
