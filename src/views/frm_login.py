"""Authentication request orchestration for the presentation layer."""

from __future__ import annotations

from typing import Any

from src.controllers.auth_controller import AuthController


class FrmLogin:
    """Maps request payloads to auth-controller operations."""

    def __init__(self, auth_controller: AuthController) -> None:
        self._auth_controller = auth_controller

    def registrar_usuario(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self._auth_controller.registrar(
            nombre_completo=payload.get("nombre_completo"),
            correo=payload.get("correo"),
            contrasena=payload.get("contrasena"),
            rol=payload.get("rol", "PROPIETARIO"),
        )

    def iniciar_sesion(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self._auth_controller.iniciar_sesion(
            correo=payload.get("correo"),
            contrasena=payload.get("contrasena"),
        )

    def cerrar_sesion(self, token: str | None) -> dict[str, Any]:
        return self._auth_controller.cerrar_sesion(token)

    def obtener_sesion_actual(self, token: str | None) -> dict[str, Any]:
        usuario = self._auth_controller.validar_token(token or "")
        destino = "/propietario" if usuario["rol"] == "PROPIETARIO" else "/arquitecto"
        return {"ok": True, "usuario": usuario, "redireccion": destino}
