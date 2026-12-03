"""Command line entry point for the Artemus and SpacePlanner web app."""

from __future__ import annotations

import argparse

from src.bootstrap import poblar_datos_demo
from src.views.web_server import create_server


def _argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="SpacePlanner + Artemus — Editor de planos arquitectónicos 2D"
    )
    parser.add_argument("--host", default="127.0.0.1", help="Dirección de escucha.")
    parser.add_argument("--port", type=int, default=8000, help="Puerto HTTP.")
    parser.add_argument("--db", default="artemus.db", help="Ruta de la base de datos Artemus.")
    parser.add_argument(
        "--plans-db", default="spaceplanner.db", help="Ruta de la base de datos de planos libres."
    )
    parser.add_argument("--exports-dir", default="exports", help="Directorio de archivos exportados.")
    parser.add_argument("--seed-demo", action="store_true", help="Crear las cuentas y proyecto demo.")
    parser.add_argument("--no-seed", action="store_true", help="No crear planos libres de ejemplo.")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = _argument_parser().parse_args(argv)
    server = create_server(
        host=args.host,
        port=args.port,
        db_path=args.db,
        plans_db_path=args.plans_db,
        seed_plans=not args.no_seed,
        exports_dir=args.exports_dir,
    )

    try:
        if args.seed_demo:
            poblar_datos_demo(server.context)
        print(f"SpacePlanner + Artemus ejecutándose en http://{args.host}:{server.server_address[1]}")
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
