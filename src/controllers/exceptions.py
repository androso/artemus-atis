"""Domain errors raised by the controllers and mapped to HTTP codes by the view."""

from collections.abc import Mapping
from typing import Any


class ErrorValidacion(Exception):
    """Request data or registration values did not pass validation (HTTP 400).

    ``campos`` maps a field to its message; ``detalles`` carries any other
    structured data for the client, such as the list of pending requirements.
    """

    def __init__(
        self,
        mensaje: str,
        campos: Mapping[str, str] | None = None,
        detalles: Mapping[str, Any] | None = None,
    ) -> None:
        super().__init__(mensaje)
        self.campos = dict(campos) if campos is not None else None
        self.errores_campos = self.campos
        self.detalles = dict(detalles) if detalles is not None else None


class ErrorNegocio(Exception):
    """The data is valid but a business rule forbids the action (HTTP 422).

    For example, generating a proposal whose rooms exceed the buildable area.
    """

    def __init__(self, mensaje: str, detalles: Mapping[str, Any] | None = None) -> None:
        super().__init__(mensaje)
        self.detalles = dict(detalles) if detalles is not None else None


class ErrorConflictoPlan(Exception):
    """A newer saved revision exists for the plan."""


class ErrorAutenticacion(Exception):
    """Credentials or an existing session are invalid."""


class ErrorPermiso(Exception):
    """The signed-in user may not perform this action on the resource."""


class ErrorNoEncontrado(Exception):
    """The resource does not exist or is not visible to the signed-in user."""


class ErrorAutorizacion(ErrorPermiso):
    """The current role cannot issue technical verdicts (HTTP 403)."""
