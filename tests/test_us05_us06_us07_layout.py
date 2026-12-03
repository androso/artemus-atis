"""Coverage for US-05: the 2D layout engine, the proposal rules and the HTTP API."""

from __future__ import annotations

import http.client
import itertools
import json
import sqlite3
import tempfile
import threading
import time
import unittest
from unittest import mock
from http.cookies import SimpleCookie
from pathlib import Path
from typing import Any

from src.bootstrap import PROYECTO_DEMO, crear_aplicacion, poblar_datos_demo
from src.controllers.layout_engine import (
    LayoutImposible,
    aplicar_edicion,
    calcular_balance_areas,
    comparar_versiones_geometria,
    es_bano,
    generar_geometria_2d,
    rectangulo_construible,
    validar_accesos,
    validar_distribucion,
    validar_geometria,
)
from src.controllers import propuesta_controller
from src.controllers.propuesta_controller import es_dormitorio
from src.controllers.terreno_controller import TerrenoController
from src.models.usuario_dao import UsuarioDAO
from src.views.web_server import create_server


AUTH_COOKIE = "artemus_session"
PASSWORD = "Artemus2026!"
TOL = 0.011  # one centimeter of rounding, plus float noise

TERRENO_BASE = {"frente": 10.0, "fondo": 20.0, "area_total": 200.0, "orientacion": "NORTE", "retiro": 1.0}
PREFERENCIAS_BASE = {"estilo": "Moderno", "numero_plantas": 1, "estacionamientos": 0, "ampliacion": False}


def _espacio(i: int, tipo: str, zona: str, cantidad: int, area: float, planta: int = 1) -> dict[str, Any]:
    return {
        "espacio_id": f"e{i}",
        "tipo": tipo,
        "zona": zona,
        "cantidad": cantidad,
        "area_deseada": area,
        "planta_preferida": planta,
    }


ESPACIOS_CASA = [
    _espacio(1, "Sala", "social", 1, 18),
    _espacio(2, "Comedor", "social", 1, 14),
    _espacio(3, "Cocina", "servicio", 1, 11),
    _espacio(4, "Baño Completo", "servicio", 2, 5),
    _espacio(5, "Lavandería", "servicio", 1, 3),
    _espacio(6, "Dormitorio Principal", "privada", 1, 16),
    _espacio(7, "Dormitorio Secundario", "privada", 2, 12),
]


def _preferencias(**cambios: Any) -> dict[str, Any]:
    return {**PREFERENCIAS_BASE, **cambios}


def _solapan(a: dict[str, Any], b: dict[str, Any]) -> bool:
    return (
        min(a["x"] + a["ancho"], b["x"] + b["ancho"]) - max(a["x"], b["x"]) > TOL
        and min(a["y"] + a["alto"], b["y"] + b["alto"]) - max(a["y"], b["y"]) > TOL
    )


def _contiguos(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """True when the rectangles share a stretch of edge (not just a corner)."""
    traslape_x = min(a["x"] + a["ancho"], b["x"] + b["ancho"]) - max(a["x"], b["x"])
    traslape_y = min(a["y"] + a["alto"], b["y"] + b["alto"]) - max(a["y"], b["y"])
    return (abs(traslape_x) <= TOL and traslape_y > TOL) or (abs(traslape_y) <= TOL and traslape_x > TOL)


def _sobre_borde(abertura: dict[str, Any], rect: dict[str, Any]) -> bool:
    """True when a door or window lies on one edge of ``rect``."""
    x, y, ancho = abertura["x"], abertura["y"], abertura["ancho"]
    if abertura["orientacion"] == "horizontal":
        en_linea = abs(y - rect["y"]) <= TOL or abs(y - (rect["y"] + rect["alto"])) <= TOL
        return en_linea and rect["x"] - TOL <= x and x + ancho <= rect["x"] + rect["ancho"] + TOL
    en_linea = abs(x - rect["x"]) <= TOL or abs(x - (rect["x"] + rect["ancho"])) <= TOL
    return en_linea and rect["y"] - TOL <= y and y + ancho <= rect["y"] + rect["alto"] + TOL


def _dentro(x: float, y: float, rect: dict[str, Any]) -> bool:
    return rect["x"] < x < rect["x"] + rect["ancho"] and rect["y"] < y < rect["y"] + rect["alto"]


def _lados_de(abertura: dict[str, Any], espacios: list[dict[str, Any]]) -> list[str]:
    """Ids of the spaces on each side of an opening ('EXTERIOR' when none)."""
    if abertura["orientacion"] == "horizontal":
        medio = abertura["x"] + abertura["ancho"] / 2
        puntos = [(medio, abertura["y"] - 0.05), (medio, abertura["y"] + 0.05)]
    else:
        medio = abertura["y"] + abertura["ancho"] / 2
        puntos = [(abertura["x"] - 0.05, medio), (abertura["x"] + 0.05, medio)]
    de_planta = [e for e in espacios if e["planta"] == abertura["planta"]]
    return [next((e["id"] for e in de_planta if _dentro(x, y, e)), "EXTERIOR") for x, y in puntos]


def _no_alcanzables(geometria: dict[str, Any]) -> list[str]:
    """Spaces you cannot walk to from the main entrance through the generated doors
    and passages, going up and down the stairs (one per floor, same place)."""
    espacios = geometria["espacios"]
    vecinos: dict[str, set[str]] = {e["id"]: set() for e in espacios}
    vecinos["EXTERIOR"] = set()
    for puerta in geometria["puertas"]:
        a, b = _lados_de(puerta, espacios)
        if "EXTERIOR" in (a, b) and not puerta["principal"]:
            continue
        vecinos[a].add(b)
        vecinos[b].add(a)
    escaleras = sorted((e for e in espacios if e["tipo"] == "Escalera"), key=lambda e: e["planta"])
    for abajo, arriba in zip(escaleras, escaleras[1:]):
        vecinos[abajo["id"]].add(arriba["id"])
        vecinos[arriba["id"]].add(abajo["id"])
    vistos, pendientes = {"EXTERIOR"}, ["EXTERIOR"]
    while pendientes:
        for siguiente in vecinos[pendientes.pop()] - vistos:
            vistos.add(siguiente)
            pendientes.append(siguiente)
    return [f"{e['nombre']} (planta {e['planta']})" for e in espacios if e["id"] not in vistos]


class TestMotorGeometria(unittest.TestCase):
    """The pure engine: no overlaps, inside the setbacks, connected and with openings."""

    def _verificar(self, terreno: dict[str, Any], geometria: dict[str, Any]) -> None:
        construible = rectangulo_construible(
            terreno["frente"], terreno["fondo"], terreno["area_total"], terreno["retiro"]
        )
        x_min, y_min = construible["origen_x"], construible["origen_y"]
        x_max, y_max = x_min + construible["ancho"], y_min + construible["fondo"]
        self.assertGreaterEqual(x_min, terreno["retiro"] - 1e-9)
        self.assertLessEqual(x_max, terreno["frente"] - terreno["retiro"] + 1e-9)
        self.assertLessEqual(y_max, terreno["fondo"] - terreno["retiro"] + 1e-9)
        self.assertEqual(
            validar_geometria(geometria["espacios"], terreno["frente"], terreno["fondo"], terreno["retiro"]), []
        )

        plantas = {e["planta"] for e in geometria["espacios"]}
        self.assertEqual(plantas, set(range(1, geometria["numero_plantas"] + 1)))
        for planta in plantas:
            elementos = [e for e in geometria["espacios"] if e["planta"] == planta]
            ocupados = elementos + [b for b in geometria["estacionamientos_geom"] if b["planta"] == planta]
            if geometria["zona_ampliacion"] and planta == 1:
                ocupados.append(geometria["zona_ampliacion"])
            for elemento in ocupados:
                self.assertGreater(elemento["ancho"], 0)
                self.assertGreater(elemento["alto"], 0)
                self.assertGreaterEqual(elemento["x"], x_min - 1e-9, elemento)
                self.assertGreaterEqual(elemento["y"], y_min - 1e-9, elemento)
                self.assertLessEqual(elemento["x"] + elemento["ancho"], x_max + 1e-6, elemento)
                self.assertLessEqual(elemento["y"] + elemento["alto"], y_max + 1e-6, elemento)
            for a, b in itertools.combinations(ocupados, 2):
                self.assertFalse(_solapan(a, b), f"{a.get('nombre', a.get('etiqueta'))} / {b.get('nombre', b.get('etiqueta'))}")

            self.assertTrue([e for e in elementos if e["es_circulacion"]], "cada planta necesita circulación")

        self.assertEqual(_no_alcanzables(geometria), [], "todo espacio debe alcanzarse desde la entrada")

    def test_casa_tipica_cabe_con_las_areas_solicitadas(self) -> None:
        geometria = generar_geometria_2d(TERRENO_BASE, ESPACIOS_CASA, _preferencias())

        self._verificar(TERRENO_BASE, geometria)
        self.assertEqual(geometria["factor_escala"], 1.0)
        self.assertEqual(geometria["advertencias"], [])
        recintos = [e for e in geometria["espacios"] if not e["es_circulacion"]]
        self.assertEqual(len(recintos), 9)  # 2 baños y 2 dormitorios secundarios expandidos
        for recinto in recintos:
            self.assertAlmostEqual(recinto["area_obtenida"], recinto["area_solicitada"], delta=0.1)
        nombres = {r["nombre"] for r in recintos}
        self.assertIn("Dormitorio Secundario 1", nombres)
        self.assertIn("Dormitorio Secundario 2", nombres)
        self.assertEqual(geometria["terreno"]["area_construible_planta"], 144.0)

    def test_geometria_valida_en_terrenos_plantas_y_variantes(self) -> None:
        terrenos = [
            {"frente": 6, "fondo": 30, "area_total": 180, "retiro": 0.5},
            {"frente": 25, "fondo": 12, "area_total": 300, "retiro": 2},
            {"frente": 10, "fondo": 20, "area_total": 100, "retiro": 1},  # irregular: área menor
            {"frente": 12, "fondo": 18, "area_total": 216, "retiro": 1},
            {"frente": 40, "fondo": 40, "area_total": 1600, "retiro": 3},
        ]
        for terreno, plantas, variante in itertools.product(terrenos, (1, 2, 3), range(4)):
            espacios = [
                {**e, "planta_preferida": min(plantas, 1 + i % plantas)} for i, e in enumerate(ESPACIOS_CASA)
            ]
            preferencias = _preferencias(numero_plantas=plantas, estacionamientos=1, ampliacion=True)
            construible_total = TerrenoController.calcular_area_construible(**terreno) * plantas
            if sum(e["cantidad"] * e["area_deseada"] for e in espacios) > construible_total:
                continue  # sobreocupación: el controlador la rechaza antes de llamar al motor
            with self.subTest(terreno=terreno, plantas=plantas, variante=variante):
                self._verificar(terreno, generar_geometria_2d(terreno, espacios, preferencias, variante))

    def test_plantas_1_y_3_generan_tambien_la_planta_2(self) -> None:
        espacios = [
            _espacio(1, "Sala", "social", 1, 18),
            _espacio(2, "Cocina", "servicio", 1, 10),
            _espacio(3, "Dormitorio Principal", "privada", 1, 14, planta=3),
            _espacio(4, "Baño Completo", "servicio", 1, 5, planta=3),
        ]
        geometria = generar_geometria_2d(TERRENO_BASE, espacios, _preferencias(numero_plantas=3))

        self._verificar(TERRENO_BASE, geometria)
        escaleras = [e for e in geometria["espacios"] if e["tipo"] == "Escalera"]
        self.assertEqual(sorted(e["planta"] for e in escaleras), [1, 2, 3])
        self.assertEqual(len({(e["x"], e["y"], e["ancho"], e["alto"]) for e in escaleras}), 1)
        planta_2 = [e for e in geometria["espacios"] if e["planta"] == 2]
        self.assertTrue(all(e["es_circulacion"] for e in planta_2))
        self.assertTrue(any("planta 2" in a for a in geometria["advertencias"]))

    def test_la_circulacion_se_conecta_con_pasos(self) -> None:
        geometria = generar_geometria_2d(TERRENO_BASE, ESPACIOS_CASA, _preferencias(numero_plantas=2), 0)

        pasos = [p for p in geometria["puertas"] if p["tipo"] == "paso"]
        espacios = {e["id"]: e for e in geometria["espacios"]}
        for paso in pasos:
            self.assertFalse(paso["principal"])
            lados = _lados_de(paso, geometria["espacios"])
            self.assertTrue(all(espacios[lado]["es_circulacion"] for lado in lados), paso)
        # Every floor: the hall reaches the stairs and every corridor through a passage.
        for planta in (1, 2):
            unidos = {lado for p in pasos if p["planta"] == planta for lado in _lados_de(p, geometria["espacios"])}
            circulacion = {e["id"] for e in geometria["espacios"] if e["planta"] == planta and e["es_circulacion"]}
            self.assertEqual(unidos, circulacion)

    def test_todo_espacio_es_alcanzable_desde_la_entrada(self) -> None:
        """Walk from the main door through doors, passages and stairs to every space."""
        terrenos = [
            {"frente": 10, "fondo": 20, "area_total": 200, "retiro": 1},
            {"frente": 6, "fondo": 30, "area_total": 180, "retiro": 0.5},
            {"frente": 12, "fondo": 18, "area_total": 216, "retiro": 1},
            {"frente": 8, "fondo": 14, "area_total": 112, "retiro": 1},
        ]
        for terreno, plantas, variante, estacionamientos in itertools.product(terrenos, (1, 2, 3), range(4), (0, 2)):
            espacios = [
                {**e, "planta_preferida": min(plantas, 1 + i % plantas)} for i, e in enumerate(ESPACIOS_CASA)
            ]
            if sum(e["cantidad"] * e["area_deseada"] for e in espacios) > (
                TerrenoController.calcular_area_construible(**terreno) * plantas
            ):
                continue
            preferencias = _preferencias(numero_plantas=plantas, estacionamientos=estacionamientos)
            with self.subTest(terreno=terreno, plantas=plantas, variante=variante, estacionamientos=estacionamientos):
                geometria = generar_geometria_2d(terreno, espacios, preferencias, variante)
                self.assertEqual(_no_alcanzables(geometria), [])

    def test_privada_en_planta_alta_con_escalera_alineada(self) -> None:
        espacios = [{**e, "planta_preferida": 2} if e["zona"] == "privada" else e for e in ESPACIOS_CASA]
        geometria = generar_geometria_2d(TERRENO_BASE, espacios, _preferencias(numero_plantas=2))

        self._verificar(TERRENO_BASE, geometria)
        self.assertEqual({e["planta"] for e in geometria["espacios"] if e["zona"] == "privada"}, {2})
        escaleras = [e for e in geometria["espacios"] if e["tipo"] == "Escalera"]
        self.assertEqual(len({(e["x"], e["y"], e["ancho"], e["alto"]) for e in escaleras}), 1)

    def test_cada_variante_da_una_distribucion_distinta(self) -> None:
        firmas = set()
        for variante in range(4):
            geometria = generar_geometria_2d(TERRENO_BASE, ESPACIOS_CASA, _preferencias(), variante)
            firmas.add(tuple(sorted((e["id"], e["x"], e["y"]) for e in geometria["espacios"])))
        self.assertEqual(len(firmas), 4)

    def test_es_determinista(self) -> None:
        self.assertEqual(
            generar_geometria_2d(TERRENO_BASE, ESPACIOS_CASA, _preferencias(), 2),
            generar_geometria_2d(TERRENO_BASE, ESPACIOS_CASA, _preferencias(), 6),
        )

    def test_estacionamientos_de_las_preferencias(self) -> None:
        terreno = {"frente": 12, "fondo": 25, "area_total": 300, "retiro": 1, "orientacion": "SUR"}
        geometria = generar_geometria_2d(terreno, ESPACIOS_CASA, _preferencias(estacionamientos=2))

        self._verificar(terreno, geometria)
        bahias = geometria["estacionamientos_geom"]
        self.assertEqual(len(bahias), 2)
        for bahia in bahias:
            self.assertEqual(bahia["planta"], 1)
            self.assertEqual({bahia["ancho"], bahia["alto"]}, {2.5, 5.0})

    def test_sin_bahias_si_ya_hay_una_cochera(self) -> None:
        espacios = ESPACIOS_CASA + [_espacio(8, "Cochera", "servicio", 1, 15)]
        terreno = {"frente": 12, "fondo": 25, "area_total": 300, "retiro": 1, "orientacion": "SUR"}
        geometria = generar_geometria_2d(terreno, espacios, _preferencias(estacionamientos=2))

        self.assertEqual(geometria["estacionamientos_geom"], [])

    def test_ampliacion_reserva_espacio_libre(self) -> None:
        terreno = {"frente": 12, "fondo": 25, "area_total": 300, "retiro": 1, "orientacion": "SUR"}
        con = generar_geometria_2d(terreno, ESPACIOS_CASA, _preferencias(ampliacion=True))
        sin = generar_geometria_2d(terreno, ESPACIOS_CASA, _preferencias(ampliacion=False))

        self._verificar(terreno, con)
        zona = con["zona_ampliacion"]
        self.assertIsNotNone(zona)
        self.assertGreaterEqual(zona["area"], 6.0)
        self.assertIsNone(sin["zona_ampliacion"])

    def test_ampliacion_sin_espacio_libre_advierte(self) -> None:
        terreno = {"frente": 8, "fondo": 14, "area_total": 112, "retiro": 1, "orientacion": "SUR"}
        geometria = generar_geometria_2d(terreno, ESPACIOS_CASA, _preferencias(ampliacion=True))

        self.assertIsNone(geometria["zona_ampliacion"])
        self.assertTrue(any("ampliación" in a for a in geometria["advertencias"]))

    def test_puertas_y_ventanas(self) -> None:
        geometria = generar_geometria_2d(TERRENO_BASE, ESPACIOS_CASA, _preferencias())
        construible = rectangulo_construible(10, 20, 200, 1)

        principales = [p for p in geometria["puertas"] if p["principal"]]
        self.assertEqual(len(principales), 1)
        self.assertEqual(principales[0]["planta"], 1)
        self.assertEqual(principales[0]["orientacion"], "horizontal")
        self.assertAlmostEqual(principales[0]["y"], construible["origen_y"], delta=TOL)
        self.assertEqual({p["tipo"] for p in geometria["puertas"]}, {"puerta", "paso"})
        # The main door opens from the street onto the hall.
        lados = _lados_de(principales[0], geometria["espacios"])
        self.assertIn("EXTERIOR", lados)
        self.assertIn("vestibulo-p1", lados)
        self.assertTrue(geometria["ventanas"])

        def dentro(x: float, y: float, rect: dict[str, Any]) -> bool:
            return rect["x"] < x < rect["x"] + rect["ancho"] and rect["y"] < y < rect["y"] + rect["alto"]

        for ventana in geometria["ventanas"]:
            self.assertIn(ventana["orientacion"], ("horizontal", "vertical"))
            elementos = [e for e in geometria["espacios"] if e["planta"] == ventana["planta"]]
            if ventana["orientacion"] == "horizontal":
                medio = ventana["x"] + ventana["ancho"] / 2
                lados = [(medio, ventana["y"] - 0.05), (medio, ventana["y"] + 0.05)]
            else:
                medio = ventana["y"] + ventana["ancho"] / 2
                lados = [(ventana["x"] - 0.05, medio), (ventana["x"] + 0.05, medio)]
            ocupados = [[e for e in elementos if dentro(x, y, e)] for x, y in lados]
            # Windows only go on outer walls: a room on one side, nothing on the other.
            self.assertEqual(sorted(len(o) for o in ocupados), [0, 1], ventana)
            recinto = next(o[0] for o in ocupados if o)
            self.assertFalse(recinto["es_circulacion"], ventana)

    def test_reduce_un_poco_si_los_pasillos_no_dejan_espacio(self) -> None:
        terreno = {"frente": 8, "fondo": 12, "area_total": 96, "retiro": 1}
        espacios = [
            _espacio(1, "Sala", "social", 1, 14),
            _espacio(2, "Cocina", "servicio", 1, 8),
            _espacio(3, "Baño Completo", "servicio", 1, 4),
            _espacio(4, "Dormitorio Principal", "privada", 1, 12),
            _espacio(5, "Dormitorio Secundario", "privada", 1, 9),
        ]
        geometria = generar_geometria_2d(terreno, espacios, _preferencias())

        self.assertLess(geometria["factor_escala"], 1)
        self.assertTrue(any("se redujeron" in a for a in geometria["advertencias"]))
        recintos = [e for e in geometria["espacios"] if not e["es_circulacion"]]
        for recinto in recintos:
            self.assertAlmostEqual(
                recinto["area_obtenida"], recinto["area_solicitada"] * geometria["factor_escala"], delta=0.1
            )

    def test_balance_de_areas(self) -> None:
        geometria = generar_geometria_2d(TERRENO_BASE, ESPACIOS_CASA, _preferencias())
        balance = geometria["balance_areas"]

        self.assertEqual(balance, calcular_balance_areas(geometria["espacios"]))
        self.assertEqual(balance["total_solicitada"], 96.0)
        self.assertAlmostEqual(balance["total_obtenida"], 96.0, delta=0.3)
        self.assertGreater(balance["total_circulacion"], 0)
        self.assertAlmostEqual(
            balance["total_construida"], balance["total_obtenida"] + balance["total_circulacion"], delta=0.02
        )
        self.assertEqual(len(balance["detalle"]), 9)
        fila = balance["detalle"][0]
        self.assertEqual(set(fila), {"id", "nombre", "zona", "planta", "area_solicitada", "area_obtenida", "diferencia"})

    def test_terreno_pequeno_de_tres_plantas_da_acceso_a_todo(self) -> None:
        """Reviewer's case: a 6 × 7 m plot left a 0.43 m bathroom with no door."""
        terreno = {"frente": 6, "fondo": 7, "area_total": 42, "retiro": 1, "orientacion": "NORTE"}
        espacios = [
            _espacio(1, "Sala", "social", 1, 18),
            _espacio(2, "Dormitorio Principal", "privada", 1, 9, planta=3),
            _espacio(3, "Baño Completo", "servicio", 1, 3, planta=3),
        ]
        for variante in range(4):
            with self.subTest(variante=variante):
                geometria = generar_geometria_2d(terreno, espacios, _preferencias(numero_plantas=3), variante)

                self._verificar(terreno, geometria)
                self.assertEqual(validar_accesos(geometria["espacios"], geometria["puertas"]), [])
                bano = next(e for e in geometria["espacios"] if e["tipo"] == "Baño Completo")
                self.assertGreaterEqual(min(bano["ancho"], bano["alto"]), 0.9)
                self.assertAlmostEqual(bano["area_obtenida"], 3, delta=0.05)

    def test_validar_accesos_detecta_espacios_aislados(self) -> None:
        geometria = generar_geometria_2d(TERRENO_BASE, ESPACIOS_CASA, _preferencias(numero_plantas=2))
        self.assertEqual(validar_accesos(geometria["espacios"], geometria["puertas"]), [])

        # Without the passages the corridors, and the rooms on them, are cut off.
        sin_pasos = [p for p in geometria["puertas"] if p["tipo"] != "paso"]
        aislados = validar_accesos(geometria["espacios"], sin_pasos)
        self.assertTrue(aislados)
        self.assertEqual({c["tipo"] for c in aislados}, {"SIN_ACCESO"})
        self.assertIn("Pasillo", {c["nombre"] for c in aislados})

        sin_entrada = [p for p in geometria["puertas"] if not p["principal"]]
        self.assertEqual([c["tipo"] for c in validar_accesos(geometria["espacios"], sin_entrada)], ["SIN_ENTRADA"])

    def test_validar_geometria_rechaza_recintos_inservibles(self) -> None:
        bano = {"id": "b", "nombre": "Baño", "planta": 1, "x": 1, "y": 1, "ancho": 0.43, "alto": 2.6}
        pasillo = {**bano, "id": "p", "nombre": "Pasillo", "es_circulacion": True, "x": 2, "ancho": 1.2}

        conflictos = validar_geometria([bano, pasillo], 10, 20, 1)

        self.assertEqual([(c["tipo"], c["espacio_id"]) for c in conflictos], [("DIMENSION_INVALIDA", "b")])

    def test_validar_geometria_detecta_conflictos(self) -> None:
        base = {"planta": 1, "nombre": "A", "id": "a"}
        espacios = [
            {**base, "x": 1, "y": 1, "ancho": 3, "alto": 3},
            {**base, "id": "b", "nombre": "B", "x": 2, "y": 2, "ancho": 3, "alto": 3},
            {**base, "id": "c", "nombre": "C", "x": 8, "y": 1, "ancho": 3, "alto": 3},
        ]
        tipos = {c["tipo"] for c in validar_geometria(espacios, 10, 20, 1)}
        self.assertEqual(tipos, {"SOLAPE", "FUERA_DE_LIMITES"})

    def test_area_construible_coincide_con_us02(self) -> None:
        for terreno in ({"frente": 10, "fondo": 20, "area_total": 200, "retiro": 1},
                        {"frente": 10, "fondo": 20, "area_total": 100, "retiro": 1}):
            construible = rectangulo_construible(**terreno)
            esperado = TerrenoController.calcular_area_construible(**terreno)
            self.assertAlmostEqual(construible["ancho"] * construible["fondo"], esperado, delta=0.3)

    def test_terreno_demasiado_angosto(self) -> None:
        terreno = {"frente": 4, "fondo": 30, "area_total": 120, "retiro": 0.5}
        with self.assertRaises(LayoutImposible):
            generar_geometria_2d(terreno, ESPACIOS_CASA, _preferencias())

    def test_detecta_dormitorios_y_banos(self) -> None:
        for tipo in ("Dormitorio Principal", "Habitación de huéspedes", "Cuarto de niños", "Recámara"):
            self.assertTrue(es_dormitorio(tipo), tipo)
        for tipo in ("Baño Completo", "Medio Baño", "bano social", "Aseo"):
            self.assertTrue(es_bano(tipo), tipo)
        for tipo in ("Sala", "Cocina", "Bodega"):
            self.assertFalse(es_dormitorio(tipo) or es_bano(tipo), tipo)


class _ServidorPropuestaHTTP(unittest.TestCase):
    """A local server with three users and an empty project, plus request helpers."""

    def setUp(self) -> None:
        temp_dir = tempfile.TemporaryDirectory(prefix="artemus-us05-")
        self.addCleanup(temp_dir.cleanup)
        self.db_path = str(Path(temp_dir.name) / "us05.sqlite3")
        self.server = create_server(
            host="127.0.0.1",
            port=0,
            db_path=self.db_path,
            jwt_secret="us05-propuesta-test-secret-with-at-least-32-bytes",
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
        self.duena = self._registrar("Ana Dueña", "ana@example.com", "PROPIETARIO")
        self.otro = self._registrar("Beto Vecino", "beto@example.com", "PROPIETARIO")
        self.arquitecto = self._registrar("Arq. Carla", "carla@example.com", "ARQUITECTO")
        status, body, _ = self._request("POST", "/api/proyectos", {"nombre": "Casa Ana"}, self.duena)
        self.assertEqual(status, 201)
        self.proyecto_id = body["proyecto"]["proyecto_id"]
        self.ruta = f"/api/proyectos/{self.proyecto_id}/propuesta"
        self.ruta_generar = f"{self.ruta}/generar"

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
        payload: Any = None,
        cookie: str | None = None,
    ) -> tuple[int, dict[str, Any], str | None]:
        headers: dict[str, str] = {}
        body = None
        if payload is not None:
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        if cookie:
            headers["Cookie"] = f"{AUTH_COOKIE}={cookie}"
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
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

    def _registrar(self, nombre: str, correo: str, rol: str) -> str:
        status, _, cookie = self._request(
            "POST",
            "/api/auth/register",
            {"nombre_completo": nombre, "correo": correo, "contrasena": PASSWORD, "rol": rol},
        )
        self.assertEqual(status, 201)
        return str(cookie)

    def _guardar_terreno(self, datos: dict[str, Any] | None = None) -> None:
        status, body, _ = self._request(
            "PUT", f"/api/proyectos/{self.proyecto_id}/terreno", datos or TERRENO_BASE, self.duena
        )
        self.assertEqual(status, 200, body)

    def _agregar_espacio(self, tipo: str, zona: str, area: float, cantidad: int = 1, planta: int = 1) -> str:
        status, body, _ = self._request(
            "POST",
            f"/api/proyectos/{self.proyecto_id}/espacios",
            {"tipo": tipo, "zona": zona, "cantidad": cantidad, "area_deseada": area, "planta_preferida": planta},
            self.duena,
        )
        self.assertEqual(status, 201, body)
        return next(e["espacio_id"] for e in body["espacios"] if e["tipo"] == tipo)

    def _guardar_preferencias(self, distribucion: dict[str, int] | None = None, **cambios: Any) -> None:
        status, body, _ = self._request(
            "PUT",
            f"/api/proyectos/{self.proyecto_id}/preferencias",
            {**_preferencias(**cambios), "distribucion_niveles": distribucion},
            self.duena,
        )
        self.assertEqual(status, 200, body)

    def _preparar_proyecto(self) -> None:
        self._guardar_terreno()
        self._agregar_espacio("Sala", "social", 18)
        self._agregar_espacio("Cocina", "servicio", 11)
        self._agregar_espacio("Baño Completo", "servicio", 5)
        self._agregar_espacio("Dormitorio Principal", "privada", 16)
        self._agregar_espacio("Dormitorio Secundario", "privada", 12, cantidad=2)
        self._guardar_preferencias()

    def _generar(self, cookie: str | None = None) -> tuple[int, dict[str, Any]]:
        status, body, _ = self._request("POST", self.ruta_generar, cookie=cookie or self.duena)
        return status, body

    def _contar(self, tabla: str) -> int:
        conn = sqlite3.connect(self.db_path)
        try:
            return conn.execute(f"SELECT COUNT(*) FROM {tabla}").fetchone()[0]
        finally:
            conn.close()

    def _estado_proyecto(self) -> str:
        _, body, _ = self._request("GET", f"/api/proyectos/{self.proyecto_id}", cookie=self.duena)
        return body["proyecto"]["estado"]

class TestUS05PropuestaHTTP(_ServidorPropuestaHTTP):
    """Prerequisites, generation, versions, rollback and permissions over HTTP."""

    def test_proyecto_vacio_lista_todos_los_pendientes(self) -> None:
        status, body, _ = self._request("GET", self.ruta, cookie=self.duena)

        self.assertEqual(status, 200)
        self.assertEqual(len(body["pendientes"]), 5)
        self.assertEqual(body["versiones"], [])
        self.assertIsNone(body["propuesta"])
        self.assertIsNone(body["version_activa"])

    def test_generar_bloqueado_con_pendientes(self) -> None:
        self._guardar_terreno()
        self._agregar_espacio("Sala", "social", 18)

        status, body = self._generar()

        self.assertEqual(status, 400)
        pendientes = body["detalles"]["pendientes"]
        self.assertEqual(len(pendientes), 3)  # preferencias, dormitorio y baño
        self.assertTrue(any("preferencias" in p for p in pendientes))
        self.assertEqual(self._contar("propuestas"), 0)
        self.assertEqual(self._contar("versiones_layout"), 0)

    def test_generar_crea_v1(self) -> None:
        self._preparar_proyecto()

        status, body = self._generar()

        self.assertEqual(status, 201, body)
        version = body["version"]
        self.assertEqual(version["codigo_version"], "v1.0")
        self.assertEqual(version["numero"], 1)
        self.assertEqual(version["estado"], "BORRADOR")
        self.assertTrue(version["es_activa"])
        self.assertEqual(version["area_solicitada"], 74.0)
        self.assertAlmostEqual(version["area_obtenida"], 74.0, delta=0.3)
        self.assertEqual(body["propuesta"]["estado"], "BORRADOR")
        self.assertEqual([v["codigo_version"] for v in body["versiones"]], ["v1.0"])

        geometria = version["geometria"]
        self.assertEqual(geometria["terreno"]["frente"], 10.0)
        self.assertEqual(len([e for e in geometria["espacios"] if not e["es_circulacion"]]), 6)
        self.assertTrue(geometria["puertas"])
        self.assertTrue(geometria["ventanas"])
        for a, b in itertools.combinations(geometria["espacios"], 2):
            self.assertFalse(_solapan(a, b), f"{a['nombre']} / {b['nombre']}")
        self.assertEqual(self._estado_proyecto(), "CON_PROPUESTA")

    def test_regenerar_da_otra_variante_y_marca_la_anterior_obsoleta(self) -> None:
        self._preparar_proyecto()
        _, primera = self._generar()

        status, segunda = self._generar()

        self.assertEqual(status, 201)
        self.assertEqual(segunda["version"]["codigo_version"], "v2.0")
        estados = {v["codigo_version"]: (v["estado"], v["es_activa"]) for v in segunda["versiones"]}
        self.assertEqual(estados, {"v2.0": ("BORRADOR", True), "v1.0": ("OBSOLETA", False)})
        posiciones = lambda body: sorted((e["id"], e["x"], e["y"]) for e in body["version"]["geometria"]["espacios"])  # noqa: E731
        self.assertNotEqual(posiciones(primera), posiciones(segunda))

        _, consulta, _ = self._request("GET", self.ruta, cookie=self.duena)
        self.assertEqual(consulta["version_activa"]["codigo_version"], "v2.0")
        # The stored v1 geometry is unchanged.
        v1 = next(v for v in consulta["versiones"] if v["numero"] == 1)
        self.assertEqual(v1["geometria"], primera["version"]["geometria"])

    def test_sobreocupacion_hace_rollback_sin_escribir_nada(self) -> None:
        self._guardar_terreno({"frente": 8, "fondo": 12, "area_total": 96, "orientacion": "SUR", "retiro": 1})
        self._agregar_espacio("Sala-Comedor", "social", 26)
        self._agregar_espacio("Cocina", "servicio", 11)
        self._agregar_espacio("Baño Completo", "servicio", 5)
        self._agregar_espacio("Dormitorio Principal", "privada", 16)
        self._agregar_espacio("Dormitorio Secundario", "privada", 12, cantidad=2)
        self._guardar_preferencias()

        status, body = self._generar()

        self.assertEqual(status, 422, body)
        self.assertEqual(body["detalles"]["area_solicitada"], 82.0)
        self.assertEqual(body["detalles"]["area_construible_total"], 60.0)
        self.assertEqual(body["detalles"]["exceso_m2"], 22.0)
        self.assertEqual(self._contar("propuestas"), 0)
        self.assertEqual(self._contar("versiones_layout"), 0)
        self.assertEqual(self._estado_proyecto(), "BORRADOR")

    def test_sobreocupacion_no_toca_la_version_existente(self) -> None:
        self._preparar_proyecto()
        self._generar()
        self._agregar_espacio("Estudio", "social", 80)

        status, _ = self._generar()

        self.assertEqual(status, 422)
        _, consulta, _ = self._request("GET", self.ruta, cookie=self.duena)
        self.assertEqual([(v["codigo_version"], v["estado"]) for v in consulta["versiones"]], [("v1.0", "BORRADOR")])

    def test_mas_plantas_admiten_mas_area(self) -> None:
        self._preparar_proyecto()
        self._agregar_espacio("Estudio", "social", 80)
        _, prefs, _ = self._request("GET", f"/api/proyectos/{self.proyecto_id}/preferencias", cookie=self.duena)
        distribucion = {e["espacio_id"]: 2 if e["zona"] == "privada" else 1 for e in prefs["espacios"]}
        self._guardar_preferencias(distribucion, numero_plantas=2)

        status, body = self._generar()

        self.assertEqual(status, 201, body)
        geometria = body["version"]["geometria"]
        self.assertEqual(geometria["numero_plantas"], 2)
        self.assertEqual({e["planta"] for e in geometria["espacios"] if e["zona"] == "privada"}, {2})
        self.assertEqual(sorted(e["planta"] for e in geometria["espacios"] if e["tipo"] == "Escalera"), [1, 2])

    def test_rechaza_sin_guardar_si_algun_espacio_queda_sin_acceso(self) -> None:
        """Access is checked before storing, whatever the engine returns."""
        self._preparar_proyecto()
        generar_real = propuesta_controller.generar_geometria_2d

        def sin_pasos(*args: Any, **kwargs: Any) -> dict[str, Any]:
            geometria = generar_real(*args, **kwargs)
            geometria["puertas"] = [p for p in geometria["puertas"] if p["tipo"] != "paso"]
            return geometria

        with mock.patch.object(propuesta_controller, "generar_geometria_2d", sin_pasos):
            status, body = self._generar()

        self.assertEqual(status, 422, body)
        self.assertIn("no tiene acceso desde la entrada", body["error"])
        self.assertIn("SIN_ACCESO", {c["tipo"] for c in body["detalles"]["conflictos"]})
        self.assertEqual(self._contar("propuestas"), 0)
        self.assertEqual(self._contar("versiones_layout"), 0)
        self.assertEqual(self._estado_proyecto(), "BORRADOR")

    def test_area_minima_habitable(self) -> None:
        self._preparar_proyecto()
        conn = sqlite3.connect(self.db_path)
        conn.execute("UPDATE espacios_requeridos SET area_deseada = 4 WHERE tipo = 'Dormitorio Principal'")
        conn.commit()
        conn.close()

        status, body = self._generar()

        self.assertEqual(status, 400)
        self.assertIn("área mínima", body["error"])
        self.assertEqual(self._contar("versiones_layout"), 0)

    def test_terreno_sin_espacio_util_responde_422(self) -> None:
        self._guardar_terreno({"frente": 4, "fondo": 30, "area_total": 120, "orientacion": "SUR", "retiro": 0.5})
        self._agregar_espacio("Sala", "social", 18)
        self._agregar_espacio("Baño Completo", "servicio", 5)
        self._agregar_espacio("Dormitorio Principal", "privada", 16)
        self._guardar_preferencias()

        status, body = self._generar()

        self.assertEqual(status, 422)
        self.assertIn("angosto", body["error"])
        self.assertEqual(self._contar("versiones_layout"), 0)

    def test_la_base_de_datos_impide_modificar_una_version(self) -> None:
        self._preparar_proyecto()
        _, body = self._generar()
        version_id = body["version"]["version_id"]

        conn = sqlite3.connect(self.db_path)
        self.addCleanup(conn.close)
        for columna, valor in (("area_obtenida", 0), ("geometria_json", "'{}'"), ("numero", 9)):
            with self.subTest(columna=columna), self.assertRaises(sqlite3.IntegrityError):
                conn.execute(f"UPDATE versiones_layout SET {columna} = {valor} WHERE version_id = ?", (version_id,))
        # US-07 only changes the state.
        conn.execute("UPDATE versiones_layout SET estado = 'ACEPTADA' WHERE version_id = ?", (version_id,))
        conn.commit()

        _, consulta, _ = self._request("GET", self.ruta, cookie=self.duena)
        self.assertEqual(consulta["version_activa"]["estado"], "ACEPTADA")

    def test_version_aceptada_sigue_activa_al_regenerar(self) -> None:
        self._preparar_proyecto()
        _, body = self._generar()
        conn = sqlite3.connect(self.db_path)
        conn.execute("UPDATE versiones_layout SET estado = 'ACEPTADA' WHERE version_id = ?", (body["version"]["version_id"],))
        conn.commit()
        conn.close()

        _, segunda = self._generar()

        estados = {v["codigo_version"]: (v["estado"], v["es_activa"]) for v in segunda["versiones"]}
        self.assertEqual(estados, {"v1.0": ("ACEPTADA", True), "v2.0": ("BORRADOR", False)})

    def test_arquitecto_consulta_pero_no_genera(self) -> None:
        self._preparar_proyecto()
        _, body = self._generar()

        status, consulta, _ = self._request("GET", self.ruta, cookie=self.arquitecto)
        self.assertEqual(status, 200)
        self.assertEqual(consulta["version_activa"]["version_id"], body["version"]["version_id"])

        status, _ = self._generar(self.arquitecto)
        self.assertEqual(status, 403)

    def test_otro_propietario_no_ve_el_proyecto(self) -> None:
        self._preparar_proyecto()
        self._generar()

        for method, path in (("GET", self.ruta), ("POST", self.ruta_generar)):
            with self.subTest(method=method, path=path):
                status, _, _ = self._request(method, path, cookie=self.otro)
                self.assertEqual(status, 404)

    def test_requiere_sesion(self) -> None:
        status, _, _ = self._request("GET", self.ruta)
        self.assertEqual(status, 401)
        status, _, _ = self._request("POST", self.ruta_generar)
        self.assertEqual(status, 401)

    def test_cuerpo_de_generacion_debe_estar_vacio(self) -> None:
        self._preparar_proyecto()

        status, _, _ = self._request("POST", self.ruta_generar, {"frente": 99}, self.duena)
        self.assertEqual(status, 400)
        status, _, _ = self._request("POST", self.ruta_generar, {}, self.duena)
        self.assertEqual(status, 201)

    def test_metodos_no_permitidos(self) -> None:
        for method, path in (
            ("PUT", self.ruta), ("DELETE", self.ruta), ("POST", self.ruta), ("GET", self.ruta_generar)
        ):
            with self.subTest(method=method, path=path):
                status, _, _ = self._request(method, path, cookie=self.duena)
                self.assertEqual(status, 405)

    def test_eliminar_proyecto_borra_propuesta_y_versiones(self) -> None:
        self._preparar_proyecto()
        self._generar()

        status, _, _ = self._request("DELETE", f"/api/proyectos/{self.proyecto_id}", cookie=self.duena)

        self.assertEqual(status, 200)
        self.assertEqual(self._contar("propuestas"), 0)
        self.assertEqual(self._contar("versiones_layout"), 0)


def _cambio(espacio: dict[str, Any], **medidas: float) -> dict[str, Any]:
    """An edit of one space: its current place with some measures replaced."""
    base = {campo: espacio[campo] for campo in ("x", "y", "ancho", "alto")}
    base.update({campo: round(valor, 2) for campo, valor in medidas.items()})
    return {"id": espacio["id"], "planta": espacio["planta"], **base}


def _edicion_valida(geometria: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """A 30 cm shrink of some room, from one of its sides, that keeps the layout valid."""
    for espacio in geometria["espacios"]:
        if espacio["es_circulacion"]:
            continue
        x, y, ancho, alto = espacio["x"], espacio["y"], espacio["ancho"], espacio["alto"]
        for medidas in (
            {"ancho": ancho - 0.3}, {"x": x + 0.3, "ancho": ancho - 0.3},
            {"alto": alto - 0.3}, {"y": y + 0.3, "alto": alto - 0.3},
        ):
            cambio = _cambio(espacio, **medidas)
            nueva, conflictos = aplicar_edicion(geometria, [cambio])
            if not conflictos:
                return cambio, nueva
    raise AssertionError("Ningún recinto admite una reducción válida de 30 cm.")


def _geometria_casa(**preferencias: Any) -> dict[str, Any]:
    return generar_geometria_2d(
        {**TERRENO_BASE, "frente": 14.0, "fondo": 30.0, "area_total": 420.0},
        ESPACIOS_CASA,
        _preferencias(**preferencias),
    )


class TestEdicionGeometria(unittest.TestCase):
    """US-06: manual edits are checked like a generated layout, and versions compare."""

    def test_edicion_valida_recalcula_aberturas_y_balance(self) -> None:
        geometria = _geometria_casa(estacionamientos=1, ampliacion=True)

        cambio, nueva = _edicion_valida(geometria)

        editado = next(e for e in nueva["espacios"] if e["id"] == cambio["id"])
        self.assertEqual((editado["x"], editado["y"], editado["ancho"], editado["alto"]),
                         (cambio["x"], cambio["y"], cambio["ancho"], cambio["alto"]))
        self.assertAlmostEqual(editado["area_obtenida"], cambio["ancho"] * cambio["alto"], delta=TOL)
        detalle = next(d for d in nueva["balance_areas"]["detalle"] if d["id"] == cambio["id"])
        self.assertAlmostEqual(detalle["area_obtenida"], editado["area_obtenida"], delta=TOL)
        self.assertEqual(nueva["balance_areas"], calcular_balance_areas(nueva["espacios"]))
        self.assertEqual(_no_alcanzables(nueva), [])
        self.assertEqual(validar_accesos(nueva["espacios"], nueva["puertas"]), [])
        # The doors follow the new walls: each one still sits on the edge of a space.
        for puerta in nueva["puertas"]:
            self.assertTrue(any(_sobre_borde(puerta, e) for e in nueva["espacios"] if e["planta"] == puerta["planta"]))
        # The stored geometry is not touched.
        original = next(e for e in geometria["espacios"] if e["id"] == cambio["id"])
        self.assertNotEqual((original["ancho"], original["alto"]), (editado["ancho"], editado["alto"]))

    def test_colision_entre_recintos(self) -> None:
        geometria = _geometria_casa()
        a, b = [e for e in geometria["espacios"] if not e["es_circulacion"]][:2]

        _, conflictos = aplicar_edicion(geometria, [_cambio(a, x=b["x"], y=b["y"])])

        solapes = [c for c in conflictos if c["tipo"] == "SOLAPE"]
        self.assertTrue(solapes)
        self.assertTrue(any({c["espacio_id"], c["otro_espacio_id"]} == {a["id"], b["id"]} for c in solapes))

    def test_fuera_del_terreno(self) -> None:
        geometria = _geometria_casa()
        recinto = next(e for e in geometria["espacios"] if not e["es_circulacion"])

        _, conflictos = aplicar_edicion(geometria, [_cambio(recinto, x=0.0)])

        self.assertIn(("FUERA_DE_LIMITES", recinto["id"]), {(c["tipo"], c.get("espacio_id")) for c in conflictos})

    def test_fuera_del_rectangulo_construible_de_un_terreno_irregular(self) -> None:
        # 10 × 20 m with only 100 m²: the buildable rectangle is shallower than the setbacks allow.
        terreno = {**TERRENO_BASE, "area_total": 100.0}
        geometria = generar_geometria_2d(terreno, ESPACIOS_CASA[:3] + ESPACIOS_CASA[5:6], _preferencias())
        fondo_construible = geometria["terreno"]["origen_y"] + geometria["terreno"]["fondo_construible"]
        self.assertLess(fondo_construible, 19.0)
        recinto = next(e for e in geometria["espacios"] if not e["es_circulacion"])

        _, conflictos = aplicar_edicion(geometria, [_cambio(recinto, y=fondo_construible - recinto["alto"] + 0.5)])

        self.assertIn("FUERA_DE_LIMITES", {c["tipo"] for c in conflictos})

    def test_choque_con_un_estacionamiento(self) -> None:
        geometria = _geometria_casa(estacionamientos=1)
        bahia = geometria["estacionamientos_geom"][0]
        recinto = next(e for e in geometria["espacios"] if not e["es_circulacion"] and e["planta"] == 1)

        _, conflictos = aplicar_edicion(geometria, [_cambio(recinto, x=bahia["x"], y=bahia["y"])])

        self.assertIn("Estac. 1", {c.get("otro_nombre") for c in conflictos})

    def test_la_circulacion_queda_fija(self) -> None:
        geometria = _geometria_casa()
        vestibulo = next(e for e in geometria["espacios"] if e["id"] == "vestibulo-p1")

        _, conflictos = aplicar_edicion(geometria, [_cambio(vestibulo, ancho=vestibulo["ancho"] + 0.5)])

        self.assertEqual([c["tipo"] for c in conflictos], ["CIRCULACION_FIJA"])

    def test_recinto_aislado_queda_sin_acceso(self) -> None:
        geometria = _geometria_casa(ampliacion=True)
        libre = geometria["zona_ampliacion"]
        self.assertIsNotNone(libre)
        bano = min(
            (e for e in geometria["espacios"] if not e["es_circulacion"] and e["planta"] == 1),
            key=lambda e: e["ancho"] * e["alto"],
        )
        self.assertLess(bano["ancho"] + 0.4, libre["ancho"])
        self.assertLess(bano["alto"] + 0.4, libre["alto"])

        # In the middle of the free strip it touches nothing, so no door reaches it.
        _, conflictos = aplicar_edicion(geometria, [_cambio(
            bano,
            x=libre["x"] + (libre["ancho"] - bano["ancho"]) / 2,
            y=libre["y"] + (libre["alto"] - bano["alto"]) / 2,
        )])

        self.assertEqual([(c["tipo"], c["espacio_id"]) for c in conflictos], [("SIN_ACCESO", bano["id"])])

    def test_comparar_versiones(self) -> None:
        geometria = _geometria_casa()
        cambio, nueva = _edicion_valida(geometria)
        v1 = {"version_id": "a", "codigo_version": "v1.0", "geometria": geometria}
        v2 = {"version_id": "b", "codigo_version": "v1.1", "geometria": nueva}

        iguales = comparar_versiones_geometria(v1, v1)
        comparacion = comparar_versiones_geometria(v1, v2)

        self.assertEqual(iguales["recintos_modificados"], 0)
        self.assertEqual(iguales["diferencia_area_total"], 0)
        self.assertIn("mismos recintos", iguales["resumen"])
        self.assertEqual(comparacion["recintos_modificados"], 1)
        fila = next(c for c in comparacion["cambios"] if c["id"] == cambio["id"])
        original = next(e for e in geometria["espacios"] if e["id"] == cambio["id"])
        self.assertAlmostEqual(fila["area_v1"], original["ancho"] * original["alto"], delta=TOL)
        self.assertAlmostEqual(fila["area_v2"], cambio["ancho"] * cambio["alto"], delta=TOL)
        self.assertAlmostEqual(fila["delta_area"], fila["area_v2"] - fila["area_v1"], delta=TOL)
        self.assertAlmostEqual(fila["desplazamiento_m"], 0.15, delta=TOL)  # 30 cm off one side moves the center 15 cm
        self.assertAlmostEqual(comparacion["diferencia_area_total"], fila["delta_area"], delta=TOL)
        self.assertEqual(
            len(comparacion["cambios"]), len([e for e in geometria["espacios"] if not e["es_circulacion"]])
        )
        self.assertTrue(comparacion["resumen"].startswith("v1.1 frente a v1.0: 1 de"))
        self.assertIn(original["nombre"], comparacion["resumen"])


class TestUS06EdicionHTTP(_ServidorPropuestaHTTP):
    """US-06 over HTTP: edit, regenerate, restore and compare without losing history."""

    def setUp(self) -> None:
        super().setUp()
        self._preparar_proyecto()
        status, body = self._generar()
        self.assertEqual(status, 201, body)
        self.v1 = body["version"]

    def _ruta_version(self, version_id: str, accion: str) -> str:
        return f"/api/proyectos/{self.proyecto_id}/versiones/{version_id}/{accion}"

    def _editar(self, version_id: str, espacios: Any, cookie: str | None = None) -> tuple[int, dict[str, Any]]:
        status, body, _ = self._request(
            "POST", self._ruta_version(version_id, "editar"), {"espacios": espacios}, cookie or self.duena
        )
        return status, body

    def _restaurar(self, version_id: str, cookie: str | None = None) -> tuple[int, dict[str, Any]]:
        status, body, _ = self._request("POST", self._ruta_version(version_id, "restaurar"), cookie=cookie or self.duena)
        return status, body

    def _regenerar(self, cookie: str | None = None) -> tuple[int, dict[str, Any]]:
        status, body, _ = self._request("POST", f"{self.ruta}/regenerar", cookie=cookie or self.duena)
        return status, body

    def _historial(self) -> dict[str, tuple[str, bool]]:
        _, body, _ = self._request("GET", self.ruta, cookie=self.duena)
        return {v["codigo_version"]: (v["estado"], v["es_activa"]) for v in body["versiones"]}

    def test_editar_crea_v1_1_sin_tocar_v1_0(self) -> None:
        cambio, _ = _edicion_valida(self.v1["geometria"])

        status, body = self._editar(self.v1["version_id"], [cambio])

        self.assertEqual(status, 201, body)
        version = body["version"]
        self.assertEqual(version["codigo_version"], "v1.1")
        self.assertEqual(version["numero"], 2)
        self.assertTrue(version["es_activa"])
        geometria = version["geometria"]
        self.assertTrue(geometria["editado_manualmente"])
        self.assertEqual(geometria["version_origen"], "v1.0")
        editado = next(e for e in geometria["espacios"] if e["id"] == cambio["id"])
        self.assertEqual((editado["ancho"], editado["alto"]), (cambio["ancho"], cambio["alto"]))
        self.assertEqual(_no_alcanzables(geometria), [])
        self.assertAlmostEqual(version["area_obtenida"], geometria["balance_areas"]["total_obtenida"], delta=TOL)
        self.assertEqual(self._historial(), {"v1.1": ("BORRADOR", True), "v1.0": ("OBSOLETA", False)})
        _, consulta, _ = self._request("GET", self.ruta, cookie=self.duena)
        v1 = next(v for v in consulta["versiones"] if v["codigo_version"] == "v1.0")
        self.assertEqual(v1["geometria"], self.v1["geometria"])

    def test_ediciones_y_regeneracion_numeran_v1_1_v1_2_v2_0(self) -> None:
        cambio, _ = _edicion_valida(self.v1["geometria"])
        _, v11 = self._editar(self.v1["version_id"], [cambio])
        cambio, _ = _edicion_valida(v11["version"]["geometria"])
        status, v12 = self._editar(v11["version"]["version_id"], [cambio])
        self.assertEqual(status, 201, v12)

        status, v20 = self._regenerar()

        self.assertEqual(status, 201, v20)
        self.assertEqual(v12["version"]["codigo_version"], "v1.2")
        self.assertEqual(v12["version"]["geometria"]["version_origen"], "v1.1")
        self.assertEqual(v20["version"]["codigo_version"], "v2.0")
        self.assertEqual(v20["version"]["geometria"]["variante"], 1)  # the variant follows the major number
        self.assertIn("alternativa", v20["mensaje"])
        self.assertEqual(
            self._historial(),
            {
                "v2.0": ("BORRADOR", True), "v1.2": ("OBSOLETA", False),
                "v1.1": ("OBSOLETA", False), "v1.0": ("OBSOLETA", False),
            },
        )
        self.assertEqual(self._contar("versiones_layout"), 4)

    def test_colision_bloquea_el_guardado(self) -> None:
        a, b = [e for e in self.v1["geometria"]["espacios"] if not e["es_circulacion"]][:2]

        status, body = self._editar(self.v1["version_id"], [_cambio(a, x=b["x"], y=b["y"])])

        self.assertEqual(status, 422)
        self.assertIn("rojo", body["error"])
        self.assertIn("SOLAPE", {c["tipo"] for c in body["detalles"]["conflictos"]})
        self.assertEqual(self._contar("versiones_layout"), 1)
        self.assertEqual(self._historial(), {"v1.0": ("BORRADOR", True)})

    def test_fuera_del_terreno_bloquea_el_guardado(self) -> None:
        recinto = next(e for e in self.v1["geometria"]["espacios"] if not e["es_circulacion"])

        status, body = self._editar(self.v1["version_id"], [_cambio(recinto, y=-2.0)])

        self.assertEqual(status, 422)
        self.assertIn("FUERA_DE_LIMITES", {c["tipo"] for c in body["detalles"]["conflictos"]})
        self.assertEqual(self._contar("versiones_layout"), 1)

    def test_version_aceptada_es_de_solo_lectura(self) -> None:
        conn = sqlite3.connect(self.db_path)
        conn.execute("UPDATE versiones_layout SET estado = 'ACEPTADA' WHERE version_id = ?", (self.v1["version_id"],))
        conn.commit()
        conn.close()
        cambio, _ = _edicion_valida(self.v1["geometria"])

        status, body = self._editar(self.v1["version_id"], [cambio])

        self.assertEqual(status, 422)
        self.assertIn("solo lectura", body["error"])
        self.assertEqual(self._contar("versiones_layout"), 1)

    def test_datos_de_edicion_invalidos(self) -> None:
        recinto = next(e for e in self.v1["geometria"]["espacios"] if not e["es_circulacion"])
        for espacios in (
            [],
            "no es lista",
            [{**_cambio(recinto), "id": "no-existe"}],
            [{**_cambio(recinto), "x": "uno"}],
            [{**_cambio(recinto), "ancho": 0}],
            [{**_cambio(recinto), "planta": 2}],
            [_cambio(recinto), _cambio(recinto)],
        ):
            with self.subTest(espacios=espacios):
                status, _ = self._editar(self.v1["version_id"], espacios)
                self.assertEqual(status, 400)
        self.assertEqual(self._contar("versiones_layout"), 1)

    def test_restaurar_copia_una_version_anterior_como_activa(self) -> None:
        cambio, _ = _edicion_valida(self.v1["geometria"])
        _, v11 = self._editar(self.v1["version_id"], [cambio])
        self._regenerar()

        status, body = self._restaurar(v11["version"]["version_id"])

        self.assertEqual(status, 201, body)
        restaurada = body["version"]
        self.assertEqual(restaurada["codigo_version"], "v1.2")
        self.assertTrue(restaurada["es_activa"])
        self.assertEqual(restaurada["geometria"]["restaurada_desde"], "v1.1")
        self.assertEqual(restaurada["geometria"]["espacios"], v11["version"]["geometria"]["espacios"])
        self.assertEqual(restaurada["geometria"]["puertas"], v11["version"]["geometria"]["puertas"])
        self.assertEqual(
            self._historial(),
            {
                "v1.2": ("BORRADOR", True), "v2.0": ("OBSOLETA", False),
                "v1.1": ("OBSOLETA", False), "v1.0": ("OBSOLETA", False),
            },
        )

    def test_no_se_restaura_la_version_de_trabajo(self) -> None:
        status, body = self._restaurar(self.v1["version_id"])

        self.assertEqual(status, 422)
        self.assertIn("ya es la versión de trabajo", body["error"])
        self.assertEqual(self._contar("versiones_layout"), 1)

    def test_comparar_versiones(self) -> None:
        cambio, _ = _edicion_valida(self.v1["geometria"])
        _, v11 = self._editar(self.v1["version_id"], [cambio])
        v1_id, v11_id = self.v1["version_id"], v11["version"]["version_id"]

        status, body, _ = self._request("GET", f"{self.ruta}/comparar?v1={v1_id}&v2={v11_id}", cookie=self.arquitecto)

        self.assertEqual(status, 200, body)
        comparacion = body["comparacion"]
        self.assertEqual(comparacion["version_1"]["codigo_version"], "v1.0")
        self.assertEqual(comparacion["version_2"]["codigo_version"], "v1.1")
        self.assertEqual(comparacion["recintos_modificados"], 1)
        self.assertEqual([c["id"] for c in comparacion["cambios"] if abs(c["delta_area"]) > TOL], [cambio["id"]])

        status, _, _ = self._request("GET", f"{self.ruta}/comparar?v1={v1_id}", cookie=self.duena)
        self.assertEqual(status, 400)
        status, _, _ = self._request("GET", f"{self.ruta}/comparar?v1={v1_id}&v2=no-existe", cookie=self.duena)
        self.assertEqual(status, 404)

    def test_regenerar_sin_propuesta(self) -> None:
        status, body, _ = self._request("POST", "/api/proyectos", {"nombre": "Casa vacía"}, self.duena)
        ruta = f"/api/proyectos/{body['proyecto']['proyecto_id']}/propuesta/regenerar"

        status, body, _ = self._request("POST", ruta, cookie=self.duena)

        self.assertEqual(status, 422)
        self.assertIn("genere la primera", body["error"])

    def test_permisos(self) -> None:
        cambio, _ = _edicion_valida(self.v1["geometria"])
        version_id = self.v1["version_id"]
        for cookie, esperado in ((self.arquitecto, 403), (self.otro, 404)):
            with self.subTest(esperado=esperado):
                self.assertEqual(self._editar(version_id, [cambio], cookie)[0], esperado)
                self.assertEqual(self._restaurar(version_id, cookie)[0], esperado)
                self.assertEqual(self._regenerar(cookie)[0], esperado)
        status, _, _ = self._request("GET", f"{self.ruta}/comparar?v1={version_id}&v2={version_id}", cookie=self.otro)
        self.assertEqual(status, 404)
        status, _, _ = self._request("POST", self._ruta_version(version_id, "editar"), {"espacios": [cambio]})
        self.assertEqual(status, 401)
        self.assertEqual(self._contar("versiones_layout"), 1)

    def test_version_de_otro_proyecto_no_se_encuentra(self) -> None:
        status, body, _ = self._request("POST", "/api/proyectos", {"nombre": "Casa dos"}, self.duena)
        otro_proyecto = body["proyecto"]["proyecto_id"]
        cambio, _ = _edicion_valida(self.v1["geometria"])

        status, _, _ = self._request(
            "POST", f"/api/proyectos/{otro_proyecto}/versiones/{self.v1['version_id']}/editar",
            {"espacios": [cambio]}, self.duena,
        )

        self.assertEqual(status, 404)

    def test_metodos_y_cuerpos(self) -> None:
        version_id = self.v1["version_id"]
        for method, path in (
            ("GET", self._ruta_version(version_id, "editar")),
            ("PUT", self._ruta_version(version_id, "restaurar")),
            ("GET", f"{self.ruta}/regenerar"),
            ("POST", f"{self.ruta}/comparar"),
        ):
            with self.subTest(method=method, path=path):
                status, _, _ = self._request(method, path, cookie=self.duena)
                self.assertEqual(status, 405)
        status, _, _ = self._request("POST", self._ruta_version(version_id, "restaurar"), {"x": 1}, self.duena)
        self.assertEqual(status, 400)
        status, _, _ = self._request("POST", f"{self.ruta}/regenerar", {"x": 1}, self.duena)
        self.assertEqual(status, 400)


class TestValidacionAceptacion(unittest.TestCase):
    def test_detecta_solape_con_estacionamiento_en_geometria_guardada(self) -> None:
        geometria = _geometria_casa(estacionamientos=1)
        self.assertEqual(validar_distribucion(geometria, geometria["espacios"]), [])
        bahia = geometria["estacionamientos_geom"][0]
        recinto = next(e for e in geometria["espacios"] if not e["es_circulacion"] and e["planta"] == 1)
        recinto.update(x=bahia["x"], y=bahia["y"])
        conflictos = validar_distribucion(geometria, geometria["espacios"])
        self.assertTrue(any(c["tipo"] == "SOLAPE" and c.get("otro_nombre") == "Estac. 1" for c in conflictos))


class TestUS07AceptacionHTTP(_ServidorPropuestaHTTP):
    def setUp(self) -> None:
        super().setUp()
        self._preparar_proyecto()
        status, body = self._generar()
        self.assertEqual(status, 201, body)
        self.version = body["version"]
        self.proyecto = f"/api/proyectos/{self.proyecto_id}"
        self.ruta_version = f"{self.proyecto}/versiones/{self.version['version_id']}"

    def test_el_proyecto_eliminado_desaparece_de_revision_y_sus_rutas_responden_404(self) -> None:
        status, body, _ = self._request("POST", f"{self.ruta_version}/aceptar", {"confirmado": True}, self.duena)
        self.assertEqual(status, 200, body)
        _, otro, _ = self._request("POST", "/api/proyectos", {"nombre": "Casa activa"}, self.duena)
        otro_id = otro["proyecto"]["proyecto_id"]
        status, lista, _ = self._request("GET", "/api/proyectos", cookie=self.arquitecto)
        self.assertEqual(status, 200)
        estados = {p["proyecto_id"]: p["estado"] for p in lista["proyectos"]}
        self.assertEqual(estados[self.proyecto_id], "ACEPTADA_PENDIENTE_REVISION")

        status, body, _ = self._request("DELETE", self.proyecto, cookie=self.duena)
        self.assertEqual((status, body), (200, {"ok": True, "eliminado": True}))

        status, lista, _ = self._request("GET", "/api/proyectos", cookie=self.arquitecto)
        self.assertEqual(status, 200)
        self.assertEqual([p["proyecto_id"] for p in lista["proyectos"]], [otro_id])
        for path in (self.proyecto, f"{self.proyecto}/terreno", self.ruta):
            with self.subTest(path=path):
                self.assertEqual(self._request("GET", path, cookie=self.arquitecto)[0], 404)
        for tabla in ("propuestas", "versiones_layout", "terrenos", "espacios_requeridos", "preferencias_vivienda"):
            with self.subTest(tabla=tabla):
                self.assertEqual(self._contar(tabla), 0)
        self.assertEqual(self._contar("proyectos"), 1)

    def test_requiere_confirmacion_booleana_y_propietario(self) -> None:
        for payload, cookie, esperado in (
            ({}, self.duena, 400), ({"confirmado": False}, self.duena, 400),
            ({"confirmado": "true"}, self.duena, 400), ({"confirmado": 1}, self.duena, 400),
            ({"confirmado": True}, self.arquitecto, 403), ({"confirmado": True}, self.otro, 404),
            ({"confirmado": True}, None, 401),
        ):
            with self.subTest(payload=payload, esperado=esperado):
                status, _, _ = self._request("POST", f"{self.ruta_version}/aceptar", payload, cookie)
                self.assertEqual(status, esperado)
        _, body, _ = self._request("GET", self.ruta, cookie=self.duena)
        self.assertEqual(body["version_activa"]["estado"], "BORRADOR")

    def test_acepta_borrador_editado_y_congela_la_propuesta(self) -> None:
        cambio, _ = _edicion_valida(self.version["geometria"])
        status, body, _ = self._request("POST", f"{self.ruta_version}/editar", {"espacios": [cambio]}, self.duena)
        self.assertEqual(status, 201, body)
        borrador = body["version"]
        ruta = f"{self.proyecto}/versiones/{borrador['version_id']}"
        confirmacion = {"confirmado": True}
        self.assertEqual(self._request("POST", f"{self.ruta_version}/aceptar", confirmacion, self.duena)[0], 422)
        status, body, _ = self._request("POST", f"{ruta}/aceptar", confirmacion, self.duena)
        self.assertEqual(status, 200, body)
        self.assertEqual(body["estado_proyecto"], "ACEPTADA_PENDIENTE_REVISION")
        self.assertEqual(body["propuesta"]["estado"], body["estado_proyecto"])
        self.assertEqual(body["version"]["estado"], "ACEPTADA")
        self.assertEqual(body["version"]["geometria"], borrador["geometria"])
        _, proyecto, _ = self._request("GET", self.proyecto, cookie=self.arquitecto)
        self.assertEqual(proyecto["proyecto"]["estado"], body["estado_proyecto"])
        _, consulta, _ = self._request("GET", self.ruta, cookie=self.arquitecto)
        self.assertEqual(consulta["version_activa"], body["version"])
        for path, payload in (
            (f"{ruta}/aceptar", confirmacion), (f"{ruta}/editar", {"espacios": [cambio]}),
        ):
            with self.subTest(path=path):
                self.assertEqual(self._request("POST", path, payload, self.duena)[0], 422)

        status, restaurada, _ = self._request("POST", f"{ruta}/restaurar", cookie=self.duena)
        self.assertEqual(status, 201, restaurada)
        copia = restaurada["version"]
        self.assertEqual(copia["estado"], "BORRADOR")
        self.assertEqual(copia["geometria"]["restaurada_desde"], borrador["codigo_version"])
        cambio_copia, _ = _edicion_valida(copia["geometria"])
        ruta_copia = f"{self.proyecto}/versiones/{copia['version_id']}"
        status, editada, _ = self._request("POST", f"{ruta_copia}/editar", {"espacios": [cambio_copia]}, self.duena)
        self.assertEqual(status, 201, editada)
        self.assertEqual(self._request("POST", f"{ruta_copia}/aceptar", confirmacion, self.duena)[0], 422)
        status, alternativa, _ = self._request("POST", f"{self.ruta}/regenerar", cookie=self.duena)
        self.assertEqual(status, 201, alternativa)
        self.assertEqual(alternativa["propuesta"]["estado"], "ACEPTADA_PENDIENTE_REVISION")
        self.assertEqual(self._estado_proyecto(), "ACEPTADA_PENDIENTE_REVISION")
        _, consulta, _ = self._request("GET", self.ruta, cookie=self.arquitecto)
        self.assertEqual(consulta["version_activa"], body["version"])
        self.assertEqual(self._contar("versiones_layout"), 5)

    def test_requisitos_congelados_durante_revision(self) -> None:
        self.assertEqual(self._request("POST", f"{self.ruta_version}/aceptar", {"confirmado": True}, self.duena)[0], 200)
        _, espacios, _ = self._request("GET", f"{self.proyecto}/espacios", cookie=self.duena)
        espacio_id = espacios["espacios"][0]["espacio_id"]
        for metodo, path, payload in (
            ("PUT", "terreno", {**TERRENO_BASE, "orientacion": "SUR"}),
            ("POST", "espacios", {"tipo": "Cocina", "zona": "servicio", "cantidad": 1, "area_deseada": 12}),
            ("PUT", f"espacios/{espacio_id}", {"tipo": "Sala", "zona": "social", "cantidad": 1, "area_deseada": 21}),
            ("DELETE", f"espacios/{espacio_id}", None),
            ("PUT", "preferencias", {**_preferencias(), "estacionamientos": 2}),
        ):
            with self.subTest(path=path, metodo=metodo):
                estado, respuesta, _ = self._request(metodo, f"{self.proyecto}/{path}", payload, self.duena)
                self.assertEqual(estado, 422, respuesta)
        _, actuales, _ = self._request("GET", f"{self.proyecto}/espacios", cookie=self.duena)
        self.assertEqual(actuales, espacios)

    def test_rechaza_borradores_con_requisitos_desactualizados(self) -> None:
        for cambiar in (
            lambda: self._guardar_terreno({**TERRENO_BASE, "orientacion": "SUR"}),
            lambda: self._agregar_espacio("Lavandería", "servicio", 4),
            lambda: self._guardar_preferencias(estacionamientos=1),
        ):
            status, propuesta = self._generar()
            self.assertEqual(status, 201, propuesta)
            vid = propuesta["version"]["version_id"]
            cambiar()
            status, respuesta, _ = self._request("POST", f"{self.proyecto}/versiones/{vid}/aceptar", {"confirmado": True}, self.duena)
            self.assertEqual(status, 422, respuesta)
            self.assertIn("requisitos", respuesta["error"])
        status, propuesta = self._generar()
        self.assertEqual(status, 201, propuesta)
        vid = propuesta["version"]["version_id"]
        self.assertEqual(self._request("POST", f"{self.proyecto}/versiones/{vid}/aceptar", {"confirmado": True}, self.duena)[0], 200)

    def test_rechaza_conflictos_y_revierte_si_falla_la_actualizacion_del_proyecto(self) -> None:
        ruta = f"{self.ruta_version}/aceptar"
        confirmacion = {"confirmado": True}
        choque = {"tipo": "SOLAPE", "mensaje": "Dos recintos se solapan."}
        with mock.patch.object(propuesta_controller, "validar_distribucion", return_value=[choque]):
            status, body, _ = self._request("POST", ruta, confirmacion, self.duena)
        self.assertEqual(status, 422, body)
        self.assertEqual(body["detalles"]["conflictos"], [choque])

        controller = self.server.context.propuesta_controller
        usuario = UsuarioDAO(self.server.context.conexion_bd).obtener_por_correo("ana@example.com")
        with mock.patch.object(controller._proyecto_dao, "actualizar_estado", side_effect=RuntimeError):
            with self.assertRaises(RuntimeError):
                controller.aceptar_propuesta(self.proyecto_id, self.version["version_id"], usuario, True)
        _, consulta, _ = self._request("GET", self.ruta, cookie=self.duena)
        self.assertEqual(consulta["version_activa"]["estado"], "BORRADOR")
        self.assertEqual(consulta["propuesta"]["estado"], "BORRADOR")
        _, proyecto, _ = self._request("GET", self.proyecto, cookie=self.duena)
        self.assertEqual(proyecto["proyecto"]["estado"], "CON_PROPUESTA")
        self.assertEqual(self._request("POST", ruta, confirmacion, self.duena)[0], 200)


class TestDatosDemo(unittest.TestCase):
    def test_reiniciar_con_seed_demo_no_recrea_proyecto_eliminado(self) -> None:
        with tempfile.TemporaryDirectory() as directorio:
            ruta = Path(directorio) / "artemus.sqlite3"
            secreto = "us05-demo-test-secret-with-at-least-32-bytes"
            ctx = crear_aplicacion(ruta, jwt_secret=secreto)
            try:
                poblar_datos_demo(ctx)
                usuario = UsuarioDAO(ctx.conexion_bd).obtener_por_correo("propietario@artemus.app")
                proyecto, = ctx.proyecto_controller.listar_proyectos(usuario)["proyectos"]
                ctx.proyecto_controller.eliminar_proyecto(proyecto["proyecto_id"], usuario)
            finally:
                ctx.cerrar()

            ctx = crear_aplicacion(ruta, jwt_secret=secreto)
            try:
                poblar_datos_demo(ctx)
                arquitecto = UsuarioDAO(ctx.conexion_bd).obtener_por_correo("arquitecto@artemus.app")
                self.assertEqual(ctx.proyecto_controller.listar_proyectos(arquitecto)["proyectos"], [])
            finally:
                ctx.cerrar()

    def test_proyecto_demo_con_v1_es_idempotente(self) -> None:
        ctx = crear_aplicacion(":memory:", jwt_secret="us05-demo-test-secret-with-at-least-32-bytes")
        self.addCleanup(ctx.cerrar)

        poblar_datos_demo(ctx)
        poblar_datos_demo(ctx)

        usuario = UsuarioDAO(ctx.conexion_bd).obtener_por_correo("propietario@artemus.app")
        proyectos = ctx.proyecto_controller.listar_proyectos(usuario)["proyectos"]
        self.assertEqual([p["nombre"] for p in proyectos], [PROYECTO_DEMO])
        self.assertEqual(proyectos[0]["estado"], "CON_PROPUESTA")
        respuesta = ctx.frm_generador_layout.listar_versiones(usuario, proyectos[0]["proyecto_id"])
        self.assertEqual([v["codigo_version"] for v in respuesta["versiones"]], ["v1.0"])
        geometria = respuesta["version_activa"]["geometria"]
        self.assertEqual(geometria["terreno"]["frente"], 12.0)
        self.assertEqual(geometria["estilo"], "Contemporáneo")
        self.assertEqual(geometria["factor_escala"], 1.0)
        self.assertEqual(respuesta["pendientes"], [])


if __name__ == "__main__":
    unittest.main()
