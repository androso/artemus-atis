#!/usr/bin/env python3
"""Punto de entrada ejecutable para Artemus App — Sistema de Distribución de Vivienda 2D."""

from __future__ import annotations

import argparse
import signal
import sys

from src.bootstrap import crear_aplicacion, poblar_datos_demo
from src.views.web_server import crear_servidor_http


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Artemus App — Aplicación web interactiva de diseño residencial 2D"
    )
    parser.add_argument("--host", default="127.0.0.1", help="Dirección IP de escucha (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8000, help="Puerto HTTP (default: 8000)")
    parser.add_argument("--db", default="artemus.db", help="Ruta de base de datos SQLite (default: artemus.db)")
    parser.add_argument("--exports-dir", default="exports", help="Carpeta para archivos PDF/DXF")
    parser.add_argument(
        "--no-seed",
        action="store_true",
        help="No crear cuentas demo ni proyecto inicial automáticamente",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    ctx = crear_aplicacion(db_path=args.db, directorio_exportacion=args.exports_dir)

    demo_info = None
    if not args.no_seed:
        demo_info = poblar_datos_demo(ctx)

    server = crear_servidor_http(ctx.views, host=args.host, port=args.port)

    def _shutdown(_signum: int, _frame: object) -> None:
        print("\nDeteniendo Artemus App...")
        server.shutdown()

    signal.signal(signal.SIGINT, _shutdown)
    signal.signal(signal.SIGTERM, _shutdown)

    print(f"Artemus App ejecutándose en http://{args.host}:{args.port}")
    if demo_info:
        print(f"  Demo Propietario : {demo_info['propietario']}")
        print(f"  Demo Arquitecto  : {demo_info['arquitecto']}")
    print("Presione Ctrl+C para detener el servidor.")

    try:
        server.serve_forever()
    finally:
        server.server_close()
        ctx.cerrar()
    return 0


if __name__ == "__main__":
    sys.exit(main())
