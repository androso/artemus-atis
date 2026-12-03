"""Private sample plans for new SpacePlanner accounts."""

from __future__ import annotations

from typing import Any
from uuid import uuid4

from src.controllers.planos_validation import validate_plan
from src.models.planos_dao import PlanosDAO
from src.models.planos_data import make_default_plan_data, make_empty_floor, utc_now_iso


def _id() -> str:
    return str(uuid4())


def _planta(
    nombre: str,
    elevacion: int,
    fondo: int,
    recintos: list[tuple[str, int, str]],
) -> dict[str, Any]:
    planta = make_empty_floor(nombre, elevacion)

    def muro(ax: int, ay: int, bx: int, by: int) -> str:
        muro_id = _id()
        planta["walls"].append({
            "id": muro_id,
            "a": {"x": ax, "y": ay},
            "b": {"x": bx, "y": by},
            "thicknessCm": 12,
            "heightCm": 270,
            "wallType": "brick",
        })
        return muro_id

    def abertura(muro_id: str, tipo: str, posicion: float, ancho: int) -> None:
        planta["openings"].append({
            "id": _id(),
            "kind": tipo,
            "styleId": "door-single" if tipo == "door" else "window-fixed",
            "wallId": muro_id,
            "offsetCm": posicion,
            "widthCm": ancho,
            "heightCm": 210 if tipo == "door" else 100,
            "sillHeightCm": 0 if tipo == "door" else 90,
            "hinge": "left",
            "swing": "inward",
            "openAngle": 0,
        })

    x = 0
    lado_izquierdo = muro(x, 0, x, fondo)
    for indice, (recinto, ancho, mueble) in enumerate(recintos):
        derecha = x + ancho
        frente = muro(x, 0, derecha, 0)
        lado_derecho = muro(derecha, 0, derecha, fondo)
        posterior = muro(x, fondo, derecha, fondo)
        planta["rooms"].append({
            "id": _id(),
            "name": recinto,
            "wallIds": [frente, lado_derecho, posterior, lado_izquierdo],
            "polygon": [
                {"x": x, "y": 0}, {"x": derecha, "y": 0},
                {"x": derecha, "y": fondo}, {"x": x, "y": fondo},
            ],
            "areaCm2": ancho * fondo,
            "floorFinish": "Cerámica",
        })
        abertura(frente if indice == 0 else lado_izquierdo, "door", ancho / 2 if indice == 0 else fondo / 2, 90)
        abertura(posterior, "window", ancho / 2, 120)
        planta["furniture"].append({
            "id": _id(),
            "catalogId": "mueble-demo",
            "name": mueble,
            "category": "Mobiliario",
            "x": x + ancho / 2,
            "y": fondo - 85,
            "rotation": 0,
            "widthCm": 140,
            "depthCm": 70,
            "heightCm": 80,
            "elevationCm": 0,
            "finish": "Madera",
        })
        lado_izquierdo = lado_derecho
        x = derecha

    return planta


def _crear_ejemplo(
    db: PlanosDAO, user_id: str, nombre: str, plantas: list[dict[str, Any]]
) -> None:
    tipo = "single" if len(plantas) == 1 else "project"
    data = make_default_plan_data(nombre, tipo, "m")
    ahora = utc_now_iso()
    data.update(
        id=_id(), pinned=False, createdAt=ahora, updatedAt=ahora,
        activeFloorId=plantas[0]["id"], floors=plantas,
    )
    db.create_plan(nombre, tipo, "m", data=validate_plan(data), owner_user_id=user_id)


def seed_initial_plans(db: PlanosDAO, user_id: str) -> None:
    """Create two examples once for this account in the same transaction as its marker."""
    with db.transaction():
        if not db.mark_account_seeded(user_id) or db.count_plans(user_id):
            return
        _crear_ejemplo(db, user_id, "Apartamento de ejemplo", [
            _planta("Planta baja", 0, 390, [
                ("Sala y cocina", 420, "Sofá"), ("Dormitorio", 320, "Cama"), ("Baño", 180, "Lavamanos"),
            ]),
        ])
        _crear_ejemplo(db, user_id, "Vivienda de dos plantas", [
            _planta("Planta baja", 0, 420, [
                ("Sala y comedor", 450, "Comedor"), ("Cocina", 310, "Mesa de cocina"),
            ]),
            _planta("Planta 2", 280, 420, [
                ("Dormitorio principal", 420, "Cama"), ("Estudio", 340, "Escritorio"),
            ]),
        ])
