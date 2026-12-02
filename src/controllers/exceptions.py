"""Domain errors used by the authentication controller and HTTP view."""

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
