"""Vista de autenticación y registro de usuarios (capa_presentacion, «view», US-01)."""

from __future__ import annotations

from typing import Any

from src.controllers.auth_controller import AuthController


class FrmLogin:
    """Captura correo, contraseña y rol; delega toda la validación a AuthController."""

    def __init__(self, auth_controller: AuthController) -> None:
        self._controller = auth_controller

    def registrar_usuario(self, datos: dict[str, Any]) -> dict[str, Any]:
        return self._controller.registrar(
            nombre_completo=datos.get("nombre_completo", ""),
            correo=datos.get("correo", ""),
            contrasena=datos.get("contrasena", ""),
            rol=datos.get("rol", ""),
        )

    def iniciar_sesion(self, datos: dict[str, Any]) -> dict[str, Any]:
        return self._controller.iniciar_sesion(
            correo=datos.get("correo", ""),
            contrasena=datos.get("contrasena", ""),
        )

    def cerrar_sesion(self, token: str) -> dict[str, Any]:
        return self._controller.cerrar_sesion(token)

    def obtener_sesion_actual(self, token: str) -> dict[str, Any]:
        usuario = self._controller.obtener_usuario_sesion(token)
        return {"ok": True, "usuario": usuario}
