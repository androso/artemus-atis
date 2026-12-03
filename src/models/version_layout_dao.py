"""SQL operations for the generated 2D layout versions of a project (US-05)."""

from __future__ import annotations

from typing import Any

from .conexion import ConexionBD


# A version is immutable once written: its geometry and its plot snapshot never
# change. Only ``estado`` may move later (US-07 accepts a version), so the triggers
# below reject any other UPDATE. Placed elements keep a copy of the space name and
# zone, so deleting a required space later does not alter an old version.
ESQUEMA_SQL = """
CREATE TABLE IF NOT EXISTS versiones_layout (
    version_id TEXT PRIMARY KEY,
    proyecto_id TEXT NOT NULL,
    version_mayor INTEGER NOT NULL CHECK (version_mayor >= 1),
    version_menor INTEGER NOT NULL CHECK (version_menor >= 0),
    etiqueta TEXT NOT NULL,
    estado TEXT NOT NULL DEFAULT 'BORRADOR'
        CHECK (estado IN ('BORRADOR', 'ACEPTADA', 'OBSOLETA')),
    origen TEXT NOT NULL CHECK (origen IN ('GENERADA', 'EDITADA')),
    fecha_generacion TEXT NOT NULL,
    frente REAL NOT NULL CHECK (frente > 0),
    fondo REAL NOT NULL CHECK (fondo > 0),
    retiro REAL NOT NULL CHECK (retiro >= 0),
    ancho_construible REAL NOT NULL CHECK (ancho_construible > 0),
    fondo_construible REAL NOT NULL CHECK (fondo_construible > 0),
    numero_plantas INTEGER NOT NULL CHECK (numero_plantas BETWEEN 1 AND 3),
    factor_escala REAL NOT NULL CHECK (factor_escala > 0 AND factor_escala <= 1),
    area_solicitada REAL NOT NULL CHECK (area_solicitada >= 0),
    area_obtenida REAL NOT NULL CHECK (area_obtenida >= 0),
    area_circulacion REAL NOT NULL CHECK (area_circulacion >= 0),
    FOREIGN KEY (proyecto_id) REFERENCES proyectos(proyecto_id) ON DELETE CASCADE,
    UNIQUE (proyecto_id, version_mayor, version_menor)
);

CREATE INDEX IF NOT EXISTS idx_versiones_layout_proyecto_id
    ON versiones_layout(proyecto_id);

CREATE TABLE IF NOT EXISTS espacios_colocados (
    colocado_id TEXT PRIMARY KEY,
    version_id TEXT NOT NULL,
    orden INTEGER NOT NULL,
    espacio_id TEXT,
    categoria TEXT NOT NULL CHECK (categoria IN ('RECINTO', 'CIRCULACION', 'ESCALERA')),
    nombre TEXT NOT NULL,
    tipo TEXT NOT NULL,
    zona TEXT CHECK (zona IS NULL OR zona IN ('social', 'privada', 'servicio')),
    planta INTEGER NOT NULL CHECK (planta BETWEEN 1 AND 3),
    pos_x REAL NOT NULL,
    pos_y REAL NOT NULL,
    ancho REAL NOT NULL CHECK (ancho > 0),
    alto REAL NOT NULL CHECK (alto > 0),
    area_solicitada REAL,
    area_obtenida REAL NOT NULL CHECK (area_obtenida >= 0),
    FOREIGN KEY (version_id) REFERENCES versiones_layout(version_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_espacios_colocados_version_id
    ON espacios_colocados(version_id);

CREATE TRIGGER IF NOT EXISTS trg_espacios_colocados_inmutables
BEFORE UPDATE ON espacios_colocados
BEGIN
    SELECT RAISE(ABORT, 'Los espacios de una versión de layout son inmutables.');
END;

CREATE TRIGGER IF NOT EXISTS trg_versiones_layout_inmutables
BEFORE UPDATE OF version_id, proyecto_id, version_mayor, version_menor, etiqueta, origen,
    fecha_generacion, frente, fondo, retiro, ancho_construible, fondo_construible,
    numero_plantas, factor_escala, area_solicitada, area_obtenida, area_circulacion
ON versiones_layout
BEGIN
    SELECT RAISE(ABORT, 'Una versión de layout es inmutable; solo puede cambiar su estado.');
END;
"""

_COLUMNAS_VERSION = (
    "version_id", "proyecto_id", "version_mayor", "version_menor", "etiqueta", "estado",
    "origen", "fecha_generacion", "frente", "fondo", "retiro", "ancho_construible",
    "fondo_construible", "numero_plantas", "factor_escala", "area_solicitada",
    "area_obtenida", "area_circulacion",
)

_COLUMNAS_ELEMENTO = (
    "colocado_id", "version_id", "orden", "espacio_id", "categoria", "nombre", "tipo",
    "zona", "planta", "pos_x", "pos_y", "ancho", "alto", "area_solicitada", "area_obtenida",
)

_SELECT_VERSION = f"SELECT {', '.join(_COLUMNAS_VERSION)} FROM versiones_layout"
_SELECT_ELEMENTOS = (
    f"SELECT {', '.join(_COLUMNAS_ELEMENTO)} FROM espacios_colocados "
    "WHERE version_id = ? ORDER BY orden"
)
_ORDEN_VERSIONES = " ORDER BY version_mayor, version_menor"


class VersionLayoutDAO:
    """Writes layout versions once and reads them back; it never rewrites geometry."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def siguiente_version_mayor(self, proyecto_id: str) -> int:
        with self._bd.bloqueo:
            row = self._bd.obtener_conexion().execute(
                "SELECT COALESCE(MAX(version_mayor), 0) + 1 FROM versiones_layout WHERE proyecto_id = ?",
                (proyecto_id,),
            ).fetchone()
        return int(row[0])

    def crear(self, version: dict[str, Any], elementos: list[dict[str, Any]]) -> dict[str, Any]:
        """Insert a version and its placed elements. Call it inside a transaction."""
        filas_elementos = []
        for elemento in elementos:
            fila = {**elemento, "version_id": version["version_id"]}
            filas_elementos.append(tuple(fila[columna] for columna in _COLUMNAS_ELEMENTO))
        with self._bd.bloqueo:
            conn = self._bd.obtener_conexion()
            conn.execute(
                f"INSERT INTO versiones_layout ({', '.join(_COLUMNAS_VERSION)}) "
                f"VALUES ({', '.join('?' for _ in _COLUMNAS_VERSION)})",
                tuple(version[columna] for columna in _COLUMNAS_VERSION),
            )
            conn.executemany(
                f"INSERT INTO espacios_colocados ({', '.join(_COLUMNAS_ELEMENTO)}) "
                f"VALUES ({', '.join('?' for _ in _COLUMNAS_ELEMENTO)})",
                filas_elementos,
            )
            creada = self.obtener_por_id(version["version_id"])
        if creada is None:
            raise RuntimeError("No se pudo leer la versión de layout recién creada.")
        return creada

    def listar_por_proyecto(self, proyecto_id: str) -> list[dict[str, Any]]:
        """Version summaries (without elements), oldest first."""
        with self._bd.bloqueo:
            rows = self._bd.obtener_conexion().execute(
                _SELECT_VERSION + " WHERE proyecto_id = ?" + _ORDEN_VERSIONES,
                (proyecto_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def obtener_por_id(self, version_id: str) -> dict[str, Any] | None:
        """The version with its ``elementos``, or None."""
        with self._bd.bloqueo:
            conn = self._bd.obtener_conexion()
            row = conn.execute(_SELECT_VERSION + " WHERE version_id = ?", (version_id,)).fetchone()
            if row is None:
                return None
            elementos = conn.execute(_SELECT_ELEMENTOS, (version_id,)).fetchall()
        return {**dict(row), "elementos": [dict(elemento) for elemento in elementos]}
