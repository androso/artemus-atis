"""Storage, validation, and access rules for free SpacePlanner plans (US-11)."""

from __future__ import annotations

import re
import uuid
from typing import Any

from src.controllers.exportacion_planos import generate_plan_pdf
from src.controllers.planos_seed import seed_initial_plans
from src.controllers.planos_validation import PLAN_TYPES, UNIT_SYSTEMS, PlanValidationError, validate_plan
from src.models.planos_dao import PlanosDAO
from src.models.planos_data import make_default_plan_data, utc_now_iso
from src.controllers.exceptions import (
    ErrorAutenticacion,
    ErrorConflictoPlan,
    ErrorNoEncontrado,
    ErrorPermiso,
    ErrorValidacion,
)
from src.models.conexion import ConexionBD
from src.models.usuario_dao import UsuarioDAO


_EMAIL = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
_SORTS = {"updated", "name", "created"}
_PLAN_FILTERS = {"all", "single", "project"}


class PlanosController:
    """Account-scoped plan service with role-aware sharing and revision checks."""

    def __init__(self, plan_db: PlanosDAO, conexion_bd: ConexionBD, seed: bool = True) -> None:
        self._db = plan_db
        self._users = UsuarioDAO(conexion_bd)
        self._seed = seed

    @staticmethod
    def _normalizar_correo(correo: Any) -> str:
        if not isinstance(correo, str):
            raise ErrorValidacion("Ingrese el correo de una cuenta registrada.", campos={"email": "Ingrese un correo válido."})
        normalizado = correo.strip().casefold()
        if not _EMAIL.fullmatch(normalizado):
            raise ErrorValidacion("Ingrese el correo de una cuenta registrada.", campos={"email": "Ingrese un correo válido."})
        return normalizado

    def _usuario(self, usuario: dict[str, Any]) -> str:
        if not isinstance(usuario, dict):
            raise ErrorAutenticacion("La sesión no identifica a una cuenta válida.")
        user_id = usuario.get("usuario_id")
        if not isinstance(user_id, str) or not user_id.strip():
            raise ErrorAutenticacion("La sesión no identifica a una cuenta válida.")
        return user_id

    def seed_initial_plans(self, user_id: str) -> None:
        """Seed example plans for one account when seeding is enabled."""
        if self._seed:
            seed_initial_plans(self._db, user_id)

    def generar_pdf(self, plan: Any, options: dict[str, Any] | None = None) -> bytes:
        """Validate and render a free plan as a PDF document."""
        validated = self._validar_datos(plan)
        opciones = {} if options is None else options
        if not isinstance(opciones, dict):
            raise ErrorValidacion("Las opciones de exportación no son válidas.")

        campos_permitidos = {
            "paperSize", "blackAndWhite", "includeDimensions", "includeLabels",
            "includeSchedule", "floorId",
        }
        if set(opciones) - campos_permitidos:
            raise ErrorValidacion("Las opciones de exportación contienen campos no permitidos.")
        if "paperSize" in opciones and opciones["paperSize"] not in {"A4", "letter"}:
            raise ErrorValidacion(
                "El tamaño de papel no es válido.",
                campos={"paperSize": "Debe ser 'A4' o 'letter'."},
            )
        for field in ("blackAndWhite", "includeDimensions", "includeLabels", "includeSchedule"):
            if field in opciones and not isinstance(opciones[field], bool):
                raise ErrorValidacion(
                    "Las opciones de exportación no son válidas.",
                    campos={field: "Debe ser booleano."},
                )
        floor_id = opciones.get("floorId")
        if floor_id is not None and (
            not isinstance(floor_id, str)
            or not any(floor["id"] == floor_id for floor in validated["floors"])
        ):
            raise ErrorValidacion(
                "La planta solicitada no existe.",
                campos={"floorId": "Seleccione una planta del plano."},
            )
        return generate_plan_pdf(validated, opciones)

    def _asegurar_semillas(self, user_id: str) -> None:
        self.seed_initial_plans(user_id)

    def _cuenta_por_correo(self, correo: Any) -> dict[str, Any]:
        email = self._normalizar_correo(correo)
        cuenta = self._users.obtener_por_correo(email)
        if cuenta is None:
            raise ErrorValidacion(
                "No se encontró una cuenta registrada con ese correo.",
                campos={"email": "El correo debe pertenecer a una cuenta registrada."},
            )
        return cuenta

    def _permisos_actuales(self, plan_id: str) -> list[dict[str, str]]:
        permissions = []
        for permission in self._db.list_permissions(plan_id):
            cuenta = self._users.obtener_por_id(permission["user_id"])
            if cuenta is not None:
                permissions.append(
                    {
                        "email": self._normalizar_correo(cuenta["correo"]),
                        "permission": permission["permission"],
                    }
                )
        return sorted(permissions, key=lambda item: item["email"])

    @staticmethod
    def _validar_nombre(nombre: Any) -> str:
        if not isinstance(nombre, str) or not nombre.strip():
            raise ErrorValidacion("Ingrese el nombre del plano.", campos={"name": "El nombre es obligatorio."})
        nombre_limpio = nombre.strip()
        if len(nombre_limpio) > 160:
            raise ErrorValidacion("Revise el nombre del plano.", campos={"name": "No puede superar 160 caracteres."})
        return nombre_limpio

    @staticmethod
    def _validar_tipo(plan_type: Any) -> str:
        if not isinstance(plan_type, str) or plan_type not in PLAN_TYPES:
            raise ErrorValidacion(
                "Seleccione un tipo de plano válido.",
                campos={"planType": "Debe ser 'single' o 'project'."},
            )
        return plan_type

    @staticmethod
    def _validar_unidades(units: Any) -> str:
        if not isinstance(units, str) or units not in UNIT_SYSTEMS:
            raise ErrorValidacion(
                "Seleccione un sistema de unidades válido.",
                campos={"units": "El sistema de unidades no es válido."},
            )
        return units

    @staticmethod
    def _revision(payload: dict[str, Any]) -> int:
        revision = payload.get("revision")
        if isinstance(revision, bool) or not isinstance(revision, int) or revision < 1:
            raise ErrorValidacion(
                "Envíe la revisión actual del plano.",
                campos={"revision": "Debe ser un entero positivo."},
            )
        return revision

    @staticmethod
    def _validar_datos(data: Any) -> dict[str, Any]:
        try:
            return validate_plan(data)
        except PlanValidationError as exc:
            raise ErrorValidacion(
                "Revise los datos del plano.",
                campos={exc.field: str(exc)},
            ) from exc

    @staticmethod
    def _nuevo_plan(
        nombre: str,
        plan_type: str,
        units: str,
        data: Any,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        plan_id = str(uuid.uuid4())
        if data is None:
            content = make_default_plan_data(nombre, plan_type, units)
            raw_plan = {
                **content,
                "id": plan_id,
                "name": nombre,
                "planType": plan_type,
                "units": units,
                "pinned": False,
                "createdAt": now,
                "updatedAt": now,
            }
        else:
            imported = PlanosController._validar_datos(data)
            if imported["name"].strip() != nombre:
                raise ErrorValidacion(
                    "El nombre del plano no coincide con los datos importados.",
                    campos={"name": "Debe coincidir con data.name."},
                )
            if imported["planType"] != plan_type:
                raise ErrorValidacion(
                    "El tipo del plano no coincide con los datos importados.",
                    campos={"planType": "Debe coincidir con data.planType."},
                )
            if imported["units"] != units:
                raise ErrorValidacion(
                    "Las unidades no coinciden con los datos importados.",
                    campos={"units": "Debe coincidir con data.units."},
                )
            raw_plan = {
                **imported,
                "id": plan_id,
                "name": nombre,
                "planType": plan_type,
                "units": units,
                "pinned": False,
                "createdAt": now,
                "updatedAt": now,
            }
        return PlanosController._validar_datos(raw_plan)

    @staticmethod
    def _plan_actualizado(
        plan_id: str,
        actual: dict[str, Any],
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        raw_data = payload.get("data")
        if "data" in payload and raw_data is not None:
            data = PlanosController._validar_datos(raw_data)
            if data["id"] != plan_id:
                raise ErrorValidacion(
                    "El plano importado no corresponde al registro que se actualiza.",
                    campos={"data.id": "Debe coincidir con el identificador del plano."},
                )
            if data["planType"] != actual["planType"]:
                raise ErrorValidacion(
                    "No se puede cambiar el tipo de un plano existente.",
                    campos={"data.planType": "Debe conservar el tipo actual."},
                )
            name_source = payload["name"] if "name" in payload else data["name"]
            units_source = payload["units"] if "units" in payload else data["units"]
        else:
            data = actual
            name_source = payload.get("name", actual["name"])
            units_source = payload.get("units", actual["units"])

        name = PlanosController._validar_nombre(name_source)
        units = PlanosController._validar_unidades(units_source)
        now = utc_now_iso()
        merged = {
            **data,
            "id": plan_id,
            "name": name,
            "planType": actual["planType"],
            "units": units,
            # `pinned` is controlled only by the explicit owner-only field below.
            "pinned": bool(actual["pinned"]),
            "createdAt": actual["createdAt"],
            "updatedAt": now,
        }
        return PlanosController._validar_datos(merged)

    def listar(
        self,
        usuario: dict[str, Any],
        search: str = "",
        plan_type: str = "all",
        sort: str = "updated",
    ) -> dict[str, Any]:
        user_id = self._usuario(usuario)
        self._asegurar_semillas(user_id)
        if not isinstance(search, str):
            raise ErrorValidacion("El término de búsqueda no es válido.", campos={"search": "Debe ser texto."})
        if not isinstance(plan_type, str) or plan_type not in _PLAN_FILTERS:
            raise ErrorValidacion("El filtro de tipo no es válido.", campos={"type": "Seleccione un tipo válido."})
        if not isinstance(sort, str) or sort not in _SORTS:
            raise ErrorValidacion("El orden solicitado no es válido.", campos={"sort": "Seleccione un orden válido."})
        return {
            "ok": True,
            "plans": self._db.list_plans_for_user(user_id, search, plan_type, sort),
        }

    def crear(self, usuario: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
        user_id = self._usuario(usuario)
        self._asegurar_semillas(user_id)
        if not isinstance(payload, dict):
            raise ErrorValidacion("El cuerpo debe ser un objeto JSON.")
        nombre = self._validar_nombre(payload.get("name"))
        plan_type = self._validar_tipo(payload.get("planType"))
        units = self._validar_unidades(payload.get("units"))
        plan = self._nuevo_plan(nombre, plan_type, units, payload.get("data"))
        with self._db.transaction():
            creado = self._db.create_plan(
                name=nombre,
                plan_type=plan_type,
                units=units,
                data=plan,
                pinned=False,
                owner_user_id=user_id,
            )
        creado["access"] = "owner"
        return {"ok": True, "plan": creado}

    def obtener(self, usuario: dict[str, Any], plan_id: str) -> dict[str, Any]:
        user_id = self._usuario(usuario)
        self._asegurar_semillas(user_id)
        plan = self._db.get_plan_for_user(plan_id, user_id)
        if plan is None:
            raise ErrorNoEncontrado("Plano no encontrado.")
        return {"ok": True, "plan": plan}

    def guardar(self, usuario: dict[str, Any], plan_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        user_id = self._usuario(usuario)
        self._asegurar_semillas(user_id)
        if not isinstance(payload, dict):
            raise ErrorValidacion("El cuerpo debe ser un objeto JSON.")
        campos_permitidos = {"revision", "name", "units", "pinned", "data"}
        campos_extra = set(payload) - campos_permitidos
        if campos_extra:
            raise ErrorValidacion("El cuerpo contiene campos no permitidos.")
        revision = self._revision(payload)

        with self._db.transaction():
            actual = self._db.get_plan_for_user(plan_id, user_id)
            if actual is None:
                raise ErrorNoEncontrado("Plano no encontrado.")
            acceso = actual["access"]
            if acceso == "read":
                raise ErrorPermiso("El permiso de lectura no permite guardar cambios.")
            if "pinned" in payload and acceso != "owner":
                raise ErrorPermiso("Solo quien creó el plano puede fijarlo o desfijarlo.")
            if actual["revision"] != revision:
                raise ErrorConflictoPlan("El plano cambió desde que se abrió. Recargue la versión actual.")
            pinned = payload.get("pinned", actual["pinned"])
            if not isinstance(pinned, bool):
                raise ErrorValidacion("El estado fijado no es válido.", campos={"pinned": "Debe ser booleano."})
            plan = self._plan_actualizado(plan_id, actual, payload)
            saved = self._db.update_plan(
                plan_id,
                {
                    "name": plan["name"],
                    "planType": plan["planType"],
                    "units": plan["units"],
                    "pinned": pinned,
                    "data": plan,
                },
                expected_revision=revision,
            )
            if saved is None:
                raise ErrorConflictoPlan("El plano cambió desde que se abrió. Recargue la versión actual.")
            saved = self._db.get_plan_for_user(plan_id, user_id)
            if saved is None:
                raise ErrorNoEncontrado("Plano no encontrado.")
            return {"ok": True, "plan": saved}

    def duplicar(self, usuario: dict[str, Any], plan_id: str) -> dict[str, Any]:
        user_id = self._usuario(usuario)
        self._asegurar_semillas(user_id)
        with self._db.transaction():
            actual = self._db.get_plan_for_user(plan_id, user_id)
            if actual is None:
                raise ErrorNoEncontrado("Plano no encontrado.")
            if actual["access"] == "read":
                raise ErrorPermiso("El permiso de lectura no permite duplicar este plano.")
            nombre = f"{actual['name'][:152]} (copia)"
            copied_data = {
                **actual,
                "id": str(uuid.uuid4()),
                "name": nombre,
                "pinned": False,
                "createdAt": utc_now_iso(),
                "updatedAt": utc_now_iso(),
            }
            copied_data.pop("revision", None)
            copied_data.pop("access", None)
            copied_data = self._validar_datos(copied_data)
            creado = self._db.create_plan(
                name=nombre,
                plan_type=actual["planType"],
                units=actual["units"],
                data=copied_data,
                pinned=False,
                owner_user_id=user_id,
            )
            creado["access"] = "owner"
            return {"ok": True, "plan": creado}

    def eliminar(self, usuario: dict[str, Any], plan_id: str) -> dict[str, Any]:
        user_id = self._usuario(usuario)
        self._asegurar_semillas(user_id)
        with self._db.transaction():
            actual = self._db.get_plan_for_user(plan_id, user_id)
            if actual is None:
                raise ErrorNoEncontrado("Plano no encontrado.")
            if actual["access"] != "owner":
                raise ErrorPermiso("Solo quien creó el plano puede eliminarlo.")
            if not self._db.delete_plan(plan_id, owner_user_id=user_id):
                raise ErrorNoEncontrado("Plano no encontrado.")
        return {"ok": True}

    def listar_permisos(self, usuario: dict[str, Any], plan_id: str) -> dict[str, Any]:
        user_id = self._usuario(usuario)
        self._asegurar_semillas(user_id)
        with self._db.transaction():
            acceso = self._db.get_access(plan_id, user_id)
            if acceso is None:
                raise ErrorNoEncontrado("Plano no encontrado.")
            if acceso != "owner":
                raise ErrorPermiso("Solo quien creó el plano puede consultar sus permisos.")
            permissions = self._permisos_actuales(plan_id)
        return {"ok": True, "permissions": permissions}

    def guardar_permiso(self, usuario: dict[str, Any], plan_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        user_id = self._usuario(usuario)
        self._asegurar_semillas(user_id)
        if not isinstance(payload, dict):
            raise ErrorValidacion("El cuerpo debe ser un objeto JSON.")
        permission = payload.get("permission")
        if permission is not None and permission not in ("read", "edit"):
            raise ErrorValidacion(
                "Seleccione un permiso válido.",
                campos={"permission": "Debe ser 'read', 'edit' o null."},
            )

        with self._db.transaction():
            acceso = self._db.get_access(plan_id, user_id)
            if acceso is None:
                raise ErrorNoEncontrado("Plano no encontrado.")
            if acceso != "owner":
                raise ErrorPermiso("Solo quien creó el plano puede administrar los permisos.")
            email = self._normalizar_correo(payload.get("email"))
            cuenta_destino = self._cuenta_por_correo(email)
            if cuenta_destino["usuario_id"] == user_id:
                raise ErrorValidacion(
                    "No se puede cambiar el permiso del creador.",
                    campos={"email": "El correo debe pertenecer a otra cuenta."},
                )
            self._db.set_permission(plan_id, cuenta_destino["usuario_id"], permission)
            permissions = self._permisos_actuales(plan_id)
        return {"ok": True, "permissions": permissions}
