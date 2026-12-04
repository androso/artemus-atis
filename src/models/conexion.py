"""Conexión y gestión de transacciones SQLite para Artemus App."""

from __future__ import annotations

import sqlite3
import threading
from contextlib import contextmanager
from typing import Iterator

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS usuarios (
    id TEXT PRIMARY KEY,
    nombre_completo TEXT NOT NULL,
    correo TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    rol TEXT NOT NULL CHECK (rol IN ('PROPIETARIO', 'ARQUITECTO')),
    fecha_registro TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS proyectos (
    id TEXT PRIMARY KEY,
    usuario_id TEXT NOT NULL,
    nombre TEXT NOT NULL,
    descripcion TEXT NOT NULL DEFAULT '',
    estado TEXT NOT NULL DEFAULT 'BORRADOR',
    fecha_creacion TEXT NOT NULL,
    resumen_actual_json TEXT,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS terrenos (
    id TEXT PRIMARY KEY,
    proyecto_id TEXT NOT NULL UNIQUE,
    frente REAL NOT NULL,
    fondo REAL NOT NULL,
    area_total REAL NOT NULL,
    orientacion TEXT NOT NULL CHECK (orientacion IN ('NORTE', 'SUR', 'ESTE', 'OESTE')),
    retiro REAL NOT NULL DEFAULT 1.0,
    FOREIGN KEY (proyecto_id) REFERENCES proyectos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS espacios_requeridos (
    id TEXT PRIMARY KEY,
    proyecto_id TEXT NOT NULL,
    tipo TEXT NOT NULL,
    zona TEXT NOT NULL CHECK (zona IN ('social', 'privada', 'servicio')),
    cantidad INTEGER NOT NULL DEFAULT 1,
    area_deseada REAL NOT NULL,
    es_personalizado INTEGER NOT NULL DEFAULT 0,
    planta_preferida INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (proyecto_id) REFERENCES proyectos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS preferencias_vivienda (
    id TEXT PRIMARY KEY,
    proyecto_id TEXT NOT NULL UNIQUE,
    estilo TEXT NOT NULL,
    numero_plantas INTEGER NOT NULL,
    estacionamientos INTEGER NOT NULL,
    ampliacion INTEGER NOT NULL DEFAULT 0,
    distribucion_niveles_json TEXT NOT NULL DEFAULT '{}',
    FOREIGN KEY (proyecto_id) REFERENCES proyectos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS propuestas (
    id TEXT PRIMARY KEY,
    proyecto_id TEXT NOT NULL UNIQUE,
    estado TEXT NOT NULL DEFAULT 'BORRADOR',
    fecha_creacion TEXT NOT NULL,
    FOREIGN KEY (proyecto_id) REFERENCES proyectos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS versiones_layout (
    id TEXT PRIMARY KEY,
    propuesta_id TEXT NOT NULL,
    numero INTEGER NOT NULL,
    estado TEXT NOT NULL CHECK (estado IN ('BORRADOR', 'ACEPTADA', 'OBSOLETA')),
    area_solicitada REAL NOT NULL,
    area_obtenida REAL NOT NULL,
    geometria_json TEXT NOT NULL,
    fecha_generacion TEXT NOT NULL,
    FOREIGN KEY (propuesta_id) REFERENCES propuestas(id) ON DELETE CASCADE,
    UNIQUE (propuesta_id, numero)
);

CREATE TABLE IF NOT EXISTS exportaciones (
    id TEXT PRIMARY KEY,
    version_id TEXT NOT NULL,
    formato TEXT NOT NULL CHECK (formato IN ('PDF', 'DXF')),
    nombre_archivo TEXT NOT NULL,
    ruta_archivo TEXT NOT NULL,
    fecha_exportacion TEXT NOT NULL,
    FOREIGN KEY (version_id) REFERENCES versiones_layout(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS revisiones_tecnicas (
    id TEXT PRIMARY KEY,
    version_id TEXT NOT NULL,
    arquitecto_id TEXT NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('APROBADO', 'REQUIERE_AJUSTES')),
    comentarios_tecnicos TEXT NOT NULL DEFAULT '',
    fecha_revision TEXT NOT NULL,
    FOREIGN KEY (version_id) REFERENCES versiones_layout(id) ON DELETE CASCADE,
    FOREIGN KEY (arquitecto_id) REFERENCES usuarios(id)
);

CREATE TABLE IF NOT EXISTS notificaciones (
    id TEXT PRIMARY KEY,
    usuario_id TEXT NOT NULL,
    proyecto_id TEXT NOT NULL,
    mensaje TEXT NOT NULL,
    leida INTEGER NOT NULL DEFAULT 0,
    fecha_creacion TEXT NOT NULL,
    FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
    FOREIGN KEY (proyecto_id) REFERENCES proyectos(id) ON DELETE CASCADE
);
"""


class ConexionBD:
    """Administra la conexión compartida SQLite y transacciones thread-safe (commit/rollback)."""

    def __init__(self, db_path: str = "artemus.db") -> None:
        self.db_path = db_path
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(
            db_path,
            check_same_thread=False,
            # Concurrent requests share this connection. Do not share cached statements.
            cached_statements=0,
            isolation_level=None,
        )
        self._conn.row_factory = sqlite3.Row
        self._en_transaccion = False
        self._lock_tx_sostenido = False
        self.inicializar_esquema()

    def inicializar_esquema(self) -> None:
        """Crea las tablas del sistema si aún no existen."""
        with self._lock:
            self._conn.executescript(SCHEMA_SQL)

    def obtener_conexion(self) -> sqlite3.Connection:
        """Devuelve la conexión SQLite activa."""
        return self._conn

    @property
    def en_transaccion(self) -> bool:
        """Indica si existe una transacción explícita abierta."""
        return self._en_transaccion

    def iniciar_transaccion(self) -> None:
        """Inicia una transacción explícita adquiriendo el cerrojo hasta commit/rollback."""
        self._lock.acquire()
        if not self._en_transaccion:
            try:
                self._conn.execute("BEGIN")
                self._en_transaccion = True
                self._lock_tx_sostenido = True
            except Exception:
                self._lock.release()
                raise
        else:
            # Transacción ya activa en este mismo hilo; liberar adquisición extra
            self._lock.release()

    def commit(self) -> None:
        """Confirma la transacción activa y libera el cerrojo."""
        with self._lock:
            if self._en_transaccion:
                try:
                    self._conn.execute("COMMIT")
                finally:
                    self._en_transaccion = False
                    if self._lock_tx_sostenido:
                        self._lock_tx_sostenido = False
                        self._lock.release()

    def rollback(self) -> None:
        """Revierte la transacción activa y libera el cerrojo."""
        with self._lock:
            if self._en_transaccion:
                try:
                    self._conn.execute("ROLLBACK")
                finally:
                    self._en_transaccion = False
                    if self._lock_tx_sostenido:
                        self._lock_tx_sostenido = False
                        self._lock.release()

    @contextmanager
    def transaccion(self) -> Iterator[sqlite3.Connection]:
        """Context manager seguro para ejecutar bloques atómicos con commit/rollback."""
        with self._lock:
            externa = self._en_transaccion
            if not externa:
                self.iniciar_transaccion()
            try:
                yield self._conn
                if not externa:
                    self.commit()
            except Exception:
                if not externa:
                    self.rollback()
                raise

    def cerrar(self) -> None:
        """Cierra la conexión a la base de datos."""
        with self._lock:
            if self._en_transaccion:
                self.rollback()
            self._conn.close()
