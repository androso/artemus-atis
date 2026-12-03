"""Account-scoped SQLite persistence for free SpacePlanner plans."""

from __future__ import annotations

import json
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from src.models.conexion import ConexionBD
from src.models.planos_data import content_fields, make_default_plan_data, utc_now_iso


ESQUEMA_SQL = """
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


class PlanosDAO:
    """Thread-safe, account-scoped SQLite storage independent from Artemus projects."""

    def __init__(self, db_path: str | Path = "spaceplanner.db") -> None:
        self.db_path = str(db_path)
        self._conexion_bd = ConexionBD(
            self.db_path,
            timeout=30,
            esquema_base="",
            modulos_esquema=("planos_dao",),
        )
        self._lock = self._conexion_bd.bloqueo
        self._local = threading.local()
        self._closed = False
        self._conn = self._conexion_bd.obtener_conexion()
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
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
                self._conexion_bd.cerrar()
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
        content = content_fields(data or make_default_plan_data(name, plan_type, units))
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
            encoded = json.dumps(content_fields(content), ensure_ascii=False, separators=(",", ":"), allow_nan=False)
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


# Compatibility name used by the existing application composition.
PlanDatabase = PlanosDAO
