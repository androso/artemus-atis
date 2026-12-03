"""Guard the three-layer boundaries and the supported application entry points."""

import ast
from pathlib import Path
import re
import unittest


REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
SOURCE_ROOT = REPOSITORY_ROOT / "src"
MODELS_ROOT = SOURCE_ROOT / "models"

SQL_LITERAL = re.compile(
    r"\b(?:SELECT\s+.+?\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|"
    r"DELETE\s+FROM|CREATE\s+TABLE)\b",
    re.IGNORECASE | re.DOTALL,
)
DATABASE_METHODS = {
    "execute",
    "executemany",
    "executescript",
    "commit",
    "rollback",
    "obtener_conexion",
}


def production_python_files() -> list[Path]:
    """Return application modules without tests, virtualenvs or build output."""
    files = list(REPOSITORY_ROOT.glob("*.py"))
    for directory in (SOURCE_ROOT, REPOSITORY_ROOT / "backend"):
        if directory.exists():
            files.extend(directory.rglob("*.py"))
    return sorted(
        path
        for path in set(files)
        if not {".venv", "venv", "node_modules", "dist"}.intersection(path.parts)
    )


def module_tree(path: Path) -> ast.Module:
    return ast.parse(path.read_text(encoding="utf-8-sig"), filename=str(path))


def imported_modules(tree: ast.Module):
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom):
            yield node.module or ""
        elif isinstance(node, ast.Import):
            yield from (alias.name for alias in node.names)


def defined_classes(tree: ast.Module) -> set[str]:
    return {node.name for node in ast.walk(tree) if isinstance(node, ast.ClassDef)}


class TestArchitecture(unittest.TestCase):
    def test_required_practice_modules_and_classes_exist(self):
        required_classes = {
            "src/models/conexion.py": {"ConexionBD"},
            "src/models/usuario_dao.py": {"UsuarioDAO"},
            "src/models/proyecto_dao.py": {"ProyectoDAO"},
            "src/models/terreno_dao.py": {"TerrenoDAO"},
            "src/models/espacio_dao.py": {"EspacioDAO"},
            "src/models/preferencias_dao.py": {"PreferenciasDAO"},
            "src/models/propuesta_dao.py": {"PropuestaDAO"},
            "src/models/version_layout_dao.py": {"VersionLayoutDAO"},
            "src/models/planos_dao.py": {"PlanosDAO"},
            "src/controllers/auth_controller.py": {"AuthController"},
            "src/controllers/proyecto_controller.py": {"ProyectoController"},
            "src/controllers/terreno_controller.py": {"TerrenoController"},
            "src/controllers/espacio_controller.py": {"EspacioController"},
            "src/controllers/propuesta_controller.py": {"PropuestaController"},
            "src/controllers/planos_controller.py": {"PlanosController"},
            "src/views/frm_login.py": {"FrmLogin"},
            "src/views/frm_terreno.py": {"FrmTerreno"},
            "src/views/frm_espacios.py": {"FrmEspacios"},
            "src/views/frm_generador_layout.py": {"FrmGeneradorLayout"},
            "src/views/web_server.py": {"_ArtemusHTTPServer"},
        }

        for relative_path, classes in required_classes.items():
            with self.subTest(path=relative_path):
                path = REPOSITORY_ROOT / relative_path
                self.assertTrue(path.is_file(), f"Missing required module: {relative_path}")
                actual = defined_classes(module_tree(path))
                self.assertTrue(classes <= actual, f"{relative_path}: expected {classes}, found {actual}")

    def test_controllers_do_not_depend_on_views_or_sqlite(self):
        for path in (SOURCE_ROOT / "controllers").glob("*.py"):
            with self.subTest(path=path):
                modules = set(imported_modules(module_tree(path)))
                self.assertFalse(
                    any(module == "sqlite3" or module.startswith("sqlite3.") for module in modules),
                    f"Controller imports sqlite3: {path}",
                )
                self.assertFalse(
                    any(module == "src.views" or module.startswith("src.views.") for module in modules),
                    f"Controller imports a view: {path}",
                )

    def test_models_do_not_depend_on_controllers_or_views(self):
        for path in MODELS_ROOT.glob("*.py"):
            with self.subTest(path=path):
                modules = set(imported_modules(module_tree(path)))
                self.assertFalse(
                    any(
                        module == "src.controllers"
                        or module.startswith("src.controllers.")
                        or module == "src.views"
                        or module.startswith("src.views.")
                        for module in modules
                    ),
                    f"Model imports an upper layer: {path}",
                )

    def test_views_delegate_to_controllers_without_database_logic(self):
        for path in (SOURCE_ROOT / "views").glob("*.py"):
            tree = module_tree(path)
            modules = set(imported_modules(tree))
            with self.subTest(path=path):
                self.assertFalse(
                    any(module == "sqlite3" or module.startswith("sqlite3.") for module in modules),
                    f"View imports sqlite3: {path}",
                )
                self.assertFalse(
                    any(
                        module == "src.models" or module.startswith("src.models.")
                        for module in modules
                    ),
                    f"View imports a model: {path}",
                )

                for node in ast.walk(tree):
                    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                        self.assertNotIn(
                            node.func.attr,
                            DATABASE_METHODS,
                            f"Database operation in view {path}:{node.lineno}",
                        )
                    if isinstance(node, ast.Constant) and isinstance(node.value, str):
                        self.assertIsNone(
                            SQL_LITERAL.search(node.value),
                            f"SQL literal in view {path}",
                        )

    def test_sqlite_and_sql_are_owned_by_src_models(self):
        for path in production_python_files():
            tree = module_tree(path)
            is_model = path.is_relative_to(MODELS_ROOT)
            with self.subTest(path=path):
                for module in imported_modules(tree):
                    if module == "sqlite3" or module.startswith("sqlite3."):
                        self.assertTrue(is_model, f"sqlite3 import outside src/models: {path}")

                if is_model:
                    continue
                for node in ast.walk(tree):
                    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                        self.assertNotIn(
                            node.func.attr,
                            DATABASE_METHODS,
                            f"Database operation outside src/models: {path}:{node.lineno}",
                        )
                    if isinstance(node, ast.Constant) and isinstance(node.value, str):
                        self.assertIsNone(
                            SQL_LITERAL.search(node.value),
                            f"SQL literal outside src/models: {path}",
                        )

    def test_free_plan_storage_is_under_src_models(self):
        for legacy_path in (REPOSITORY_ROOT / "backend").glob("*.py"):
            tree = module_tree(legacy_path)
            with self.subTest(path=legacy_path):
                self.assertFalse(
                    any(
                        module == "sqlite3" or module.startswith("sqlite3.")
                        for module in imported_modules(tree)
                    ),
                    f"Legacy compatibility module must not import sqlite3: {legacy_path}",
                )
                for node in ast.walk(tree):
                    if isinstance(node, ast.Constant) and isinstance(node.value, str):
                        self.assertIsNone(
                            SQL_LITERAL.search(node.value),
                            f"Legacy compatibility module contains SQL: {legacy_path}",
                        )

        self.assertTrue((MODELS_ROOT / "planos_dao.py").is_file())
        self.assertTrue((SOURCE_ROOT / "controllers" / "planos_validation.py").is_file())
        self.assertTrue((SOURCE_ROOT / "controllers" / "exportacion_planos.py").is_file())

    def test_free_plan_dao_uses_the_shared_connection(self):
        tree = module_tree(MODELS_ROOT / "planos_dao.py")
        self.assertIn("src.models.conexion", set(imported_modules(tree)))
        connection_calls = {
            node.func.id
            for node in ast.walk(tree)
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
        }
        self.assertIn("ConexionBD", connection_calls)

    def test_us09_table_sql_remains_in_its_dao(self):
        owners = {"revisiones_tecnicas": "revision_dao.py", "notificaciones": "notificacion_dao.py"}
        for path in production_python_files():
            tree = module_tree(path)
            for node in ast.walk(tree):
                if not isinstance(node, ast.Constant) or not isinstance(node.value, str):
                    continue
                for table, owner in owners.items():
                    if re.search(r"\b(?:FROM|INTO|UPDATE|TABLE(?: IF NOT EXISTS)?)\s+" + table + r"\b", node.value, re.I):
                        self.assertEqual(path.name, owner, f"SQL for {table} belongs in {owner}")

    def test_entrypoints_preserve_the_documented_command(self):
        app_path = REPOSITORY_ROOT / "app.py"
        launcher_path = REPOSITORY_ROOT / "run.py"
        self.assertTrue(app_path.is_file())
        self.assertTrue(launcher_path.is_file())

        app_tree = module_tree(app_path)
        app_source = app_path.read_text(encoding="utf-8-sig")
        app_functions = {node.name for node in app_tree.body if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))}
        self.assertIn("main", app_functions)
        for option in ("--host", "--port", "--db", "--plans-db", "--exports-dir", "--no-seed"):
            with self.subTest(option=option):
                self.assertIn(option, app_source)

        launcher = module_tree(launcher_path)
        launch_imports = set(imported_modules(launcher))
        self.assertIn("app", launch_imports)
        launcher_source = launcher_path.read_text(encoding="utf-8-sig")
        self.assertIn("main", launcher_source)

    def test_http_server_exposes_health_and_application_pages(self):
        server_path = SOURCE_ROOT / "views" / "web_server.py"
        server_source = server_path.read_text(encoding="utf-8-sig")
        self.assertIn("/api/health", server_source)
        self.assertIn('"frontend" / "dist"', server_source)
        self.assertIn("/assets/", server_source)
        self.assertTrue((SOURCE_ROOT / "bootstrap.py").is_file())


if __name__ == "__main__":
    unittest.main()
