"""Guard the three-layer dependency direction and SQL ownership."""
import ast
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[1] / "src"


class TestArchitecture(unittest.TestCase):
    def test_controllers_do_not_depend_on_views(self):
        for path in (ROOT / "controllers").glob("*.py"):
            tree = ast.parse(path.read_text(encoding="utf-8-sig"))
            for node in ast.walk(tree):
                if isinstance(node, ast.ImportFrom):
                    self.assertFalse("views" in (node.module or "").split("."), str(path))
                elif isinstance(node, ast.Import):
                    self.assertFalse(any("views" in n.name.split(".") for n in node.names), str(path))

    def test_models_do_not_depend_on_controllers_or_views(self):
        for path in (ROOT / "models").glob("*.py"):
            tree = ast.parse(path.read_text(encoding="utf-8-sig"))
            for node in ast.walk(tree):
                if isinstance(node, ast.ImportFrom):
                    self.assertFalse({"controllers", "views"} & set((node.module or "").split(".")), str(path))

    def test_sql_and_database_operations_stay_in_models(self):
        for layer in ("controllers", "views"):
            for path in (ROOT / layer).glob("*.py"):
                tree = ast.parse(path.read_text(encoding="utf-8-sig"))
                for node in ast.walk(tree):
                    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                        self.assertNotIn(node.func.attr, {"execute", "executemany", "executescript", "commit", "rollback", "obtener_conexion"}, str(path))
                    if isinstance(node, ast.Constant) and isinstance(node.value, str):
                        self.assertIsNone(re.search(r"\b(?:SELECT\s+.+?\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+TABLE)\b", node.value, re.I | re.S), str(path))

    def test_us09_table_sql_owned_by_respective_dao(self):
        owners = {"revisiones_tecnicas": "revision_dao.py", "notificaciones": "notificacion_dao.py"}
        for path in ROOT.rglob("*.py"):
            tree = ast.parse(path.read_text(encoding="utf-8-sig"))
            for node in ast.walk(tree):
                if isinstance(node, ast.Constant) and isinstance(node.value, str):
                    for table, owner in owners.items():
                        if re.search(r"\b(?:FROM|INTO|UPDATE|TABLE(?: IF NOT EXISTS)?)\s+" + table + r"\b", node.value, re.I):
                            self.assertEqual(path.name, owner)
