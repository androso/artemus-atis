"""SQLite connection and schema ownership for the data layer."""

from __future__ import annotations

import importlib
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator


SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS usuarios (
    usuario_id TEXT PRIMARY KEY,
    nombre_completo TEXT NOT NULL,
    correo TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    rol TEXT NOT NULL CHECK (rol IN ('PROPIETARIO', 'ARQUITECTO')),
    fecha_registro TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_sessions (
    jti TEXT PRIMARY KEY,
    usuario_id TEXT NOT NULL,
    last_activity REAL NOT NULL,
    expires_at REAL NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1)),
    FOREIGN KEY (usuario_id) REFERENCES usuarios(usuario_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_auth_sessions_usuario_id
    ON auth_sessions(usuario_id);
"""

# Model modules that own a schema fragment (an ``ESQUEMA_SQL`` constant).
# They run after SCHEMA_SQL, in this order: list a module after the modules
# whose tables it references. Add each new story's module at the end.
MODULOS_ESQUEMA: tuple[str, ...] = (
    "proyecto_dao",
    "terreno_dao",
    "espacio_dao",
    "preferencias_dao",
    "propuesta_dao",
    "version_layout_dao",
    "revision_dao",
    "notificacion_dao",
)


class ConexionBD:
    """Owns a shared, thread-safe SQLite connection and its transaction boundary."""

    def __init__(
        self,
        db_path: str | Path = "artemus.db",
        *,
        timeout: float = 5.0,
        esquema_base: str = SCHEMA_SQL,
        modulos_esquema: tuple[str, ...] = MODULOS_ESQUEMA,
    ) -> None:
        self.db_path = str(db_path)
        self._esquema_base = esquema_base
        self._modulos_esquema = modulos_esquema
        if self.db_path != ":memory:":
            Path(self.db_path).expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)

        self._lock = threading.RLock()
        self._cerrada = False
        self._conn = sqlite3.connect(
            self.db_path,
            check_same_thread=False,
            isolation_level=None,
            timeout=timeout,
        )
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA foreign_keys = ON")
        try:
            self.inicializar_esquema()
        except Exception:
            self._conn.close()
            self._cerrada = True
            raise

    @property
    def bloqueo(self) -> threading.RLock:
        """Lock used by DAOs when they need a consistent connection operation."""
        return self._lock

    def obtener_conexion(self) -> sqlite3.Connection:
        """Return the shared SQLite connection while the database is open."""
        if self._cerrada:
            raise RuntimeError("La conexión a la base de datos está cerrada.")
        return self._conn

    def inicializar_esquema(self) -> None:
        """Create the configured base schema and module tables if they do not exist."""
        with self._lock:
            if self._esquema_base:
                self._conn.executescript(self._esquema_base)
            for nombre in self._modulos_esquema:
                # Imported here: the DAO modules import ConexionBD from this module.
                modulo = importlib.import_module(f".{nombre}", __package__)
                self._conn.executescript(modulo.ESQUEMA_SQL)

    @contextmanager
    def transaccion(self) -> Iterator[sqlite3.Connection]:
        """Run a transaction atomically across DAO calls."""
        with self._lock:
            conn = self.obtener_conexion()
            conn.execute("BEGIN IMMEDIATE")
            try:
                yield conn
            except Exception:
                conn.rollback()
                raise
            else:
                conn.commit()

    def cerrar(self) -> None:
        """Close the database connection; safe to call more than once."""
        with self._lock:
            if not self._cerrada:
                self._conn.close()
                self._cerrada = True
