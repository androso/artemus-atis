"""Controlador de autenticación y control de acceso basado en roles (US-01)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import secrets
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

from src.models.conexion import ConexionBD
from src.models.usuario_dao import UsuarioDAO

from .exceptions import ErrorAutenticacion, ErrorValidacion

# Validación práctica conforme a RFC 5322
EMAIL_REGEX = re.compile(
    r"^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@"
    r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?"
    r"(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$"
)
ROLES_VALIDOS = {"PROPIETARIO", "ARQUITECTO"}
RUTA_POR_ROL = {
    "PROPIETARIO": "/propietario",
    "ARQUITECTO": "/arquitecto",
}
INACTIVIDAD_SEGUNDOS_DEFECTO = 60 * 60  # 60 minutos


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


class AuthController:
    """Gestiona registro, inicio/cierre de sesión, validación JWT y RBAC."""

    def __init__(
        self,
        conexion_bd: ConexionBD,
        jwt_secret: Optional[str] = None,
        inactividad_segundos: int = INACTIVIDAD_SEGUNDOS_DEFECTO,
    ) -> None:
        self._bd = conexion_bd
        self._usuario_dao = UsuarioDAO(conexion_bd)
        self._jwt_secret = (
            jwt_secret
            or os.environ.get("ARTEMUS_JWT_SECRET")
            or secrets.token_hex(32)
        )
        self._inactividad_segundos = inactividad_segundos
        self._ultima_actividad: dict[str, float] = {}
        self._tokens_revocados: set[str] = set()

    @staticmethod
    def validar_correo(correo: str) -> bool:
        if not isinstance(correo, str):
            return False
        correo_limpio = correo.strip()
        return bool(correo_limpio and len(correo_limpio) <= 254 and EMAIL_REGEX.match(correo_limpio))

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
        dk = hashlib.pbkdf2_hmac("sha256", contrasena.encode("utf-8"), salt.encode("utf-8"), 150_000)
        return f"pbkdf2_sha256$150000${salt}${dk.hex()}"

    @staticmethod
    def verificar_contrasena(contrasena: str, stored_hash: str) -> bool:
        try:
            _, iteraciones_str, salt, hash_hex = stored_hash.split("$")
            iteraciones = int(iteraciones_str)
            dk = hashlib.pbkdf2_hmac(
                "sha256",
                contrasena.encode("utf-8"),
                salt.encode("utf-8"),
                iteraciones,
            )
            return hmac.compare_digest(dk.hex(), hash_hex)
        except Exception:
            return False

    def emitir_jwt(self, usuario: dict[str, Any], ahora_ts: Optional[float] = None) -> str:
        ahora = int(ahora_ts if ahora_ts is not None else time.time())
        jti = str(uuid.uuid4())
        header = {"alg": "HS256", "typ": "JWT"}
        payload = {
            "sub": usuario["id"],
            "nombre_completo": usuario["nombre_completo"],
            "correo": usuario["correo"],
            "rol": usuario["rol"],
            "iat": ahora,
            "exp": ahora + self._inactividad_segundos,
            "jti": jti,
        }
        h_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
        p_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
        signing_input = f"{h_b64}.{p_b64}".encode("ascii")
        sig = hmac.new(self._jwt_secret.encode("utf-8"), signing_input, hashlib.sha256).digest()
        token = f"{h_b64}.{p_b64}.{_b64url_encode(sig)}"
        self._ultima_actividad[jti] = float(ahora)
        return token

    def verificar_jwt(self, token: str, ahora_ts: Optional[float] = None) -> dict[str, Any]:
        if not token or not isinstance(token, str):
            raise ErrorAutenticacion("Sesión no iniciada o token ausente.")
        partes = token.strip().split(".")
        if len(partes) != 3:
            raise ErrorAutenticacion("Token de sesión inválido.")
        h_b64, p_b64, s_b64 = partes
        signing_input = f"{h_b64}.{p_b64}".encode("ascii")
        expected_sig = hmac.new(
            self._jwt_secret.encode("utf-8"), signing_input, hashlib.sha256
        ).digest()
        try:
            provided_sig = _b64url_decode(s_b64)
        except Exception as exc:
            raise ErrorAutenticacion("Token de sesión mal formado.") from exc
        if not hmac.compare_digest(expected_sig, provided_sig):
            raise ErrorAutenticacion("Firma de sesión inválida.")

        try:
            payload = json.loads(_b64url_decode(p_b64).decode("utf-8"))
        except Exception as exc:
            raise ErrorAutenticacion("Contenido de sesión inválido.") from exc

        jti = payload.get("jti")
        if not jti or jti in self._tokens_revocados:
            raise ErrorAutenticacion("La sesión ha sido cerrada. Inicie sesión nuevamente.")

        ahora = float(ahora_ts if ahora_ts is not None else time.time())
        ultima = self._ultima_actividad.get(jti, float(payload.get("iat", 0)))
        if ahora - ultima > self._inactividad_segundos:
            self._tokens_revocados.add(jti)
            raise ErrorAutenticacion("La sesión expiró por inactividad (60 minutos).")

        # Renovación deslizante de actividad
        self._ultima_actividad[jti] = ahora
        return payload

    def registrar(
        self,
        nombre_completo: str,
        correo: str,
        contrasena: str,
        rol: str,
    ) -> dict[str, Any]:
        errores_campos: dict[str, str] = {}
        nombre_limpio = (nombre_completo or "").strip()
        correo_limpio = (correo or "").strip().lower()
        rol_limpio = (rol or "").strip().upper()

        if len(nombre_limpio) < 2:
            errores_campos["nombre_completo"] = "Ingrese su nombre completo (mínimo 2 caracteres)."
        if not self.validar_correo(correo_limpio):
            errores_campos["correo"] = "Ingrese un correo electrónico válido (RFC 5322)."
        errores_pass = self.validar_contrasena(contrasena or "")
        if errores_pass:
            errores_campos["contrasena"] = " ".join(errores_pass)
        if rol_limpio not in ROLES_VALIDOS:
            errores_campos["rol"] = "El rol debe ser PROPIETARIO o ARQUITECTO."

        if errores_campos:
            raise ErrorValidacion("Revise los datos de registro.", errores_campos=errores_campos)

        if self._usuario_dao.obtener_por_correo(correo_limpio):
            raise ErrorValidacion(
                "Ya existe una cuenta registrada con ese correo electrónico.",
                errores_campos={"correo": "Este correo ya está registrado."},
            )

        usuario_id = str(uuid.uuid4())
        fecha = datetime.now(timezone.utc).isoformat()
        password_hash = self.hash_contrasena(contrasena)

        with self._bd.transaccion():
            usuario = self._usuario_dao.crear(
                usuario_id=usuario_id,
                nombre_completo=nombre_limpio,
                correo=correo_limpio,
                password_hash=password_hash,
                rol=rol_limpio,
                fecha_registro=fecha,
            )

        token = self.emitir_jwt(usuario)
        return {
            "ok": True,
            "mensaje": "Cuenta registrada correctamente.",
            "token": token,
            "ruta_redireccion": RUTA_POR_ROL[rol_limpio],
            "usuario": self._sanitizar_usuario(usuario),
        }

    def iniciar_sesion(
        self,
        correo: str,
        contrasena: str,
        ahora_ts: Optional[float] = None,
    ) -> dict[str, Any]:
        correo_limpio = (correo or "").strip().lower()
        if not self.validar_correo(correo_limpio) or not contrasena:
            raise ErrorAutenticacion("Credenciales inválidas")

        usuario = self._usuario_dao.obtener_por_correo(correo_limpio)
        if not usuario or not self.verificar_contrasena(contrasena, usuario["password_hash"]):
            raise ErrorAutenticacion("Credenciales inválidas")

        token = self.emitir_jwt(usuario, ahora_ts=ahora_ts)
        return {
            "ok": True,
            "mensaje": "Inicio de sesión exitoso.",
            "token": token,
            "ruta_redireccion": RUTA_POR_ROL[usuario["rol"]],
            "usuario": self._sanitizar_usuario(usuario),
        }

    def cerrar_sesion(self, token: str) -> dict[str, Any]:
        payload = self.verificar_jwt(token)
        jti = payload.get("jti")
        if jti:
            self._tokens_revocados.add(jti)
            self._ultima_actividad.pop(jti, None)
        return {"ok": True, "mensaje": "Sesión cerrada correctamente."}

    def obtener_usuario_sesion(self, token: str, ahora_ts: Optional[float] = None) -> dict[str, Any]:
        payload = self.verificar_jwt(token, ahora_ts=ahora_ts)
        usuario = self._usuario_dao.obtener_por_id(payload["sub"])
        if not usuario:
            raise ErrorAutenticacion("Usuario no encontrado para la sesión activa.")
        return self._sanitizar_usuario(usuario)

    @staticmethod
    def _sanitizar_usuario(usuario: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": usuario["id"],
            "nombre_completo": usuario["nombre_completo"],
            "correo": usuario["correo"],
            "rol": usuario["rol"],
            "fecha_registro": usuario["fecha_registro"],
            "ruta_redireccion": RUTA_POR_ROL[usuario["rol"]],
        }
