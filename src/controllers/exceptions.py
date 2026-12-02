"""Domain errors used by the authentication controller and HTTP view."""


class ErrorValidacion(Exception):
    """Request data or registration values did not pass validation."""


class ErrorAutenticacion(Exception):
    """Credentials or an existing session are invalid."""
