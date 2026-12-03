"""Account-scoped SQLite persistence for free SpacePlanner plans."""

from __future__ import annotations

import json
import math
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator


DEFAULT_LAYERS: dict[str, bool] = {
    "walls": True,
    "openings": True,
    "sillHeights": False,
    "furniture": True,
    "roomLabels": True,
    "roomAreas": True,
    "dimensions": True,
    "wallMeasureLines": True,
    "spacingGuides": True,
    "grid": True,
}

PLAN_TYPES = {"single", "project"}
UNIT_SYSTEMS = {"ft-in", "m", "cm", "mm", "ft", "in"}
WALL_TYPES = {"brick", "concrete", "drywall", "insulated", "timber", "stone"}
OPENING_KINDS = {"door", "window", "passthrough"}


class PlanValidationError(ValueError):
    """An imported or edited Plan does not match the SpacePlanner data model."""

    def __init__(self, field: str, message: str) -> None:
        super().__init__(message)
        self.field = field


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")


def make_empty_floor(name: str = "Planta baja", elevation_cm: float = 0.0) -> dict[str, Any]:
    return {
        "id": str(uuid.uuid4()),
        "name": name,
        "elevationCm": elevation_cm,
        "walls": [],
        "rooms": [],
        "openings": [],
        "furniture": [],
        "dimensions": [],
    }


def make_default_plan_data(
    name: str,
    plan_type: str = "single",
    units: str = "ft-in",
) -> dict[str, Any]:
    floor = make_empty_floor()
    return {
        "name": name,
        "planType": plan_type,
        "units": units,
        "gridStepCm": 50.0,
        "activeFloorId": floor["id"],
        "layers": dict(DEFAULT_LAYERS),
        "floors": [floor],
    }


def _fail(field: str, message: str) -> None:
    raise PlanValidationError(field, message)


def _record(value: Any, field: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        _fail(field, "Debe ser un objeto JSON.")
    return value


def _string(value: Any, field: str, *, nonempty: bool = True) -> str:
    if not isinstance(value, str) or (nonempty and not value.strip()):
        _fail(field, "Debe ser texto" + (" no vacío." if nonempty else "."))
    return value


def _number(value: Any, field: str, *, minimum: float | None = None, maximum: float | None = None) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        _fail(field, "Debe ser un número finito.")
    try:
        number = float(value)
    except OverflowError:
        _fail(field, "Debe ser un número finito.")
    if not math.isfinite(number):
        _fail(field, "Debe ser un número finito.")
    if minimum is not None and number < minimum:
        _fail(field, f"Debe ser mayor o igual que {minimum:g}.")
    if maximum is not None and number > maximum:
        _fail(field, f"Debe ser menor o igual que {maximum:g}.")
    return number


def _array(value: Any, field: str, *, nonempty: bool = False) -> list[Any]:
    if not isinstance(value, list) or (nonempty and not value):
        _fail(field, "Debe ser una lista" + (" no vacía." if nonempty else "."))
    return value


def _validate_point(value: Any, field: str) -> dict[str, Any]:
    point = _record(value, field)
    _number(point.get("x"), f"{field}.x")
    _number(point.get("y"), f"{field}.y")
    return point


def validate_plan(value: Any) -> dict[str, Any]:
    """Validate the complete imported Plan and its nested geometry graph."""
    plan = _record(value, "data")
    required = (
        "id", "name", "planType", "units", "pinned", "gridStepCm", "activeFloorId",
        "layers", "floors", "createdAt", "updatedAt",
    )
    for key in required:
        if key not in plan:
            _fail(f"data.{key}", "Este campo es obligatorio.")

    _string(plan["id"], "data.id")
    _string(plan["name"], "data.name")
    if len(plan["name"].strip()) > 160:
        _fail("data.name", "No puede superar 160 caracteres.")
    if not isinstance(plan["planType"], str) or plan["planType"] not in PLAN_TYPES:
        _fail("data.planType", "Debe ser 'single' o 'project'.")
    if not isinstance(plan["units"], str) or plan["units"] not in UNIT_SYSTEMS:
        _fail("data.units", "El sistema de unidades no es válido.")
    if not isinstance(plan["pinned"], bool):
        _fail("data.pinned", "Debe ser booleano.")
    _number(plan["gridStepCm"], "data.gridStepCm", minimum=0.01)
    _string(plan["activeFloorId"], "data.activeFloorId")
    _string(plan["createdAt"], "data.createdAt")
    _string(plan["updatedAt"], "data.updatedAt")

    layers = _record(plan["layers"], "data.layers")
    missing_layers = set(DEFAULT_LAYERS) - layers.keys()
    if missing_layers:
        _fail("data.layers", f"Faltan capas: {', '.join(sorted(missing_layers))}.")
    for layer in DEFAULT_LAYERS:
        if not isinstance(layers[layer], bool):
            _fail(f"data.layers.{layer}", "Debe ser booleano.")

    floors = _array(plan["floors"], "data.floors", nonempty=True)
    floor_ids: set[str] = set()
    all_ids: set[str] = set()

    def unique_id(raw: Any, field: str) -> str:
        identifier = _string(raw, field)
        if identifier in all_ids:
            _fail(field, "El identificador está duplicado en el plano.")
        all_ids.add(identifier)
        return identifier

    for floor_index, raw_floor in enumerate(floors):
        path = f"data.floors[{floor_index}]"
        floor = _record(raw_floor, path)
        floor_id = unique_id(floor.get("id"), f"{path}.id")
        floor_ids.add(floor_id)
        _string(floor.get("name"), f"{path}.name")
        _number(floor.get("elevationCm"), f"{path}.elevationCm")
        walls = _array(floor.get("walls"), f"{path}.walls")
        rooms = _array(floor.get("rooms"), f"{path}.rooms")
        openings = _array(floor.get("openings"), f"{path}.openings")
        furniture = _array(floor.get("furniture"), f"{path}.furniture")
        dimensions = _array(floor.get("dimensions"), f"{path}.dimensions")

        wall_ids: set[str] = set()
        for wall_index, raw_wall in enumerate(walls):
            wall_path = f"{path}.walls[{wall_index}]"
            wall = _record(raw_wall, wall_path)
            wall_id = unique_id(wall.get("id"), f"{wall_path}.id")
            wall_ids.add(wall_id)
            _validate_point(wall.get("a"), f"{wall_path}.a")
            _validate_point(wall.get("b"), f"{wall_path}.b")
            _number(wall.get("thicknessCm"), f"{wall_path}.thicknessCm", minimum=0.01)
            _number(wall.get("heightCm"), f"{wall_path}.heightCm", minimum=0.01)
            if not isinstance(wall.get("wallType"), str) or wall["wallType"] not in WALL_TYPES:
                _fail(f"{wall_path}.wallType", "El tipo de muro no es válido.")

        for room_index, raw_room in enumerate(rooms):
            room_path = f"{path}.rooms[{room_index}]"
            room = _record(raw_room, room_path)
            unique_id(room.get("id"), f"{room_path}.id")
            _string(room.get("name"), f"{room_path}.name")
            room_walls = _array(room.get("wallIds"), f"{room_path}.wallIds")
            seen_room_walls: set[str] = set()
            for wall_id in room_walls:
                wall_id = _string(wall_id, f"{room_path}.wallIds")
                if wall_id not in wall_ids:
                    _fail(f"{room_path}.wallIds", "Cada muro debe pertenecer a la misma planta.")
                if wall_id in seen_room_walls:
                    _fail(f"{room_path}.wallIds", "No repita muros en un recinto.")
                seen_room_walls.add(wall_id)
            polygon = _array(room.get("polygon"), f"{room_path}.polygon", nonempty=True)
            if len(polygon) < 3:
                _fail(f"{room_path}.polygon", "Debe contener al menos tres puntos.")
            for point_index, point in enumerate(polygon):
                _validate_point(point, f"{room_path}.polygon[{point_index}]")
            _number(room.get("areaCm2"), f"{room_path}.areaCm2", minimum=0)
            _string(room.get("floorFinish"), f"{room_path}.floorFinish", nonempty=False)

        for opening_index, raw_opening in enumerate(openings):
            opening_path = f"{path}.openings[{opening_index}]"
            opening = _record(raw_opening, opening_path)
            unique_id(opening.get("id"), f"{opening_path}.id")
            if not isinstance(opening.get("kind"), str) or opening["kind"] not in OPENING_KINDS:
                _fail(f"{opening_path}.kind", "El tipo de abertura no es válido.")
            _string(opening.get("styleId"), f"{opening_path}.styleId")
            wall_id = _string(opening.get("wallId"), f"{opening_path}.wallId")
            if wall_id not in wall_ids:
                _fail(f"{opening_path}.wallId", "El muro de la abertura debe pertenecer a la misma planta.")
            _number(opening.get("offsetCm"), f"{opening_path}.offsetCm", minimum=0)
            _number(opening.get("widthCm"), f"{opening_path}.widthCm", minimum=0.01)
            height = _number(opening.get("heightCm"), f"{opening_path}.heightCm", minimum=0.01)
            sill = _number(opening.get("sillHeightCm"), f"{opening_path}.sillHeightCm", minimum=0)
            if sill > height:
                _fail(f"{opening_path}.sillHeightCm", "No puede superar la altura de la abertura.")
            if not isinstance(opening.get("hinge"), str) or opening["hinge"] not in {"left", "right"}:
                _fail(f"{opening_path}.hinge", "Debe ser 'left' o 'right'.")
            if not isinstance(opening.get("swing"), str) or opening["swing"] not in {"inward", "outward"}:
                _fail(f"{opening_path}.swing", "Debe ser 'inward' o 'outward'.")
            _number(opening.get("openAngle"), f"{opening_path}.openAngle", minimum=0, maximum=90)

        for furniture_index, raw_item in enumerate(furniture):
            item_path = f"{path}.furniture[{furniture_index}]"
            item = _record(raw_item, item_path)
            unique_id(item.get("id"), f"{item_path}.id")
            _string(item.get("catalogId"), f"{item_path}.catalogId")
            _string(item.get("name"), f"{item_path}.name")
            _string(item.get("category"), f"{item_path}.category", nonempty=False)
            _number(item.get("x"), f"{item_path}.x")
            _number(item.get("y"), f"{item_path}.y")
            _number(item.get("rotation"), f"{item_path}.rotation", minimum=0, maximum=359.999999)
            _number(item.get("widthCm"), f"{item_path}.widthCm", minimum=0.01)
            _number(item.get("depthCm"), f"{item_path}.depthCm", minimum=0.01)
            _number(item.get("heightCm"), f"{item_path}.heightCm", minimum=0.01)
            _number(item.get("elevationCm"), f"{item_path}.elevationCm")
            _string(item.get("finish"), f"{item_path}.finish", nonempty=False)
            if "label" in item and not isinstance(item["label"], str):
                _fail(f"{item_path}.label", "Debe ser texto.")
            if "locked" in item and not isinstance(item["locked"], bool):
                _fail(f"{item_path}.locked", "Debe ser booleano.")

        for dimension_index, raw_dimension in enumerate(dimensions):
            dimension_path = f"{path}.dimensions[{dimension_index}]"
            dimension = _record(raw_dimension, dimension_path)
            unique_id(dimension.get("id"), f"{dimension_path}.id")
            _validate_point(dimension.get("a"), f"{dimension_path}.a")
            _validate_point(dimension.get("b"), f"{dimension_path}.b")
            _number(dimension.get("offsetCm"), f"{dimension_path}.offsetCm")

    if plan["activeFloorId"] not in floor_ids:
        _fail("data.activeFloorId", "Debe referirse a una planta del plano.")

    try:
        return json.loads(json.dumps(plan, ensure_ascii=False, allow_nan=False))
    except (TypeError, ValueError) as exc:
        raise PlanValidationError("data", "El plano debe contener solo datos JSON válidos.") from exc


def _content_fields(data: dict[str, Any]) -> dict[str, Any]:
    return {key: data[key] for key in ("gridStepCm", "activeFloorId", "layers", "floors")}


class PlanDatabase:
    """Thread-safe, account-scoped SQLite storage independent from Artemus projects."""

    def __init__(self, db_path: str | Path = "spaceplanner.db") -> None:
        self.db_path = str(db_path)
        if self.db_path != ":memory:":
            Path(self.db_path).expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._local = threading.local()
        self._closed = False
        self._conn = sqlite3.connect(
            self.db_path,
            check_same_thread=False,
            isolation_level=None,
            timeout=30,
        )
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA foreign_keys = ON")
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS account_plans (
                    id TEXT PRIMARY KEY,
                    owner_user_id TEXT NOT NULL,
                    name TEXT NOT NULL,
                    plan_type TEXT NOT NULL CHECK (plan_type IN ('single', 'project')),
                    units TEXT NOT NULL CHECK (units IN ('ft-in', 'm', 'cm', 'mm', 'ft', 'in')),
                    pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
                    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
                    data_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_account_plans_owner_updated
                    ON account_plans(owner_user_id, updated_at DESC);
                CREATE TABLE IF NOT EXISTS account_plan_permissions (
                    plan_id TEXT NOT NULL,
                    user_id TEXT NOT NULL,
                    permission TEXT NOT NULL CHECK (permission IN ('read', 'edit')),
                    PRIMARY KEY (plan_id, user_id),
                    FOREIGN KEY (plan_id) REFERENCES account_plans(id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_plan_permissions_email
                    ON account_plan_permissions(user_id, plan_id);
                CREATE TABLE IF NOT EXISTS plan_seeded_accounts (
                    user_id TEXT PRIMARY KEY,
                    seeded_at TEXT NOT NULL
                );
                """
            )
            required_columns = {
                "id", "owner_user_id", "name", "plan_type", "units", "pinned",
                "revision", "data_json", "created_at", "updated_at",
            }
            columns = {
                row["name"]
                for row in self._conn.execute("PRAGMA table_info(account_plans)").fetchall()
            }
            if not required_columns.issubset(columns):
                raise RuntimeError(
                    "La tabla account_plans tiene un esquema incompatible; los planos legados no se migraron."
                )

    @contextmanager
    def transaction(self) -> Iterator[None]:
        """Serialize one or more related operations, using savepoints when nested."""
        with self._lock:
            if self._closed:
                raise RuntimeError("La base de datos de planos está cerrada.")
            depth = getattr(self._local, "depth", 0)
            savepoint = f"plan_tx_{depth}"
            if depth == 0:
                self._conn.execute("BEGIN IMMEDIATE")
            else:
                self._conn.execute(f"SAVEPOINT {savepoint}")
            self._local.depth = depth + 1
            try:
                yield
            except Exception:
                if depth == 0:
                    self._conn.rollback()
                else:
                    self._conn.execute(f"ROLLBACK TO SAVEPOINT {savepoint}")
                    self._conn.execute(f"RELEASE SAVEPOINT {savepoint}")
                raise
            else:
                if depth == 0:
                    self._conn.commit()
                else:
                    self._conn.execute(f"RELEASE SAVEPOINT {savepoint}")
            finally:
                self._local.depth = depth

    def close(self) -> None:
        with self._lock:
            if not self._closed:
                self._conn.close()
                self._closed = True

    def _ensure_open(self) -> None:
        if self._closed:
            raise RuntimeError("La base de datos de planos está cerrada.")

    @staticmethod
    def _row_to_plan(row: sqlite3.Row, access: str | None = None) -> dict[str, Any]:
        data = json.loads(row["data_json"])
        result = {
            **data,
            "id": row["id"],
            "name": row["name"],
            "planType": row["plan_type"],
            "units": row["units"],
            "pinned": bool(row["pinned"]),
            "createdAt": row["created_at"],
            "updatedAt": row["updated_at"],
            "revision": int(row["revision"]),
        }
        if access is not None:
            result["access"] = access
        return result

    def count_plans(self, owner_user_id: str | None = None) -> int:
        with self._lock:
            self._ensure_open()
            if owner_user_id is None:
                row = self._conn.execute("SELECT COUNT(*) AS cnt FROM account_plans").fetchone()
            else:
                row = self._conn.execute(
                    "SELECT COUNT(*) AS cnt FROM account_plans WHERE owner_user_id = ?",
                    (owner_user_id,),
                ).fetchone()
            return int(row["cnt"]) if row else 0

    def list_plans_for_user(
        self,
        user_id: str,
        search: str = "",
        plan_type: str = "all",
        sort: str = "updated",
    ) -> list[dict[str, Any]]:
        sort_sql = {
            "updated": "p.updated_at DESC",
            "name": "LOWER(p.name) ASC",
            "created": "p.created_at DESC",
        }.get(sort, "p.updated_at DESC")
        clauses = ["(p.owner_user_id = ? OR pm.user_id = ?)"]
        params: list[Any] = [user_id, user_id]
        if search.strip():
            clauses.append("instr(LOWER(p.name), LOWER(?)) > 0")
            params.append(search.strip())
        if plan_type in {"single", "project"}:
            clauses.append("p.plan_type = ?")
            params.append(plan_type)
        query = f"""
            SELECT p.*, CASE WHEN p.owner_user_id = ? THEN 'owner' ELSE pm.permission END AS access
            FROM account_plans AS p
            LEFT JOIN account_plan_permissions AS pm ON pm.plan_id = p.id AND pm.user_id = ?
            WHERE {' AND '.join(clauses)}
            ORDER BY p.pinned DESC, {sort_sql}, LOWER(p.name) ASC, p.id ASC
        """
        # CASE and join each bind the email; the visibility predicate binds it again.
        params = [user_id, user_id, *params]
        with self._lock:
            self._ensure_open()
            rows = self._conn.execute(query, params).fetchall()
            return [self._row_to_plan(row, row["access"]) for row in rows]

    def get_plan(self, plan_id: str) -> dict[str, Any] | None:
        with self._lock:
            self._ensure_open()
            row = self._conn.execute("SELECT * FROM account_plans WHERE id = ?", (plan_id,)).fetchone()
            return self._row_to_plan(row) if row else None

    def get_access(self, plan_id: str, user_id: str) -> str | None:
        with self._lock:
            self._ensure_open()
            row = self._conn.execute(
                """
                SELECT p.owner_user_id, pm.permission
                FROM account_plans AS p
                LEFT JOIN account_plan_permissions AS pm ON pm.plan_id = p.id AND pm.user_id = ?
                WHERE p.id = ?
                """,
                (user_id, plan_id),
            ).fetchone()
            if row is None:
                return None
            if row["owner_user_id"] == user_id:
                return "owner"
            return row["permission"]

    def get_plan_for_user(self, plan_id: str, user_id: str) -> dict[str, Any] | None:
        with self._lock:
            self._ensure_open()
            row = self._conn.execute(
                """
                SELECT p.*, CASE WHEN p.owner_user_id = ? THEN 'owner' ELSE pm.permission END AS access
                FROM account_plans AS p
                LEFT JOIN account_plan_permissions AS pm ON pm.plan_id = p.id AND pm.user_id = ?
                WHERE p.id = ? AND (p.owner_user_id = ? OR pm.user_id = ?)
                """,
                (user_id, user_id, plan_id, user_id, user_id),
            ).fetchone()
            return self._row_to_plan(row, row["access"]) if row else None

    def create_plan(
        self,
        name: str,
        plan_type: str = "single",
        units: str = "ft-in",
        data: dict[str, Any] | None = None,
        pinned: bool = False,
        plan_id: str | None = None,
        owner_user_id: str = "local-user",
    ) -> dict[str, Any]:
        plan_id = plan_id or str(uuid.uuid4())
        now = utc_now_iso()
        content = _content_fields(data or make_default_plan_data(name, plan_type, units))
        encoded = json.dumps(content, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        with self.transaction():
            self._conn.execute(
                """
                INSERT INTO account_plans
                    (id, owner_user_id, name, plan_type, units, pinned, revision, data_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
                """,
                (plan_id, owner_user_id, name, plan_type, units, int(pinned), encoded, now, now),
            )
            row = self._conn.execute("SELECT * FROM account_plans WHERE id = ?", (plan_id,)).fetchone()
            return self._row_to_plan(row, "owner")

    def update_plan(
        self,
        plan_id: str,
        patch: dict[str, Any],
        expected_revision: int | None = None,
    ) -> dict[str, Any] | None:
        if expected_revision is None:
            return None
        with self.transaction():
            current = self._conn.execute("SELECT * FROM account_plans WHERE id = ?", (plan_id,)).fetchone()
            if current is None or int(current["revision"]) != expected_revision:
                return None
            name = patch.get("name", current["name"])
            plan_type = patch.get("planType", current["plan_type"])
            units = patch.get("units", current["units"])
            pinned = patch.get("pinned", bool(current["pinned"]))
            content = patch.get("data")
            if content is None:
                content = json.loads(current["data_json"])
            encoded = json.dumps(_content_fields(content), ensure_ascii=False, separators=(",", ":"), allow_nan=False)
            now = utc_now_iso()
            cursor = self._conn.execute(
                """
                UPDATE account_plans
                SET name = ?, plan_type = ?, units = ?, pinned = ?, data_json = ?,
                    updated_at = ?, revision = revision + 1
                WHERE id = ? AND revision = ?
                """,
                (name, plan_type, units, int(pinned), encoded, now, plan_id, expected_revision),
            )
            if cursor.rowcount != 1:
                return None
            row = self._conn.execute("SELECT * FROM account_plans WHERE id = ?", (plan_id,)).fetchone()
            return self._row_to_plan(row)

    def duplicate_plan(self, plan_id: str, owner_user_id: str = "local-user") -> dict[str, Any] | None:
        with self.transaction():
            existing = self.get_plan(plan_id)
            if existing is None:
                return None
            return self.create_plan(
                name=f"{existing['name']} (copia)",
                plan_type=existing["planType"],
                units=existing["units"],
                data=existing,
                pinned=False,
                owner_user_id=owner_user_id,
            )

    def delete_plan(self, plan_id: str, owner_user_id: str | None = None) -> bool:
        with self.transaction():
            if owner_user_id is None:
                cursor = self._conn.execute("DELETE FROM account_plans WHERE id = ?", (plan_id,))
            else:
                cursor = self._conn.execute(
                    "DELETE FROM account_plans WHERE id = ? AND owner_user_id = ?",
                    (plan_id, owner_user_id),
                )
            return cursor.rowcount > 0

    def list_permissions(self, plan_id: str) -> list[dict[str, str]]:
        with self._lock:
            self._ensure_open()
            rows = self._conn.execute(
                "SELECT user_id, permission FROM account_plan_permissions WHERE plan_id = ? ORDER BY user_id",
                (plan_id,),
            ).fetchall()
            return [{"user_id": row["user_id"], "permission": row["permission"]} for row in rows]

    def set_permission(self, plan_id: str, user_id: str, permission: str | None) -> None:
        with self.transaction():
            if permission is None:
                self._conn.execute(
                    "DELETE FROM account_plan_permissions WHERE plan_id = ? AND user_id = ?",
                    (plan_id, user_id),
                )
            else:
                self._conn.execute(
                    """
                    INSERT INTO account_plan_permissions (plan_id, user_id, permission)
                    VALUES (?, ?, ?)
                    ON CONFLICT(plan_id, user_id) DO UPDATE SET permission = excluded.permission
                    """,
                    (plan_id, user_id, permission),
                )

    def mark_account_seeded(self, user_id: str) -> bool:
        with self.transaction():
            cursor = self._conn.execute(
                "INSERT OR IGNORE INTO plan_seeded_accounts (user_id, seeded_at) VALUES (?, ?)",
                (user_id, utc_now_iso()),
            )
            return cursor.rowcount == 1
