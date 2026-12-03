"""Excepciones de dominio para la capa lógica de Artemus App."""

from __future__ import annotations

from typing import Any, Optional


class ErrorArtemus(Exception):
    """Error base de dominio."""

    status_code: int = 400

    def __init__(
        self,
        mensaje: str,
        errores_campos: Optional[dict[str, str]] = None,
        detalles: Optional[dict[str, Any]] = None,
    ) -> None:
        super().__init__(mensaje)
        self.mensaje = mensaje
        self.errores_campos = errores_campos or {}
        self.detalles = detalles or {}

    def a_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {"ok": False, "error": self.mensaje}
        if self.errores_campos:
            payload["errores_campos"] = self.errores_campos
        if self.detalles:
            payload["detalles"] = self.detalles
        return payload


class ErrorValidacion(ErrorArtemus):
    status_code = 400


class ErrorAutenticacion(ErrorArtemus):
    status_code = 401


class ErrorAutorizacion(ErrorArtemus):
    status_code = 403


class ErrorNoEncontrado(ErrorArtemus):
    status_code = 404


class ErrorNegocio(ErrorArtemus):
    status_code = 422
