"""Persistence for immutable technical reviews."""

ESQUEMA_SQL = """
CREATE TABLE IF NOT EXISTS revisiones_tecnicas (
    revision_id TEXT PRIMARY KEY,
    version_id TEXT NOT NULL REFERENCES versiones_layout(version_id) ON DELETE CASCADE,
    arquitecto_id TEXT NOT NULL REFERENCES usuarios(usuario_id),
    decision TEXT NOT NULL CHECK(decision IN ('APROBADO', 'REQUIERE_AJUSTES')),
    comentarios_tecnicos TEXT NOT NULL,
    fecha_revision TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_revisiones_version ON revisiones_tecnicas(version_id);
"""


class RevisionDAO:
    def __init__(self, conexion_bd):
        self._bd = conexion_bd

    def crear(self, revision_id, version_id, arquitecto_id, decision, comentarios_tecnicos, fecha_revision) -> dict:
        datos = dict(revision_id=revision_id, version_id=version_id, arquitecto_id=arquitecto_id,
                     decision=decision, comentarios_tecnicos=comentarios_tecnicos, fecha_revision=fecha_revision)
        with self._bd.bloqueo:
            self._bd.obtener_conexion().execute(
                "INSERT INTO revisiones_tecnicas VALUES (?, ?, ?, ?, ?, ?)", tuple(datos.values()))
        return datos

    def listar_por_proyecto(self, proyecto_id) -> list[dict]:
        with self._bd.bloqueo:
            rows = self._bd.obtener_conexion().execute("""
                SELECT r.*, u.nombre_completo AS arquitecto_nombre
                FROM revisiones_tecnicas r
                JOIN versiones_layout v ON v.version_id = r.version_id
                JOIN propuestas p ON p.propuesta_id = v.propuesta_id
                JOIN usuarios u ON u.usuario_id = r.arquitecto_id
                WHERE p.proyecto_id = ? ORDER BY r.fecha_revision DESC, r.revision_id DESC
            """, (proyecto_id,)).fetchall()
        return [dict(row) for row in rows]
