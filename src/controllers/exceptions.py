"""Domain errors raised by the controllers and mapped to HTTP codes by the view."""

from collections.abc import Mapping


class ErrorValidacion(Exception):
    """Request data or registration values did not pass validation."""

    def __init__(
        self,
        mensaje: str,
        campos: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(mensaje)
        self.campos = dict(campos) if campos is not None else None


class ErrorAutenticacion(Exception):
    """Credentials or an existing session are invalid."""


class ErrorPermiso(Exception):
    """The signed-in user may not perform this action on the resource."""


class ErrorNoEncontrado(Exception):
    """The resource does not exist or is not visible to the signed-in user."""
