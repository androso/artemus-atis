"""Pruebas estáticas de cumplimiento de la Arquitectura en Capas (Práctica 06)."""

from __future__ import annotations

import ast
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"

SQL_PATTERN = re.compile(
    r"\b(SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+TABLE)\b",
    re.IGNORECASE | re.DOTALL,
)


def _iter_py_files(directory: Path) -> list[Path]:
    return sorted(p for p in directory.rglob("*.py") if p.is_file())


def _get_imports(path: Path) -> list[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    imports: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                imports.append(alias.name)
        elif isinstance(node, ast.ImportFrom) and node.module:
            imports.append(node.module)
    return imports


def _get_string_literals(path: Path) -> list[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    lits: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            lits.append(node.value)
    return lits


class TestArquitecturaEnCapas(unittest.TestCase):
    """Verifica las reglas estrictas de desacoplamiento definidas en Práctica 06."""

    def test_componentes_obligatorios_practica_06_existen(self) -> None:
        from src.controllers import (
            AuthController,
            EspacioController,
            PropuestaController,
            TerrenoController,
        )
        from src.models import (
            ConexionBD,
            EspacioDAO,
            PreferenciasDAO,
            PropuestaDAO,
            ProyectoDAO,
            TerrenoDAO,
            UsuarioDAO,
            VersionLayoutDAO,
        )
        from src.views import FrmEspacios, FrmGeneradorLayout, FrmLogin, FrmTerreno

        for cls in (
            FrmLogin,
            FrmTerreno,
            FrmEspacios,
            FrmGeneradorLayout,
            AuthController,
            TerrenoController,
            EspacioController,
            PropuestaController,
            ConexionBD,
            UsuarioDAO,
            ProyectoDAO,
            TerrenoDAO,
            EspacioDAO,
            PreferenciasDAO,
            PropuestaDAO,
            VersionLayoutDAO,
        ):
            self.assertTrue(callable(cls))

    def test_capa_presentacion_no_importa_modelos_ni_sqlite_ni_contiene_sql(self) -> None:
        for py_file in _iter_py_files(SRC / "views"):
            imports = _get_imports(py_file)
            for mod in imports:
                self.assertFalse(
                    mod.startswith("src.models") or mod == "sqlite3",
                    f"{py_file.name} viola la separación de capas importando '{mod}'.",
                )
            for lit in _get_string_literals(py_file):
                self.assertIsNone(
                    SQL_PATTERN.search(lit),
                    f"{py_file.name} contiene SQL embebido en la capa de presentación.",
                )

    def test_capa_logica_no_importa_vistas_ni_sqlite_ni_contiene_sql(self) -> None:
        for py_file in _iter_py_files(SRC / "controllers"):
            imports = _get_imports(py_file)
            for mod in imports:
                self.assertFalse(
                    mod.startswith("src.views") or mod == "sqlite3",
                    f"{py_file.name} viola la separación de capas importando '{mod}'.",
                )
            for lit in _get_string_literals(py_file):
                self.assertIsNone(
                    SQL_PATTERN.search(lit),
                    f"{py_file.name} contiene SQL directo; el SQL solo debe vivir en src/models/.",
                )

    def test_capa_datos_no_tiene_dependencias_hacia_arriba(self) -> None:
        for py_file in _iter_py_files(SRC / "models"):
            imports = _get_imports(py_file)
            for mod in imports:
                self.assertFalse(
                    mod.startswith("src.controllers") or mod.startswith("src.views"),
                    f"{py_file.name} tiene una dependencia prohibida hacia arriba: '{mod}'.",
                )


if __name__ == "__main__":
    unittest.main()
