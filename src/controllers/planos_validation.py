"""Account-scoped SQLite persistence for free SpacePlanner plans."""

from __future__ import annotations

import json
import math
from datetime import datetime, timezone
from typing import Any


from src.models.planos_data import DEFAULT_LAYERS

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
