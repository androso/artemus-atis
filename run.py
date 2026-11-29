#!/usr/bin/env python3
"""Launch SpacePlanner 2D (Python + SQLite API + built React SPA)."""

from __future__ import annotations

import argparse
import signal
import sys
from pathlib import Path

from backend.db import PlanDatabase
from backend.seed import seed_initial_plans
from backend.server import create_server


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="SpacePlanner 2D — Editor de planos arquitectónicos")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--db", default="spaceplanner.db")
    parser.add_argument("--no-seed", action="store_true")
    args = parser.parse_args(argv)

    db = PlanDatabase(args.db)
    if not args.no_seed:
        seed_initial_plans(db)

    dist_dir = Path(__file__).resolve().parent / "frontend" / "dist"
    server = create_server(db, host=args.host, port=args.port, static_dir=dist_dir)

    def _shutdown(_sig: int, _frame: object) -> None:
        print("\nDeteniendo SpacePlanner 2D...")
        server.shutdown()

    signal.signal(signal.SIGINT, _shutdown)
    signal.signal(signal.SIGTERM, _shutdown)

    print(f"SpacePlanner 2D ejecutándose en http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    finally:
        server.server_close()
        db.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
