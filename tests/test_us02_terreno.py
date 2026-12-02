"""Coverage for US-02: projects and the plot of land linked to each one."""

from __future__ import annotations

import ast
import http.client
import json
import re
import tempfile
import threading
import time
import unittest
from http.cookies import SimpleCookie
from pathlib import Path
from typing import Any

from src.bootstrap import ArtemusAppContext, crear_aplicacion
from src.controllers.exceptions import ErrorNoEncontrado, ErrorPermiso, ErrorValidacion
from src.controllers.terreno_controller import TerrenoController
from src.views.web_server import create_server


ROOT = Path(__file__).resolve().parent.parent
AUTH_COOKIE = "artemus_session"
PASSWORD = "Artemus2026!"
TERRENO_REGULAR = {"frente": 10, "fondo": 20, "area_total": 200, "orientacion": "NORTE", "retiro": 1}


class TestUS02TerrenoController(unittest.TestCase):
    """Business rules exercised directly on the controllers."""

    def setUp(self) -> None:
        self.ctx: ArtemusAppContext = crear_aplicacion(db_path=":memory:")
        self.addCleanup(self.ctx.cerrar)
        self.duena = self._usuario("Ana Dueña", "ana@example.com", "PROPIETARIO")
        self.otro = self._usuario("Beto Vecino", "beto@example.com", "PROPIETARIO")
        self.arquitecto = self._usuario("Arq. Carla", "carla@example.com", "ARQUITECTO")
        self.proyecto = self.ctx.proyecto_controller.crear_proyecto(self.duena, "Casa Ana")["proyecto"]
        self.proyecto_id = self.proyecto["proyecto_id"]

    def _usuario(self, nombre: str, correo: str, rol: str) -> dict[str, Any]:
        return self.ctx.auth_controller.registrar(nombre, correo, PASSWORD, rol)["usuario"]

    def _registrar(self, usuario: dict[str, Any] | None = None, **cambios: Any) -> dict[str, Any]:
        datos = {**TERRENO_REGULAR, **cambios}
        return self.ctx.terreno_controller.registrar_terreno(self.proyecto_id, usuario or self.duena, **datos)

    def _campos_con_error(self, **cambios: Any) -> set[str]:
        with self.assertRaises(ErrorValidacion) as contexto:
            self._registrar(**cambios)
        self.assertEqual(str(contexto.exception), "Revise los datos del terreno.")
        campos = contexto.exception.campos or {}
        self.assertTrue(all(isinstance(mensaje, str) and mensaje for mensaje in campos.values()))
        return set(campos)

    def _terreno_guardado(self) -> dict[str, Any] | None:
        return self.ctx.terreno_controller.obtener_terreno(self.proyecto_id, self.duena)["terreno"]

    # AC1: validación dimensional

    def test_rechaza_dimensiones_no_positivas_por_campo_y_no_guarda(self) -> None:
        self.assertEqual(
            self._campos_con_error(frente=0, fondo=-5, area_total=-1),
            {"frente", "fondo", "area_total"},
        )
        self.assertIsNone(self._terreno_guardado())

    def test_rechaza_medidas_fuera_del_rango_realista_y_no_guarda(self) -> None:
        # Extreme values used to divide by 0 (1e-200² underflows) or return inf (1e200²).
        for campo, valor in (
            ("frente", 0.999), ("frente", 1000.01), ("frente", 1e-200), ("frente", 1e200),
            ("fondo", 0.5), ("fondo", 1001),
            ("area_total", 0.99), ("area_total", 1_000_001), ("area_total", 1e300),
        ):
            with self.subTest(campo=campo, valor=valor):
                self.assertEqual(self._campos_con_error(**{campo: valor}), {campo})
        self.assertIsNone(self._terreno_guardado())

    def test_mensaje_de_rango_indica_los_limites(self) -> None:
        with self.assertRaises(ErrorValidacion) as contexto:
            self._registrar(frente=2000, area_total=0)
        campos = contexto.exception.campos or {}
        self.assertEqual(campos["frente"], "El frente debe estar entre 1 y 1 000 m.")
        self.assertEqual(campos["area_total"], "El área total debe estar entre 1 y 1 000 000 m².")

    def test_acepta_los_limites_del_rango(self) -> None:
        self.assertEqual(self._registrar(frente=1, fondo=1, area_total=1, retiro=0)["terreno"]["frente"], 1.0)
        grande = self._registrar(frente=1000, fondo=1000, area_total=1_000_000)
        self.assertIsNone(grande["advertencia"])
        self.assertEqual(grande["terreno"]["area_construible_planta"], 996_004.0)  # 998 × 998

    def test_rechaza_valores_que_no_son_numeros(self) -> None:
        for valor in ("abc", "", None, True, float("nan"), float("inf"), [10]):
            with self.subTest(valor=valor):
                self.assertEqual(self._campos_con_error(frente=valor), {"frente"})

    def test_acepta_numeros_enviados_como_texto(self) -> None:
        terreno = self._registrar(frente="10.5", fondo="20", area_total="210")["terreno"]
        self.assertEqual((terreno["frente"], terreno["fondo"], terreno["area_total"]), (10.5, 20.0, 210.0))

    def test_retiro_negativo_o_que_anula_el_area_construible_es_rechazado(self) -> None:
        self.assertEqual(self._campos_con_error(retiro=-1), {"retiro"})
        self.assertEqual(self._campos_con_error(retiro=5), {"retiro"})  # 2 × 5 = frente de 10 m

    def test_retiro_omitido_usa_un_metro(self) -> None:
        datos = {campo: valor for campo, valor in TERRENO_REGULAR.items() if campo != "retiro"}
        terreno = self.ctx.terreno_controller.registrar_terreno(self.proyecto_id, self.duena, **datos)["terreno"]
        self.assertEqual(terreno["retiro"], 1.0)

    # AC2: consistencia geométrica

    def test_terreno_regular_se_guarda_sin_advertencia_y_calcula_area_construible(self) -> None:
        resultado = self._registrar()
        self.assertTrue(resultado["ok"])
        self.assertIsNone(resultado["advertencia"])
        self.assertEqual(resultado["terreno"]["area_construible_planta"], 144.0)  # (10 − 2) × (20 − 2)

    def test_diferencia_dentro_del_margen_no_genera_advertencia(self) -> None:
        self.assertIsNone(self._registrar(area_total=225)["advertencia"])  # 12.5 %

    def test_area_inconsistente_se_guarda_como_irregular_con_advertencia(self) -> None:
        resultado = self._registrar(area_total=250)  # 25 % sobre 10 × 20
        self.assertIn("25%", resultado["advertencia"])
        self.assertIn("irregular", resultado["advertencia"])
        self.assertEqual(self._terreno_guardado()["area_total"], 250.0)
        # A larger area does not grow the setback rectangle: still (10 − 2) × (20 − 2).
        self.assertEqual(resultado["terreno"]["area_construible_planta"], 144.0)

    def test_area_construible_de_un_terreno_irregular_no_supera_su_area_total(self) -> None:
        # Review case: 10 × 20 m with only 100 m² used to give 144 m² buildable.
        resultado = self._registrar(area_total=100)
        self.assertIn("irregular", resultado["advertencia"])
        self.assertEqual(resultado["terreno"]["area_construible_planta"], 72.0)  # 144 × 100 / 200
        self.assertEqual(self._terreno_guardado()["area_construible_planta"], 72.0)

    def test_area_construible_nunca_supera_el_area_total(self) -> None:
        for frente, fondo, area_total, retiro in (
            (10, 20, 100, 1), (10, 20, 1, 0), (1, 1000, 1000, 0), (37.5, 12.2, 300, 0.4), (1000, 1000, 1, 0),
        ):
            with self.subTest(frente=frente, fondo=fondo, area_total=area_total, retiro=retiro):
                area = TerrenoController.calcular_area_construible(frente, fondo, area_total, retiro)
                self.assertLessEqual(area, area_total)

    def test_margen_de_consistencia_es_configurable(self) -> None:
        tolerante = TerrenoController(
            self.ctx.conexion_bd, self.ctx.proyecto_controller, margen_consistencia=0.30
        )
        resultado = tolerante.registrar_terreno(self.proyecto_id, self.duena, **{**TERRENO_REGULAR, "area_total": 250})
        self.assertIsNone(resultado["advertencia"])
        # The form reads the margin from the server instead of hardcoding it.
        self.assertEqual(tolerante.obtener_terreno(self.proyecto_id, self.duena)["margen_consistencia"], 0.30)
        self.assertEqual(
            self.ctx.terreno_controller.obtener_terreno(self.proyecto_id, self.duena)["margen_consistencia"], 0.15
        )
        with self.assertRaises(ValueError):
            TerrenoController(self.ctx.conexion_bd, self.ctx.proyecto_controller, margen_consistencia=1.5)

    # AC3: orientación cardinal obligatoria

    def test_orientacion_es_obligatoria_y_solo_admite_los_cuatro_puntos(self) -> None:
        for valor in (None, "", "NORESTE", 1):
            with self.subTest(orientacion=valor):
                self.assertEqual(self._campos_con_error(orientacion=valor), {"orientacion"})

    def test_orientacion_se_normaliza_a_mayusculas(self) -> None:
        self.assertEqual(self._registrar(orientacion=" oeste ")["terreno"]["orientacion"], "OESTE")

    # AC4: persistencia y asociación

    def test_el_terreno_queda_enlazado_al_proyecto_y_se_actualiza_en_lugar_de_duplicarse(self) -> None:
        primero = self._registrar()["terreno"]
        segundo = self._registrar(frente=12, area_total=240, orientacion="SUR")["terreno"]
        self.assertEqual(segundo["terreno_id"], primero["terreno_id"])
        self.assertEqual(segundo["proyecto_id"], self.proyecto_id)
        self.assertEqual((segundo["frente"], segundo["orientacion"]), (12.0, "SUR"))
        self.assertEqual(self._terreno_guardado(), segundo)
        total = self.ctx.conexion_bd.obtener_conexion().execute("SELECT COUNT(*) FROM terrenos").fetchone()[0]
        self.assertEqual(total, 1)

    def test_eliminar_el_proyecto_elimina_su_terreno(self) -> None:
        self._registrar()
        self.assertEqual(
            self.ctx.proyecto_controller.eliminar_proyecto(self.proyecto_id, self.duena),
            {"ok": True, "eliminado": True},
        )
        with self.assertRaises(ErrorNoEncontrado):
            self.ctx.terreno_controller.obtener_terreno(self.proyecto_id, self.duena)
        total = self.ctx.conexion_bd.obtener_conexion().execute("SELECT COUNT(*) FROM terrenos").fetchone()[0]
        self.assertEqual(total, 0)

    # Proyectos y permisos

    def test_nombre_de_proyecto_es_obligatorio(self) -> None:
        for nombre in ("", "   ", None, "x" * 121):
            with self.subTest(nombre=nombre):
                with self.assertRaises(ErrorValidacion) as contexto:
                    self.ctx.proyecto_controller.crear_proyecto(self.duena, nombre)
                self.assertEqual(set(contexto.exception.campos or {}), {"nombre"})

    def test_solo_un_propietario_crea_proyectos(self) -> None:
        with self.assertRaises(ErrorPermiso):
            self.ctx.proyecto_controller.crear_proyecto(self.arquitecto, "Proyecto ajeno")

    def test_un_propietario_no_ve_ni_modifica_proyectos_ajenos(self) -> None:
        self._registrar()
        proyectos_del_otro = self.ctx.proyecto_controller.listar_proyectos(self.otro)["proyectos"]
        self.assertEqual(proyectos_del_otro, [])
        with self.assertRaises(ErrorNoEncontrado):
            self.ctx.proyecto_controller.obtener_proyecto(self.proyecto_id, self.otro)
        with self.assertRaises(ErrorNoEncontrado):
            self.ctx.terreno_controller.obtener_terreno(self.proyecto_id, self.otro)
        with self.assertRaises(ErrorNoEncontrado):
            self._registrar(self.otro, frente=99, area_total=1980)
        with self.assertRaises(ErrorNoEncontrado):
            self.ctx.proyecto_controller.eliminar_proyecto(self.proyecto_id, self.otro)
        self.assertEqual(self._terreno_guardado()["frente"], 10.0)

    def test_el_arquitecto_lee_todos_los_proyectos_pero_no_los_modifica(self) -> None:
        self._registrar()
        proyectos = self.ctx.proyecto_controller.listar_proyectos(self.arquitecto)["proyectos"]
        self.assertEqual([p["proyecto_id"] for p in proyectos], [self.proyecto_id])
        self.assertEqual(proyectos[0]["propietario_nombre"], "Ana Dueña")
        self.assertEqual(
            self.ctx.terreno_controller.obtener_terreno(self.proyecto_id, self.arquitecto)["terreno"]["frente"],
            10.0,
        )
        with self.assertRaises(ErrorPermiso):
            self._registrar(self.arquitecto)
        with self.assertRaises(ErrorPermiso):
            self.ctx.proyecto_controller.eliminar_proyecto(self.proyecto_id, self.arquitecto)

    def test_proyecto_inexistente(self) -> None:
        with self.assertRaises(ErrorNoEncontrado):
            self.ctx.proyecto_controller.obtener_proyecto("no-existe", self.arquitecto)


class TestUS02TerrenoHTTP(unittest.TestCase):
    """The /api/proyectos routes, end to end through the HTTP server."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory(prefix="artemus-us02-")
        self.addCleanup(temp_dir.cleanup)
        self.server = create_server(
            host="127.0.0.1",
            port=0,
            db_path=str(Path(temp_dir.name) / "us02.sqlite3"),
            jwt_secret="us02-terreno-test-secret-with-at-least-32-bytes",
        )
        self.port = self.server.server_address[1]
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()

        def detener() -> None:
            self.server.shutdown()
            thread.join(timeout=5)
            self.server.server_close()

        self.addCleanup(detener)
        self._esperar_servidor()
        self.duena = self._registrar_usuario("Ana Dueña", "ana@example.com", "PROPIETARIO")
        self.otro = self._registrar_usuario("Beto Vecino", "beto@example.com", "PROPIETARIO")
        self.arquitecto = self._registrar_usuario("Arq. Carla", "carla@example.com", "ARQUITECTO")

    def _esperar_servidor(self) -> None:
        limite = time.monotonic() + 5
        while time.monotonic() < limite:
            try:
                self._request("GET", "/api/auth/me")
                return
            except OSError:
                time.sleep(0.01)
        self.fail("The local HTTP server did not start within five seconds.")

    def _request(
        self,
        method: str,
        path: str,
        payload: dict[str, Any] | None = None,
        cookie: str | None = None,
    ) -> tuple[int, dict[str, Any], str | None]:
        headers: dict[str, str] = {}
        body = None
        if payload is not None:
            body = json.dumps(payload).encode("utf-8")
            headers["Content-Type"] = "application/json"
        if cookie:
            headers["Cookie"] = f"{AUTH_COOKIE}={cookie}"
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            connection.request(method, path, body=body, headers=headers)
            response = connection.getresponse()
            raw = response.read()
            set_cookie = response.getheader("Set-Cookie")
        finally:
            connection.close()
        nueva_cookie = None
        if set_cookie:
            parsed = SimpleCookie()
            parsed.load(set_cookie)
            if AUTH_COOKIE in parsed:
                nueva_cookie = parsed[AUTH_COOKIE].value
        return response.status, json.loads(raw.decode("utf-8")) if raw else {}, nueva_cookie

    def _registrar_usuario(self, nombre: str, correo: str, rol: str) -> str:
        status, _, cookie = self._request(
            "POST",
            "/api/auth/register",
            {"nombre_completo": nombre, "correo": correo, "contrasena": PASSWORD, "rol": rol},
        )
        self.assertEqual(status, 201)
        assert cookie is not None
        return cookie

    def _crear_proyecto(self, nombre: str = "Casa Ana") -> str:
        status, body, _ = self._request("POST", "/api/proyectos", {"nombre": nombre}, self.duena)
        self.assertEqual(status, 201)
        return body["proyecto"]["proyecto_id"]

    def test_flujo_completo_del_propietario(self) -> None:
        status, body, _ = self._request("GET", "/api/proyectos")
        self.assertEqual((status, body["ok"]), (401, False))

        proyecto_id = self._crear_proyecto()
        status, body, _ = self._request("GET", "/api/proyectos", cookie=self.duena)
        self.assertEqual(status, 200)
        self.assertEqual([p["proyecto_id"] for p in body["proyectos"]], [proyecto_id])

        ruta_terreno = f"/api/proyectos/{proyecto_id}/terreno"
        status, body, _ = self._request("GET", ruta_terreno, cookie=self.duena)
        self.assertEqual((status, body), (200, {"ok": True, "terreno": None, "margen_consistencia": 0.15}))

        status, body, _ = self._request(
            "PUT", ruta_terreno, {"frente": 0, "fondo": 20, "area_total": 200}, self.duena
        )
        self.assertEqual(status, 400)
        self.assertEqual(body["error"], "Revise los datos del terreno.")
        self.assertEqual(set(body["campos"]), {"frente", "orientacion"})

        # Out-of-range measures are a 400 with nothing saved, never a 500 or an Infinity in the JSON.
        status, body, _ = self._request(
            "PUT", ruta_terreno, {**TERRENO_REGULAR, "frente": 1e-200, "fondo": 1e200}, self.duena
        )
        self.assertEqual((status, set(body["campos"])), (400, {"frente", "fondo"}))
        status, body, _ = self._request("GET", ruta_terreno, cookie=self.duena)
        self.assertIsNone(body["terreno"])

        status, body, _ = self._request("PUT", ruta_terreno, {**TERRENO_REGULAR, "area_total": 260}, self.duena)
        self.assertEqual(status, 200)
        self.assertEqual(body["terreno"]["area_construible_planta"], 144.0)
        self.assertIn("irregular", body["advertencia"])

        status, body, _ = self._request("GET", ruta_terreno, cookie=self.duena)
        self.assertEqual((status, body["terreno"]["area_total"]), (200, 260.0))

        status, body, _ = self._request("DELETE", f"/api/proyectos/{proyecto_id}", cookie=self.duena)
        self.assertEqual((status, body), (200, {"ok": True, "eliminado": True}))
        status, _, _ = self._request("GET", f"/api/proyectos/{proyecto_id}", cookie=self.duena)
        self.assertEqual(status, 404)

    def test_crear_proyecto_sin_nombre_devuelve_errores_por_campo(self) -> None:
        status, body, _ = self._request("POST", "/api/proyectos", {"nombre": " "}, self.duena)
        self.assertEqual(status, 400)
        self.assertEqual(set(body["campos"]), {"nombre"})

    def test_permisos_por_rol(self) -> None:
        proyecto_id = self._crear_proyecto()
        ruta = f"/api/proyectos/{proyecto_id}"
        self._request("PUT", f"{ruta}/terreno", TERRENO_REGULAR, self.duena)

        for method, path, payload in (
            ("GET", ruta, None),
            ("GET", f"{ruta}/terreno", None),
            ("PUT", f"{ruta}/terreno", TERRENO_REGULAR),
            ("DELETE", ruta, None),
        ):
            with self.subTest(usuario="otro propietario", method=method, path=path):
                status, _, _ = self._request(method, path, payload, self.otro)
                self.assertEqual(status, 404)

        status, body, _ = self._request("GET", f"{ruta}/terreno", cookie=self.arquitecto)
        self.assertEqual((status, body["terreno"]["frente"]), (200, 10.0))
        for method, path, payload in (
            ("POST", "/api/proyectos", {"nombre": "Del arquitecto"}),
            ("PUT", f"{ruta}/terreno", TERRENO_REGULAR),
            ("DELETE", ruta, None),
        ):
            with self.subTest(usuario="arquitecto", method=method, path=path):
                status, _, _ = self._request(method, path, payload, self.arquitecto)
                self.assertEqual(status, 403)

    def test_metodos_y_rutas_no_soportados(self) -> None:
        proyecto_id = self._crear_proyecto()
        for method, path, esperado in (
            ("PATCH", "/api/proyectos", 405),
            ("POST", f"/api/proyectos/{proyecto_id}", 405),
            ("DELETE", f"/api/proyectos/{proyecto_id}/terreno", 405),
            ("GET", "/api/proyectos/un%20id/terreno", 404),
            ("GET", f"/api/proyectos/{proyecto_id}/otra-cosa", 404),
        ):
            with self.subTest(method=method, path=path):
                status, _, _ = self._request(method, path, cookie=self.duena)
                self.assertEqual(status, esperado)


class TestUS02Architecture(unittest.TestCase):
    """Keep the US-02 files inside the three-layer boundary."""

    SQL = re.compile(
        r"\b(SELECT\s+.+\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+TABLE)\b",
        re.IGNORECASE | re.DOTALL,
    )
    CONTROLADORES = (
        ROOT / "src/controllers/proyecto_controller.py",
        ROOT / "src/controllers/terreno_controller.py",
    )
    VISTAS = (ROOT / "src/views/frm_terreno.py", ROOT / "src/views/web_server.py")
    MODELOS = (ROOT / "src/models/proyecto_dao.py", ROOT / "src/models/terreno_dao.py")

    @staticmethod
    def _imports(path: Path) -> list[str]:
        modulos: list[str] = []
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                modulos.extend(alias.name for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                modulos.append(node.module)
        return modulos

    @staticmethod
    def _textos(path: Path) -> list[str]:
        return [
            node.value
            for node in ast.walk(ast.parse(path.read_text(encoding="utf-8")))
            if isinstance(node, ast.Constant) and isinstance(node.value, str)
        ]

    def test_cada_capa_respeta_sus_limites(self) -> None:
        for path in self.CONTROLADORES:
            for modulo in self._imports(path):
                self.assertFalse(modulo.startswith("src.views") or modulo == "sqlite3", f"{path.name}: {modulo}")
        for path in self.VISTAS:
            for modulo in self._imports(path):
                self.assertFalse(modulo.startswith("src.models") or modulo == "sqlite3", f"{path.name}: {modulo}")
        for path in self.CONTROLADORES + self.VISTAS:
            for texto in self._textos(path):
                self.assertIsNone(self.SQL.search(texto), f"{path.name} contains SQL outside src/models/.")
        for path in self.MODELOS:
            for modulo in self._imports(path):
                self.assertFalse(
                    modulo.startswith("src.controllers") or modulo.startswith("src.views"),
                    f"{path.name}: {modulo}",
                )


if __name__ == "__main__":
    unittest.main()
