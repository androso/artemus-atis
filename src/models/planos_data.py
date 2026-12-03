"""Default plan values and persisted JSON field helpers."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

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

def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")

def make_empty_floor(name: str = "Planta baja", elevation_cm: float = 0.0) -> dict[str, Any]:
    return {
        "id": str(uuid.uuid4()), "name": name, "elevationCm": elevation_cm,
        "walls": [], "rooms": [], "openings": [], "furniture": [], "dimensions": [],
    }

def make_default_plan_data(name: str, plan_type: str = "single", units: str = "ft-in") -> dict[str, Any]:
    floor = make_empty_floor()
    return {
        "name": name, "planType": plan_type, "units": units, "gridStepCm": 50.0,
        "activeFloorId": floor["id"], "layers": dict(DEFAULT_LAYERS), "floors": [floor],
    }

def content_fields(data: dict[str, Any]) -> dict[str, Any]:
    return {key: data[key] for key in ("gridStepCm", "activeFloorId", "layers", "floors")}
