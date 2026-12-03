"""SQLite persistence layer for SpacePlanner 2D plans."""

from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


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
    floor = make_empty_floor("Planta baja", 0.0)
    return {
        "name": name,
        "planType": plan_type if plan_type in ("single", "project") else "single",
        "units": units,
        "gridStepCm": 50.0,
        "activeFloorId": floor["id"],
        "layers": dict(DEFAULT_LAYERS),
        "floors": [floor],
    }


class PlanDatabase:
    """Thread-safe SQLite repository for SpacePlanner plans."""

    def __init__(self, db_path: str | Path = "spaceplanner.db") -> None:
        self.db_path = str(db_path)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            self._conn.execute(
                """
                CREATE TABLE IF NOT EXISTS plans (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    plan_type TEXT NOT NULL DEFAULT 'single',
                    units TEXT NOT NULL DEFAULT 'ft-in',
                    pinned INTEGER NOT NULL DEFAULT 0,
                    data_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def count_plans(self) -> int:
        with self._lock:
            row = self._conn.execute("SELECT COUNT(*) AS cnt FROM plans").fetchone()
            return int(row["cnt"]) if row else 0

    def _row_to_plan(self, row: sqlite3.Row) -> dict[str, Any]:
        payload = json.loads(row["data_json"])
        payload["id"] = row["id"]
        payload["name"] = row["name"]
        payload["planType"] = row["plan_type"]
        payload["units"] = row["units"]
        payload["pinned"] = bool(row["pinned"])
        payload["createdAt"] = row["created_at"]
        payload["updatedAt"] = row["updated_at"]
        if "layers" not in payload or not isinstance(payload["layers"], dict):
            payload["layers"] = dict(DEFAULT_LAYERS)
        else:
            merged = dict(DEFAULT_LAYERS)
            merged.update(payload["layers"])
            payload["layers"] = merged
        return payload

    def list_plans(
        self,
        search: str = "",
        plan_type: str = "all",
        sort: str = "updated",
    ) -> list[dict[str, Any]]:
        order_clause = "pinned DESC, updated_at DESC"
        if sort == "name":
            order_clause = "pinned DESC, LOWER(name) ASC"
        elif sort == "created":
            order_clause = "pinned DESC, created_at DESC"

        clauses: list[str] = []
        params: list[Any] = []
        if search.strip():
            clauses.append("LOWER(name) LIKE ?")
            params.append(f"%{search.strip().lower()}%")
        if plan_type in ("single", "project"):
            clauses.append("plan_type = ?")
            params.append(plan_type)

        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        sql = f"SELECT * FROM plans {where} ORDER BY {order_clause}"
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
            return [self._row_to_plan(r) for r in rows]

    def get_plan(self, plan_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
            if not row:
                return None
            return self._row_to_plan(row)

    def create_plan(
        self,
        name: str,
        plan_type: str = "single",
        units: str = "ft-in",
        data: dict[str, Any] | None = None,
        pinned: bool = False,
        plan_id: str | None = None,
    ) -> dict[str, Any]:
        pid = plan_id or str(uuid.uuid4())
        clean_name = name.strip() or "Sin título"
        clean_type = plan_type if plan_type in ("single", "project") else "single"
        clean_units = units if units in ("ft-in", "m", "cm", "mm", "ft", "in") else "ft-in"
        now = utc_now_iso()

        payload = dict(data) if isinstance(data, dict) else make_default_plan_data(clean_name, clean_type, clean_units)
        payload["name"] = clean_name
        payload["planType"] = clean_type
        payload["units"] = clean_units
        if not payload.get("floors"):
            floor = make_empty_floor("Planta baja", 0.0)
            payload["floors"] = [floor]
            payload["activeFloorId"] = floor["id"]
        if not payload.get("activeFloorId"):
            payload["activeFloorId"] = payload["floors"][0]["id"]
        if "layers" not in payload:
            payload["layers"] = dict(DEFAULT_LAYERS)

        with self._lock:
            self._conn.execute(
                """
                INSERT INTO plans (id, name, plan_type, units, pinned, data_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (pid, clean_name, clean_type, clean_units, 1 if pinned else 0, json.dumps(payload), now, now),
            )
            self._conn.commit()
        return self.get_plan(pid)  # type: ignore[return-value]

    def update_plan(self, plan_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
        with self._lock:
            existing = self.get_plan(plan_id)
            if not existing:
                return None

            name = str(patch.get("name", existing["name"])).strip() or existing["name"]
            plan_type = patch.get("planType", existing["planType"])
            if plan_type not in ("single", "project"):
                plan_type = existing["planType"]
            units = patch.get("units", existing["units"])
            if units not in ("ft-in", "m", "cm", "mm", "ft", "in"):
                units = existing["units"]
            pinned = bool(patch["pinned"]) if "pinned" in patch else bool(existing["pinned"])

            merged = dict(existing)
            for key in ("floors", "activeFloorId", "gridStepCm", "layers"):
                if key in patch:
                    merged[key] = patch[key]
            merged["name"] = name
            merged["planType"] = plan_type
            merged["units"] = units
            merged["pinned"] = pinned
            # Strip metadata fields stored in columns before JSON serialization
            data_to_store = {
                k: v for k, v in merged.items() if k not in ("id", "createdAt", "updatedAt", "pinned")
            }
            now = utc_now_iso()

            self._conn.execute(
                """
                UPDATE plans
                SET name = ?, plan_type = ?, units = ?, pinned = ?, data_json = ?, updated_at = ?
                WHERE id = ?
                """,
                (name, plan_type, units, 1 if pinned else 0, json.dumps(data_to_store), now, plan_id),
            )
            self._conn.commit()
            return self.get_plan(plan_id)

    def duplicate_plan(self, plan_id: str) -> dict[str, Any] | None:
        with self._lock:
            existing = self.get_plan(plan_id)
            if not existing:
                return None
            copy_name = f"{existing['name']} (copia)"
            data_copy = json.loads(json.dumps(existing))
            for k in ("id", "createdAt", "updatedAt", "pinned"):
                data_copy.pop(k, None)
            return self.create_plan(
                name=copy_name,
                plan_type=existing["planType"],
                units=existing["units"],
                data=data_copy,
                pinned=False,
            )

    def delete_plan(self, plan_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM plans WHERE id = ?", (plan_id,))
            self._conn.commit()
            return cur.rowcount > 0
