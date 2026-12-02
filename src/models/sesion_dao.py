"""SQL operations for persisted authentication sessions."""

from __future__ import annotations

from .conexion import ConexionBD


class SesionDAO:
    """Stores revocation and last-activity state for signed session tokens."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def crear(self, jti: str, usuario_id: str, ahora: float, expira: float) -> None:
        with self._bd.bloqueo:
            conn = self._bd.obtener_conexion()
            conn.execute(
                "DELETE FROM auth_sessions WHERE expires_at <= ? OR revoked = 1",
                (ahora,),
            )
            conn.execute(
                """
                INSERT INTO auth_sessions (jti, usuario_id, last_activity, expires_at, revoked)
                VALUES (?, ?, ?, ?, 0)
                """,
                (jti, usuario_id, ahora, expira),
            )

    def validar_y_actualizar(
        self,
        jti: str,
        ahora: float,
        inactividad_segundos: int,
    ) -> str | None:
        """Atomically reject expired sessions or record valid user activity."""
        with self._bd.transaccion() as conn:
            row = conn.execute(
                """
                SELECT usuario_id, last_activity, expires_at, revoked
                FROM auth_sessions WHERE jti = ?
                """,
                (jti,),
            ).fetchone()
            if row is None or row["revoked"] or ahora >= row["expires_at"]:
                return None
            if ahora - row["last_activity"] >= inactividad_segundos:
                conn.execute("UPDATE auth_sessions SET revoked = 1 WHERE jti = ?", (jti,))
                return None
            conn.execute(
                "UPDATE auth_sessions SET last_activity = ? WHERE jti = ? AND revoked = 0",
                (ahora, jti),
            )
            return str(row["usuario_id"])

    def revocar(self, jti: str) -> None:
        with self._bd.bloqueo:
            self._bd.obtener_conexion().execute(
                "UPDATE auth_sessions SET revoked = 1 WHERE jti = ?",
                (jti,),
            )
