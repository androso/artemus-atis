"""Initial demo plans matching the reference walkthrough video."""

from __future__ import annotations

import uuid
from typing import Any

from backend.db import DEFAULT_LAYERS, PlanDatabase


def _make_rect_walls(
    width_cm: float,
    depth_cm: float,
    thickness_cm: float = 10.0,
    height_cm: float = 270.0,
    wall_type: str = "drywall",
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Create 4 clockwise walls centered around origin and a matching Room record."""
    x0 = -width_cm / 2.0
    y0 = -depth_cm / 2.0
    x1 = width_cm / 2.0
    y1 = depth_cm / 2.0

    w_top = {
        "id": str(uuid.uuid4()),
        "a": {"x": x0, "y": y0},
        "b": {"x": x1, "y": y0},
        "thicknessCm": thickness_cm,
        "heightCm": height_cm,
        "wallType": wall_type,
    }
    w_right = {
        "id": str(uuid.uuid4()),
        "a": {"x": x1, "y": y0},
        "b": {"x": x1, "y": y1},
        "thicknessCm": thickness_cm,
        "heightCm": height_cm,
        "wallType": wall_type,
    }
    w_bottom = {
        "id": str(uuid.uuid4()),
        "a": {"x": x1, "y": y1},
        "b": {"x": x0, "y": y1},
        "thicknessCm": thickness_cm,
        "heightCm": height_cm,
        "wallType": wall_type,
    }
    w_left = {
        "id": str(uuid.uuid4()),
        "a": {"x": x0, "y": y1},
        "b": {"x": x0, "y": y0},
        "thicknessCm": thickness_cm,
        "heightCm": height_cm,
        "wallType": wall_type,
    }
    walls = [w_top, w_right, w_bottom, w_left]
    room = {
        "id": str(uuid.uuid4()),
        "name": "Habitación",
        "wallIds": [w["id"] for w in walls],
        "polygon": [
            {"x": x0, "y": y0},
            {"x": x1, "y": y0},
            {"x": x1, "y": y1},
            {"x": x0, "y": y1},
        ],
        "areaCm2": width_cm * depth_cm,
        "floorFinish": "default",
    }
    return walls, [room]


def seed_initial_plans(db: PlanDatabase) -> None:
    """Populate realistic sample plans if the database is empty."""
    if db.count_plans() > 0:
        return

    # 1. "Demo studio" — matches the finished Living room (14' x 12') from the video
    # 14 ft = 426.72 cm, 12 ft = 365.76 cm
    w_demo, r_demo = _make_rect_walls(426.72, 365.76, thickness_cm=10.0, height_cm=270.0, wall_type="drywall")
    r_demo[0]["name"] = "Living room"
    w_top, w_right, w_bottom, w_left = w_demo

    demo_openings = [
        {
            "id": str(uuid.uuid4()),
            "kind": "door",
            "styleId": "door-flush-interior",
            "wallId": w_bottom["id"],
            "offsetCm": 213.36,  # centered on bottom wall
            "widthCm": 90.0,
            "heightCm": 220.0,
            "sillHeightCm": 0.0,
            "hinge": "right",
            "swing": "inward",
            "openAngle": 90,
        },
        {
            "id": str(uuid.uuid4()),
            "kind": "window",
            "styleId": "win-casement-triple",
            "wallId": w_top["id"],
            "offsetCm": 213.36,
            "widthCm": 200.0,
            "heightCm": 120.0,
            "sillHeightCm": 90.0,
            "hinge": "left",
            "swing": "inward",
            "openAngle": 0,
        },
        {
            "id": str(uuid.uuid4()),
            "kind": "window",
            "styleId": "win-casement-triple",
            "wallId": w_right["id"],
            "offsetCm": 182.88,
            "widthCm": 180.0,
            "heightCm": 120.0,
            "sillHeightCm": 90.0,
            "hinge": "left",
            "swing": "inward",
            "openAngle": 0,
        },
    ]

    demo_furniture = [
        {
            "id": str(uuid.uuid4()),
            "catalogId": "sofa-3",
            "name": "Sofá (3 plazas)",
            "category": "Salón",
            "x": 146.0,
            "y": 0.0,
            "rotation": 90,
            "widthCm": 220.0,
            "depthCm": 95.0,
            "heightCm": 85.0,
            "elevationCm": 0.0,
            "finish": "#ece8e1",
            "locked": False,
        },
        {
            "id": str(uuid.uuid4()),
            "catalogId": "tv-stand",
            "name": "Mueble de TV",
            "category": "Salón",
            "x": -168.0,
            "y": 0.0,
            "rotation": 270,
            "widthCm": 160.0,
            "depthCm": 45.0,
            "heightCm": 55.0,
            "elevationCm": 0.0,
            "finish": "#e5dfd5",
            "locked": False,
        },
        {
            "id": str(uuid.uuid4()),
            "catalogId": "coffee-table",
            "name": "Mesa de centro",
            "category": "Salón",
            "x": 18.0,
            "y": 0.0,
            "rotation": 90,
            "widthCm": 120.0,
            "depthCm": 65.0,
            "heightCm": 42.0,
            "elevationCm": 0.0,
            "finish": "#e8dfd2",
            "locked": False,
        },
        {
            "id": str(uuid.uuid4()),
            "catalogId": "armchair",
            "name": "Sillón",
            "category": "Salón",
            "x": -22.0,
            "y": -118.0,
            "rotation": 0,
            "widthCm": 85.0,
            "depthCm": 85.0,
            "heightCm": 82.0,
            "elevationCm": 0.0,
            "finish": "#ece8e1",
            "locked": False,
        },
    ]

    floor_demo = {
        "id": str(uuid.uuid4()),
        "name": "Planta baja",
        "elevationCm": 0.0,
        "walls": w_demo,
        "rooms": r_demo,
        "openings": demo_openings,
        "furniture": demo_furniture,
        "dimensions": [],
    }
    db.create_plan(
        name="Demo studio",
        plan_type="single",
        units="ft-in",
        pinned=True,
        data={
            "name": "Demo studio",
            "planType": "single",
            "units": "ft-in",
            "gridStepCm": 50.0,
            "activeFloorId": floor_demo["id"],
            "layers": dict(DEFAULT_LAYERS),
            "floors": [floor_demo],
        },
    )

    # 2. "Mi primer plano" — matches the bedroom (12' x 10') from 00:00 of the video & PDF
    # 12 ft = 365.76 cm, 10 ft = 304.8 cm
    w_bed, r_bed = _make_rect_walls(365.76, 304.8, thickness_cm=15.0, height_cm=270.0, wall_type="brick")
    r_bed[0]["name"] = "Dormitorio"
    bt, br, bb, bl = w_bed
    bed_openings = [
        {
            "id": str(uuid.uuid4()),
            "kind": "door",
            "styleId": "door-flush-interior",
            "wallId": bl["id"],
            "offsetCm": 80.0,
            "widthCm": 85.0,
            "heightCm": 210.0,
            "sillHeightCm": 0.0,
            "hinge": "right",
            "swing": "inward",
            "openAngle": 90,
        },
        {
            "id": str(uuid.uuid4()),
            "kind": "window",
            "styleId": "win-casement-double",
            "wallId": bl["id"],
            "offsetCm": 205.0,
            "widthCm": 120.0,
            "heightCm": 120.0,
            "sillHeightCm": 90.0,
            "hinge": "left",
            "swing": "inward",
            "openAngle": 0,
        },
    ]
    bed_furniture = [
        {
            "id": str(uuid.uuid4()),
            "catalogId": "bed-queen",
            "name": "Cama queen",
            "category": "Dormitorio",
            "x": -35.0,
            "y": -40.0,
            "rotation": 0,
            "widthCm": 160.0,
            "depthCm": 210.0,
            "heightCm": 100.0,
            "elevationCm": 0.0,
            "finish": "#f1ede6",
            "locked": False,
        },
        {
            "id": str(uuid.uuid4()),
            "catalogId": "sofa-2",
            "name": "Sofá (2 plazas)",
            "category": "Salón",
            "x": 92.0,
            "y": 98.0,
            "rotation": 180,
            "widthCm": 160.0,
            "depthCm": 85.0,
            "heightCm": 82.0,
            "elevationCm": 0.0,
            "finish": "#ece8e1",
            "locked": False,
        },
    ]
    floor_bed = {
        "id": str(uuid.uuid4()),
        "name": "Planta baja",
        "elevationCm": 0.0,
        "walls": w_bed,
        "rooms": r_bed,
        "openings": bed_openings,
        "furniture": bed_furniture,
        "dimensions": [],
    }
    db.create_plan(
        name="Mi primer plano",
        plan_type="single",
        units="ft-in",
        pinned=False,
        data={
            "name": "Mi primer plano",
            "planType": "single",
            "units": "ft-in",
            "gridStepCm": 50.0,
            "activeFloorId": floor_bed["id"],
            "layers": dict(DEFAULT_LAYERS),
            "floors": [floor_bed],
        },
    )
