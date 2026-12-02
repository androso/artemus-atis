"""Authentication business rules, password hashing, and signed session tokens."""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
import os
import re
import secrets
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Callable

from src.models.conexion import ConexionBD
from src.models.sesion_dao import SesionDAO
from src.models.usuario_dao import UsuarioDAO, UsuarioDuplicadoError

from .exceptions import ErrorAutenticacion, ErrorValidacion


EMAIL_LOCAL_ATOM = r"[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+"
EMAIL_REGEX = re.compile(
    EMAIL_LOCAL_ATOM + r"(?:\." + EMAIL_LOCAL_ATOM + r")*@"
    r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?"
    r"(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+"
)
ROLES_VALIDOS = {"PROPIETARIO", "ARQUITECTO"}
RUTA_POR_ROL = {"PROPIETARIO": "/propietario", "ARQUITECTO": "/arquitecto"}
INACTIVIDAD_SEGUNDOS_DEFECTO = 60 * 60
ITERACIONES_PBKDF2 = 150_000
VIGENCIA_MAXIMA_SEGUNDOS = 7 * 24 * 60 * 60


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    if not data or not re.fullmatch(r"[A-Za-z0-9_-]+", data):
        raise ValueError("Codificación Base64URL inválida.")
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4))


class AuthController:
    """Owns registration, login, token validation, idle expiry, and revocation."""

    def __init__(
        self,
        conexion_bd: ConexionBD,
        jwt_secret: str | bytes | None = None,
        inactividad_segundos: int = INACTIVIDAD_SEGUNDOS_DEFECTO,
        reloj: Callable[[], float] | None = None,
    ) -> None:
        if inactividad_segundos <= 0:
            raise ValueError("inactividad_segundos debe ser mayor que cero.")
        configured_secret = jwt_secret or os.environ.get("ARTEMUS_JWT_SECRET")
        self._jwt_secret = (
            configured_secret.encode("utf-8")
            if isinstance(configured_secret, str)
            else configured_secret or secrets.token_bytes(32)
        )
        if len(self._jwt_secret) < 32:
            raise ValueError("ARTEMUS_JWT_SECRET debe tener al menos 32 bytes.")
        self._bd = conexion_bd
        self._usuario_dao = UsuarioDAO(conexion_bd)
        self._sesion_dao = SesionDAO(conexion_bd)
        self._inactividad_segundos = inactividad_segundos
        self._reloj = reloj or time.time
        self._dummy_password_hash = self.hash_contrasena(
            "Artemus invalid login timing placeholder"
        )

    @staticmethod
    def validar_correo(correo: str) -> bool:
        if not isinstance(correo, str):
            return False
        limpio = correo.strip()
        local = limpio.partition("@")[0]
        return len(limpio) <= 254 and len(local) <= 64 and bool(EMAIL_REGEX.fullmatch(limpio))

    @staticmethod
    def validar_contrasena(contrasena: str) -> list[str]:
        errores: list[str] = []
        if not isinstance(contrasena, str) or len(contrasena) < 8:
            errores.append("La contraseña debe tener al menos 8 caracteres.")
        if isinstance(contrasena, str):
            if not re.search(r"[A-Z]", contrasena):
                errores.append("La contraseña debe incluir al menos una letra mayúscula.")
            if not re.search(r"[0-9]", contrasena):
                errores.append("La contraseña debe incluir al menos un número.")
            if not re.search(r"[^A-Za-z0-9]", contrasena):
                errores.append("La contraseña debe incluir al menos un símbolo especial.")
        return errores

    @staticmethod
    def hash_contrasena(contrasena: str) -> str:
        salt = secrets.token_hex(16)
        digest = hashlib.pbkdf2_hmac(
            "sha256",
            contrasena.encode("utf-8"),
            salt.encode("ascii"),
            ITERACIONES_PBKDF2,
        )
        return f"pbkdf2_sha256${ITERACIONES_PBKDF2}${salt}${digest.hex()}"

    @staticmethod
    def verificar_contrasena(contrasena: str, stored_hash: str) -> bool:
        if not isinstance(contrasena, str) or not isinstance(stored_hash, str):
            return False
        try:
            algorithm, iterations_text, salt, digest_hex = stored_hash.split("$")
            iterations = int(iterations_text)
            if (
                algorithm != "pbkdf2_sha256"
                or iterations != ITERACIONES_PBKDF2
                or not re.fullmatch(r"[0-9a-f]{32}", salt)
                or not re.fullmatch(r"[0-9a-f]{64}", digest_hex)
            ):
                return False
            expected = bytes.fromhex(digest_hex)
            actual = hashlib.pbkdf2_hmac(
                "sha256", contrasena.encode("utf-8"), salt.encode("ascii"), iterations
            )
            return hmac.compare_digest(actual, expected)
        except (ValueError, TypeError, UnicodeError):
            return False

    def emitir_jwt(
        self,
        usuario: dict[str, Any],
        ahora_ts: float | None = None,
    ) -> str:
        ahora = float(self._reloj() if ahora_ts is None else ahora_ts)
        issued_at = int(ahora)
        expires_at = issued_at + VIGENCIA_MAXIMA_SEGUNDOS
        jti = str(uuid.uuid4())
        payload = {
            "sub": usuario["usuario_id"],
            "nombre_completo": usuario["nombre_completo"],
            "correo": usuario["correo"],
            "rol": usuario["rol"],
            "iat": issued_at,
            "exp": expires_at,
            "jti": jti,
        }
        header_encoded = _b64url_encode(
            json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8")
        )
        payload_encoded = _b64url_encode(
            json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        )
        signing_input = f"{header_encoded}.{payload_encoded}".encode("ascii")
        signature = hmac.new(self._jwt_secret, signing_input, hashlib.sha256).digest()
        token = f"{header_encoded}.{payload_encoded}.{_b64url_encode(signature)}"
        self._sesion_dao.crear(jti, str(usuario["usuario_id"]), ahora, float(expires_at))
        return token

    def _decodificar_jwt(
        self,
        token: str,
        ahora_ts: float | None = None,
        exigir_vigencia: bool = True,
    ) -> dict[str, Any]:
        if not isinstance(token, str) or not token:
            raise ErrorAutenticacion("Sesión no iniciada.")
        partes = token.split(".")
        if len(partes) != 3:
            raise ErrorAutenticacion("Token de sesión inválido.")
        header_encoded, payload_encoded, signature_encoded = partes
        signing_input = f"{header_encoded}.{payload_encoded}".encode("ascii", errors="ignore")
        try:
            provided_signature = _b64url_decode(signature_encoded)
            header = json.loads(_b64url_decode(header_encoded).decode("utf-8"))
            payload = json.loads(_b64url_decode(payload_encoded).decode("utf-8"))
        except (ValueError, UnicodeError, json.JSONDecodeError, binascii.Error) as exc:
            raise ErrorAutenticacion("Token de sesión inválido.") from exc

        expected_signature = hmac.new(self._jwt_secret, signing_input, hashlib.sha256).digest()
        if not hmac.compare_digest(expected_signature, provided_signature):
            raise ErrorAutenticacion("Token de sesión inválido.")
        if not isinstance(header, dict) or header.get("alg") != "HS256" or header.get("typ") != "JWT":
            raise ErrorAutenticacion("Token de sesión inválido.")
        if not isinstance(payload, dict):
            raise ErrorAutenticacion("Token de sesión inválido.")
        if not all(isinstance(payload.get(key), str) and payload[key] for key in ("sub", "jti")):
            raise ErrorAutenticacion("Token de sesión inválido.")
        if any(not isinstance(payload.get(key), int) for key in ("iat", "exp")):
            raise ErrorAutenticacion("Token de sesión inválido.")
        if exigir_vigencia:
            ahora = float(self._reloj() if ahora_ts is None else ahora_ts)
            if ahora >= payload["exp"]:
                raise ErrorAutenticacion("Sesión expirada.")
        return payload

    def validar_token(self, token: str, ahora_ts: float | None = None) -> dict[str, Any]:
        ahora = float(self._reloj() if ahora_ts is None else ahora_ts)
        payload = self._decodificar_jwt(token, ahora_ts=ahora)
        usuario_id = self._sesion_dao.validar_y_actualizar(
            payload["jti"], ahora, self._inactividad_segundos
        )
        if usuario_id is None:
            raise ErrorAutenticacion("Sesión expirada, inválida o cerrada.")
        usuario = self._usuario_dao.obtener_por_id(usuario_id)
        if usuario is None:
            raise ErrorAutenticacion("Sesión inválida.")
        return self._sanitizar_usuario(usuario)

    def registrar(
        self,
        nombre_completo: str,
        correo: str,
        contrasena: str,
        rol: str = "PROPIETARIO",
    ) -> dict[str, Any]:
        nombre = nombre_completo.strip() if isinstance(nombre_completo, str) else ""
        correo_normalizado = correo.strip().lower() if isinstance(correo, str) else ""
        rol_normalizado = rol.strip().upper() if isinstance(rol, str) else ""

        errores: dict[str, str] = {}
        if len(nombre) < 2 or len(nombre) > 120:
            errores["nombre_completo"] = "Ingrese un nombre de entre 2 y 120 caracteres."
        if not self.validar_correo(correo_normalizado):
            errores["correo"] = "Ingrese un correo electrónico válido."
        password_errors = self.validar_contrasena(contrasena)
        if password_errors:
            errores["contrasena"] = " ".join(password_errors)
        if rol_normalizado not in ROLES_VALIDOS:
            errores["rol"] = "El rol debe ser PROPIETARIO o ARQUITECTO."
        if errores:
            raise ErrorValidacion("Revise los datos de registro.", campos=errores)

        if self._usuario_dao.obtener_por_correo(correo_normalizado):
            raise ErrorValidacion(
                "Ese correo ya está registrado.",
                campos={"correo": "Ese correo ya está registrado."},
            )

        usuario_id = str(uuid.uuid4())
        usuario: dict[str, Any]
        password_hash = self.hash_contrasena(contrasena)
        try:
            with self._bd.transaccion():
                usuario = self._usuario_dao.crear(
                    usuario_id=usuario_id,
                    nombre_completo=nombre,
                    correo=correo_normalizado,
                    password_hash=password_hash,
                    rol=rol_normalizado,
                    fecha_registro=datetime.now(timezone.utc).isoformat(),
                )
                token = self.emitir_jwt(usuario)
        except UsuarioDuplicadoError as exc:
            raise ErrorValidacion(
                "Ese correo ya está registrado.",
                campos={"correo": "Ese correo ya está registrado."},
            ) from exc

        return {
            "ok": True,
            "usuario": self._sanitizar_usuario(usuario),
            "redireccion": RUTA_POR_ROL[rol_normalizado],
            "token": token,
        }

    def iniciar_sesion(
        self,
        correo: str,
        contrasena: str,
        ahora_ts: float | None = None,
    ) -> dict[str, Any]:
        correo_normalizado = correo.strip().lower() if isinstance(correo, str) else ""
        usuario = self._usuario_dao.obtener_por_correo(correo_normalizado)
        password_for_check = contrasena if isinstance(contrasena, str) else ""
        valid_password = self.verificar_contrasena(
            password_for_check,
            usuario["password_hash"] if usuario else self._dummy_password_hash,
        )
        if usuario is None or not valid_password:
            raise ErrorAutenticacion("Credenciales inválidas")

        token = self.emitir_jwt(usuario, ahora_ts=ahora_ts)
        return {
            "ok": True,
            "usuario": self._sanitizar_usuario(usuario),
            "redireccion": RUTA_POR_ROL[usuario["rol"]],
            "token": token,
        }

    def cerrar_sesion(self, token: str | None) -> dict[str, Any]:
        if isinstance(token, str) and token:
            try:
                payload = self._decodificar_jwt(token, exigir_vigencia=False)
            except ErrorAutenticacion:
                pass
            else:
                self._sesion_dao.revocar(payload["jti"])
        return {"ok": True}

    def usuario_existe(self, correo: str) -> bool:
        """Return whether a normalized email is present, for idempotent demo seeding."""
        return self._usuario_dao.obtener_por_correo(correo) is not None

    @staticmethod
    def _sanitizar_usuario(usuario: dict[str, Any]) -> dict[str, str]:
        return {
            "usuario_id": str(usuario["usuario_id"]),
            "nombre_completo": str(usuario["nombre_completo"]),
            "correo": str(usuario["correo"]),
            "rol": str(usuario["rol"]),
        }
