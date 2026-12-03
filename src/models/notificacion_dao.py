"""Persistence for owner notifications; reads are scoped to the recipient."""

ESQUEMA_SQL = """
CREATE TABLE IF NOT EXISTS notificaciones (
    notificacion_id TEXT PRIMARY KEY,
    usuario_id TEXT NOT NULL REFERENCES usuarios(usuario_id) ON DELETE CASCADE,
    proyecto_id TEXT NOT NULL REFERENCES proyectos(proyecto_id) ON DELETE CASCADE,
    mensaje TEXT NOT NULL,
    fecha_creacion TEXT NOT NULL,
    leida INTEGER NOT NULL DEFAULT 0 CHECK(leida IN (0, 1))
);
CREATE INDEX IF NOT EXISTS idx_notificaciones_usuario ON notificaciones(usuario_id);
"""


class NotificacionDAO:
    def __init__(self, conexion_bd):
        self._bd = conexion_bd

    def crear(self, notificacion_id, usuario_id, proyecto_id, mensaje, fecha_creacion) -> dict:
        datos = dict(notificacion_id=notificacion_id, usuario_id=usuario_id, proyecto_id=proyecto_id,
                     mensaje=mensaje, fecha_creacion=fecha_creacion)
        with self._bd.bloqueo:
            self._bd.obtener_conexion().execute(
                "INSERT INTO notificaciones (notificacion_id, usuario_id, proyecto_id, mensaje, fecha_creacion) VALUES (?, ?, ?, ?, ?)",
                tuple(datos.values()))
        return {**datos, "leida": False}

    def listar_por_usuario(self, usuario_id) -> list[dict]:
        with self._bd.bloqueo:
            rows = self._bd.obtener_conexion().execute(
                "SELECT * FROM notificaciones WHERE usuario_id = ? ORDER BY fecha_creacion DESC, notificacion_id DESC",
                (usuario_id,)).fetchall()
        return [{**dict(row), "leida": bool(row["leida"])} for row in rows]

    def marcar_leida(self, notificacion_id, usuario_id) -> bool:
        with self._bd.bloqueo:
            cursor = self._bd.obtener_conexion().execute(
                "UPDATE notificaciones SET leida = 1 WHERE notificacion_id = ? AND usuario_id = ?",
                (notificacion_id, usuario_id))
        return cursor.rowcount > 0
