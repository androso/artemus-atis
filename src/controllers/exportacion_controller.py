"""Controlador de exportación profesional a PDF y DXF (US-08).

Genera archivos PDF 1.4 válidos (carátula, cuadro resumen y plano 2D acotado con
escala gráfica) y archivos AutoCAD ASCII DXF (capas MUROS, PUERTAS, VENTANAS,
TEXTOS y COTAS en escala métrica 1:1) sin dependencias externas.
"""

from __future__ import annotations

import math
import os
import re
import unicodedata
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from src.models.conexion import ConexionBD
from src.models.espacio_dao import EspacioDAO
from src.models.exportacion_dao import ExportacionDAO
from src.models.preferencias_dao import PreferenciasDAO
from src.models.propuesta_dao import PropuestaDAO
from src.models.proyecto_dao import ProyectoDAO
from src.models.revision_dao import RevisionDAO
from src.models.terreno_dao import TerrenoDAO
from src.models.version_layout_dao import VersionLayoutDAO

from .exceptions import ErrorNegocio, ErrorNoEncontrado, ErrorValidacion

CAPAS_DXF = [
    ("MUROS", 7, "CONTINUOUS"),
    ("PUERTAS", 2, "CONTINUOUS"),
    ("VENTANAS", 4, "CONTINUOUS"),
    ("TEXTOS", 3, "CONTINUOUS"),
    ("COTAS", 1, "CONTINUOUS"),
]


def _slugify(texto: str) -> str:
    norm = unicodedata.normalize("NFKD", texto or "Proyecto").encode("ascii", "ignore").decode("ascii")
    limpio = re.sub(r"[^A-Za-z0-9]+", "_", norm).strip("_")
    return limpio or "Proyecto"


def _pdf_escape(texto: str) -> bytes:
    """Codifica texto en WinAnsi (cp1252) escapando caracteres especiales PDF."""
    raw = texto.encode("cp1252", errors="replace")
    out = bytearray()
    for b in raw:
        if b in (ord("\\"), ord("("), ord(")")):
            out.append(ord("\\"))
        out.append(b)
    return bytes(out)


class _PDFBuilder:
    """Generador ligero y estándar de documentos PDF 1.4 multipágina."""

    def __init__(self, width: float = 595.0, height: float = 842.0) -> None:
        self.width = width
        self.height = height
        self._pages: list[bytearray] = []

    def new_page(self) -> bytearray:
        buf = bytearray()
        self._pages.append(buf)
        return buf

    @staticmethod
    def text(
        buf: bytearray,
        x: float,
        y: float,
        texto: str,
        size: float = 10.0,
        bold: bool = False,
        color: tuple[float, float, float] = (0.1, 0.14, 0.2),
    ) -> None:
        font = "F2" if bold else "F1"
        r, g, b = color
        buf.extend(f"BT {r:.3f} {g:.3f} {b:.3f} rg /{font} {size:.1f} Tf {x:.2f} {y:.2f} Td (".encode("ascii"))
        buf.extend(_pdf_escape(texto))
        buf.extend(b") Tj ET\n")

    @staticmethod
    def rect(
        buf: bytearray,
        x: float,
        y: float,
        w: float,
        h: float,
        stroke: tuple[float, float, float] | None = (0.15, 0.2, 0.28),
        fill: tuple[float, float, float] | None = None,
        line_width: float = 1.0,
        dashed: bool = False,
    ) -> None:
        buf.extend(b"q\n")
        buf.extend(f"{line_width:.2f} w\n".encode("ascii"))
        if dashed:
            buf.extend(b"[4 3] 0 d\n")
        if fill:
            buf.extend(f"{fill[0]:.3f} {fill[1]:.3f} {fill[2]:.3f} rg\n".encode("ascii"))
        if stroke:
            buf.extend(f"{stroke[0]:.3f} {stroke[1]:.3f} {stroke[2]:.3f} RG\n".encode("ascii"))
        buf.extend(f"{x:.2f} {y:.2f} {w:.2f} {h:.2f} re ".encode("ascii"))
        if fill and stroke:
            buf.extend(b"B\n")
        elif fill:
            buf.extend(b"f\n")
        else:
            buf.extend(b"S\n")
        buf.extend(b"Q\n")

    @staticmethod
    def line(
        buf: bytearray,
        x1: float,
        y1: float,
        x2: float,
        y2: float,
        color: tuple[float, float, float] = (0.15, 0.2, 0.28),
        line_width: float = 1.0,
        dashed: bool = False,
    ) -> None:
        buf.extend(b"q\n")
        buf.extend(f"{line_width:.2f} w {color[0]:.3f} {color[1]:.3f} {color[2]:.3f} RG\n".encode("ascii"))
        if dashed:
            buf.extend(b"[4 3] 0 d\n")
        buf.extend(f"{x1:.2f} {y1:.2f} m {x2:.2f} {y2:.2f} l S\n".encode("ascii"))
        buf.extend(b"Q\n")

    def build(self) -> bytes:
        objects: list[bytes] = []

        # Obj 1: Catalog
        # Obj 2: Pages
        # Obj 3: Font Helvetica
        # Obj 4: Font Helvetica-Bold
        page_count = len(self._pages)
        page_obj_ids = [5 + i * 2 for i in range(page_count)]
        kids_str = " ".join(f"{pid} 0 R" for pid in page_obj_ids)

        objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
        objects.append(f"<< /Type /Pages /Kids [{kids_str}] /Count {page_count} >>".encode("ascii"))
        objects.append(
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
        )
        objects.append(
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
        )

        for idx, stream_data in enumerate(self._pages):
            page_id = 5 + idx * 2
            content_id = page_id + 1
            page_dict = (
                f"<< /Type /Page /Parent 2 0 R "
                f"/MediaBox [0 0 {self.width:.0f} {self.height:.0f}] "
                f"/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> "
                f"/Contents {content_id} 0 R >>"
            ).encode("ascii")
            stream_bytes = bytes(stream_data)
            content_obj = (
                f"<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
                + stream_bytes
                + b"endstream"
            )
            objects.append(page_dict)
            objects.append(content_obj)

        out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets: list[int] = [0]
        for idx, obj in enumerate(objects, start=1):
            offsets.append(len(out))
            out.extend(f"{idx} 0 obj\n".encode("ascii"))
            out.extend(obj)
            out.extend(b"\nendobj\n")

        xref_offset = len(out)
        out.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
        out.extend(b"0000000000 65535 f \n")
        for off in offsets[1:]:
            out.extend(f"{off:010d} 00000 n \n".encode("ascii"))

        out.extend(
            f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
            f"startxref\n{xref_offset}\n%%EOF\n".encode("ascii")
        )
        return bytes(out)


class ExportacionController:
    """Exporta versiones aceptadas a PDF técnico y DXF CAD normalizado (US-08)."""

    def __init__(self, conexion_bd: ConexionBD, directorio_exportacion: str = "exports") -> None:
        self._bd = conexion_bd
        self._directorio = Path(directorio_exportacion)
        self._proyecto_dao = ProyectoDAO(conexion_bd)
        self._terreno_dao = TerrenoDAO(conexion_bd)
        self._espacio_dao = EspacioDAO(conexion_bd)
        self._preferencias_dao = PreferenciasDAO(conexion_bd)
        self._propuesta_dao = PropuestaDAO(conexion_bd)
        self._version_dao = VersionLayoutDAO(conexion_bd)
        self._exportacion_dao = ExportacionDAO(conexion_bd)
        self._revision_dao = RevisionDAO(conexion_bd)

    @staticmethod
    def generar_nombre_archivo(nombre_proyecto: str, numero_version: int, formato: str) -> str:
        slug = _slugify(nombre_proyecto)
        fecha = datetime.now(timezone.utc).strftime("%Y%m%d")
        ext = formato.lower()
        return f"{slug}_v{numero_version}_{fecha}.{ext}"

    def _construir_pdf(
        self,
        proyecto: dict[str, Any],
        terreno: dict[str, Any],
        espacios_req: list[dict[str, Any]],
        preferencias: dict[str, Any],
        version: dict[str, Any],
    ) -> bytes:
        pdf = _PDFBuilder(width=595.0, height=842.0)

        # === Página 1: Carátula + Cuadro Resumen de Requerimientos ===
        p1 = pdf.new_page()
        pdf.rect(p1, 36, 750, 523, 56, stroke=None, fill=(0.09, 0.17, 0.29))
        pdf.text(p1, 52, 782, "ARTEMUS APP - DOCUMENTACION TECNICA DE PROPUESTA 2D", size=14, bold=True, color=(1, 1, 1))
        pdf.text(p1, 52, 763, "Sistema de Distribucion Arquitectonica Residencial | UNIVO ATIS", size=9.5, color=(0.82, 0.88, 0.96))

        # Carátula / Metadatos del proyecto
        pdf.rect(p1, 36, 616, 523, 118, stroke=(0.75, 0.8, 0.86), fill=(0.97, 0.98, 0.99))
        pdf.text(p1, 48, 714, f"Proyecto: {proyecto['nombre']}", size=13, bold=True)
        pdf.text(p1, 48, 694, f"Propietario: {proyecto.get('propietario_nombre', 'N/D')} ({proyecto.get('propietario_correo', '')})", size=10)
        pdf.text(p1, 48, 676, f"Version aceptada: Layout v{version['numero']}.0   |   Estado: {version['estado']}", size=10, bold=True)
        fecha_legible = version["fecha_generacion"][:19].replace("T", " ") + " UTC"
        pdf.text(p1, 48, 658, f"Fecha de generacion: {fecha_legible}", size=9.5)
        desc = (proyecto.get("descripcion") or "Propuesta arquitectonica conceptual residencial 2D.")[:95]
        pdf.text(p1, 48, 636, f"Descripcion: {desc}", size=9.5, color=(0.3, 0.35, 0.42))

        # Bloque Terreno y Preferencias
        pdf.text(p1, 36, 592, "1. Especificaciones del Terreno y Preferencias", size=11.5, bold=True)
        pdf.line(p1, 36, 586, 559, 586, color=(0.2, 0.35, 0.55), line_width=1.2)

        geom = version["geometria"]
        terr_g = geom["terreno"]
        datos_terr = [
            f"Frente: {terreno['frente']:.2f} m",
            f"Fondo: {terreno['fondo']:.2f} m",
            f"Area total declarada: {terreno['area_total']:.2f} m²",
            f"Retiro perimetral: {terreno['retiro']:.2f} m",
            f"Area construible/planta: {terr_g['area_construible_planta']:.2f} m²",
            f"Orientacion frontal: {terreno['orientacion']}",
        ]
        datos_pref = [
            f"Estilo arquitectonico: {preferencias['estilo']}",
            f"Numero de plantas: {preferencias['numero_plantas']}",
            f"Estacionamientos: {preferencias['estacionamientos']} plaza(s)",
            f"Prevision de ampliacion: {'Si' if preferencias['ampliacion'] else 'No'}",
            f"Area solicitada total: {version['area_solicitada']:.2f} m²",
            f"Area obtenida habitable: {version['area_obtenida']:.2f} m²",
        ]
        y_row = 566
        for left_txt, right_txt in zip(datos_terr, datos_pref):
            pdf.text(p1, 44, y_row, left_txt, size=9.5)
            pdf.text(p1, 305, y_row, right_txt, size=9.5)
            y_row -= 17

        # Cuadro resumen de requerimientos y balance
        pdf.text(p1, 36, 446, "2. Cuadro Resumen de Requerimientos y Balance de Areas", size=11.5, bold=True)
        pdf.line(p1, 36, 440, 559, 440, color=(0.2, 0.35, 0.55), line_width=1.2)

        y_tbl = 420
        pdf.rect(p1, 36, y_tbl - 4, 523, 20, stroke=None, fill=(0.91, 0.94, 0.98))
        pdf.text(p1, 44, y_tbl + 2, "Espacio / Recinto", size=9, bold=True)
        pdf.text(p1, 225, y_tbl + 2, "Zona", size=9, bold=True)
        pdf.text(p1, 290, y_tbl + 2, "Planta", size=9, bold=True)
        pdf.text(p1, 350, y_tbl + 2, "Solicitada (m²)", size=9, bold=True)
        pdf.text(p1, 435, y_tbl + 2, "Obtenida (m²)", size=9, bold=True)
        pdf.text(p1, 512, y_tbl + 2, "Dif.", size=9, bold=True)

        y_tbl -= 20
        balance = geom.get("balance_areas", {})
        filas_balance = balance.get("detalle", [])
        pagina_tabla = p1
        for idx_f, fila in enumerate(filas_balance):
            if y_tbl < 95:
                pagina_tabla = pdf.new_page()
                pdf.rect(pagina_tabla, 36, 774, 523, 38, stroke=None, fill=(0.09, 0.17, 0.29))
                pdf.text(pagina_tabla, 48, 790, "2. Cuadro Resumen de Requerimientos (continuacion)", size=11, bold=True, color=(1, 1, 1))
                y_tbl = 742
                pdf.rect(pagina_tabla, 36, y_tbl - 4, 523, 20, stroke=None, fill=(0.91, 0.94, 0.98))
                pdf.text(pagina_tabla, 44, y_tbl + 2, "Espacio / Recinto", size=9, bold=True)
                pdf.text(pagina_tabla, 225, y_tbl + 2, "Zona", size=9, bold=True)
                pdf.text(pagina_tabla, 290, y_tbl + 2, "Planta", size=9, bold=True)
                pdf.text(pagina_tabla, 350, y_tbl + 2, "Solicitada (m²)", size=9, bold=True)
                pdf.text(pagina_tabla, 435, y_tbl + 2, "Obtenida (m²)", size=9, bold=True)
                pdf.text(pagina_tabla, 512, y_tbl + 2, "Dif.", size=9, bold=True)
                y_tbl -= 20

            pdf.line(pagina_tabla, 36, y_tbl - 4, 559, y_tbl - 4, color=(0.86, 0.89, 0.92), line_width=0.5)
            pdf.text(pagina_tabla, 44, y_tbl, str(fila["nombre"])[:32], size=8.8)
            pdf.text(pagina_tabla, 225, y_tbl, str(fila["zona"]).capitalize(), size=8.8)
            pdf.text(pagina_tabla, 300, y_tbl, f"P{fila['planta']}", size=8.8)
            pdf.text(pagina_tabla, 365, y_tbl, f"{fila['area_solicitada']:.2f}", size=8.8)
            pdf.text(pagina_tabla, 448, y_tbl, f"{fila['area_obtenida']:.2f}", size=8.8)
            dif = fila["diferencia"]
            signo = "+" if dif >= 0 else ""
            pdf.text(pagina_tabla, 510, y_tbl, f"{signo}{dif:.2f}", size=8.8)
            y_tbl -= 17

        pdf.rect(pagina_tabla, 36, y_tbl - 6, 523, 20, stroke=(0.2, 0.35, 0.55), fill=(0.95, 0.97, 1.0))
        pdf.text(pagina_tabla, 44, y_tbl, "TOTALES HABITABLES", size=9, bold=True)
        pdf.text(pagina_tabla, 365, y_tbl, f"{balance.get('total_solicitada', 0.0):.2f} m²", size=9, bold=True)
        pdf.text(pagina_tabla, 448, y_tbl, f"{balance.get('total_obtenida', 0.0):.2f} m²", size=9, bold=True)
        pdf.text(pagina_tabla, 510, y_tbl, f"{balance.get('diferencia_total', 0.0):+.2f}", size=9, bold=True)

        # Bloque opcional de dictamen de revisión técnica si existe
        revisiones = self._revision_dao.listar_por_proyecto(proyecto["id"])
        if revisiones and y_tbl > 110:
            rev = revisiones[0]
            y_rev = y_tbl - 32
            pdf.rect(pagina_tabla, 36, y_rev - 30, 523, 44, stroke=(0.6, 0.72, 0.85), fill=(0.96, 0.98, 1.0))
            pdf.text(
                pagina_tabla,
                44,
                y_rev + 1,
                f"Revision Tecnica ({rev['arquitecto_nombre']} | {rev['fecha_revision'][:16].replace('T', ' ')}): {rev['decision']}",
                size=8.8,
                bold=True,
            )
            obs = (rev.get("comentarios_tecnicos") or "Sin observaciones adicionales.")[:98]
            pdf.text(pagina_tabla, 44, y_rev - 15, f"Observaciones: {obs}", size=8.2, color=(0.25, 0.3, 0.38))

        pdf.text(
            pagina_tabla,
            36,
            40,
            "Documento generado automaticamente por Artemus App. Escala y acotaciones en los planos siguientes.",
            size=8,
            color=(0.45, 0.5, 0.56),
        )

        # === Páginas 2+: Plano 2D Acotado por Planta ===
        frente = float(terreno["frente"])
        fondo = float(terreno["fondo"])
        retiro = float(terreno["retiro"])
        num_plantas = int(geom.get("numero_plantas", 1))

        colores_zona = {
            "social": (0.99, 0.95, 0.86),
            "privada": (0.91, 0.94, 0.99),
            "servicio": (0.89, 0.97, 0.95),
            "circulacion": (0.94, 0.94, 0.95),
        }

        for planta in range(1, num_plantas + 1):
            pg = pdf.new_page()
            pdf.rect(pg, 36, 774, 523, 38, stroke=None, fill=(0.09, 0.17, 0.29))
            pdf.text(
                pg,
                48,
                792,
                f"PLANO ARQUITECTONICO CONCEPTUAL 2D - PLANTA {planta} DE {num_plantas}",
                size=12,
                bold=True,
                color=(1, 1, 1),
            )
            pdf.text(
                pg,
                48,
                779,
                f"Proyecto: {proyecto['nombre']}  |  Layout v{version['numero']}.0  |  Orientacion frontal: {terreno['orientacion']}",
                size=8.5,
                color=(0.82, 0.88, 0.96),
            )

            # Área de dibujo disponible en puntos PDF (1 pt = 1/72 pulgada = 0.352778 mm)
            draw_x, draw_y, draw_w, draw_h = 75.0, 165.0, 445.0, 540.0
            escala_pts_por_m = min(draw_w / max(frente, 1.0), draw_h / max(fondo, 1.0))
            # Calcular escala arquitectónica aproximada (1:N)
            escala_denom = max(10, int(round((1000.0 / 0.352778) / escala_pts_por_m)))

            plan_w = frente * escala_pts_por_m
            plan_h = fondo * escala_pts_por_m
            ox = draw_x + (draw_w - plan_w) / 2.0
            oy = draw_y + (draw_h - plan_h) / 2.0

            def to_pdf_xy(mx: float, my: float) -> tuple[float, float]:
                # Invertir eje Y para que y=0 sea el frente superior del terreno
                return ox + mx * escala_pts_por_m, oy + (fondo - my) * escala_pts_por_m

            # Perímetro del terreno
            pdf.rect(pg, ox, oy, plan_w, plan_h, stroke=(0.1, 0.15, 0.22), fill=(0.99, 0.99, 0.99), line_width=1.6)

            # Línea de retiro (discontinua)
            if retiro > 0:
                rx, ry_top = to_pdf_xy(retiro, retiro)
                rw = (frente - 2 * retiro) * escala_pts_por_m
                rh = (fondo - 2 * retiro) * escala_pts_por_m
                pdf.rect(pg, rx, ry_top - rh, rw, rh, stroke=(0.55, 0.62, 0.72), fill=None, line_width=0.7, dashed=True)

            # Zona de ampliación futura y estacionamientos en planta 1
            if planta == 1:
                za = geom.get("zona_ampliacion")
                if za:
                    ax, ay_top = to_pdf_xy(float(za["x"]), float(za["y"]))
                    aw = float(za["ancho"]) * escala_pts_por_m
                    ah = float(za["alto"]) * escala_pts_por_m
                    pdf.rect(pg, ax, ay_top - ah, aw, ah, stroke=(0.15, 0.55, 0.35), fill=(0.94, 0.99, 0.95), line_width=0.9, dashed=True)
                    pdf.text(pg, ax + 4, ay_top - ah / 2.0, f"Ampliacion Futura ({za['area']:.1f} m²)", size=6.8, color=(0.12, 0.45, 0.28))
                for bay in geom.get("estacionamientos_geom", []):
                    bx_p, by_top = to_pdf_xy(float(bay["x"]), float(bay["y"]))
                    bw_p = float(bay["ancho"]) * escala_pts_por_m
                    bh_p = float(bay["alto"]) * escala_pts_por_m
                    pdf.rect(pg, bx_p, by_top - bh_p, bw_p, bh_p, stroke=(0.4, 0.48, 0.58), fill=(0.95, 0.96, 0.98), line_width=0.8, dashed=True)
                    pdf.text(pg, bx_p + 3, by_top - bh_p / 2.0, bay["etiqueta"], size=6.5, color=(0.35, 0.42, 0.5))

            # Espacios de esta planta
            espacios_planta = [e for e in geom["espacios"] if int(e.get("planta", 1)) == planta]
            for esp in espacios_planta:
                ex, ey_top = to_pdf_xy(float(esp["x"]), float(esp["y"]))
                ew = float(esp["ancho"]) * escala_pts_por_m
                eh = float(esp["alto"]) * escala_pts_por_m
                fill_c = colores_zona.get(esp["zona"], (0.95, 0.95, 0.95))
                pdf.rect(pg, ex, ey_top - eh, ew, eh, stroke=(0.08, 0.12, 0.18), fill=fill_c, line_width=1.4)

                # Etiquetas centradas (nombre + dimensiones + área)
                cx = ex + ew / 2.0
                cy = ey_top - eh / 2.0
                nombre_corto = esp["nombre"][:22]
                dims_txt = f"{esp['ancho']:.1f}x{esp['alto']:.1f}m ({esp['area_obtenida']:.1f} m²)"
                pdf.text(pg, max(ex + 3, cx - len(nombre_corto) * 2.3), cy + 3, nombre_corto, size=7.8, bold=True)
                if eh >= 26:
                    pdf.text(pg, max(ex + 3, cx - len(dims_txt) * 1.9), cy - 8, dims_txt, size=6.8, color=(0.28, 0.34, 0.42))

            # Puertas
            for pt in geom.get("puertas", []):
                if int(pt.get("planta", 1)) != planta:
                    continue
                px, py = to_pdf_xy(float(pt["x"]), float(pt["y"]))
                pw = float(pt["ancho"]) * escala_pts_por_m
                if pt["orientacion"] == "horizontal":
                    pdf.line(pg, px, py, px + pw, py, color=(0.82, 0.45, 0.05), line_width=2.4)
                else:
                    pdf.line(pg, px, py, px, py - pw, color=(0.82, 0.45, 0.05), line_width=2.4)

            # Ventanas
            for vn in geom.get("ventanas", []):
                if int(vn.get("planta", 1)) != planta:
                    continue
                vx, vy = to_pdf_xy(float(vn["x"]), float(vn["y"]))
                vw = float(vn["ancho"]) * escala_pts_por_m
                if vn["orientacion"] == "horizontal":
                    pdf.line(pg, vx, vy + 1.2, vx + vw, vy + 1.2, color=(0.05, 0.55, 0.72), line_width=1.8)
                    pdf.line(pg, vx, vy - 1.2, vx + vw, vy - 1.2, color=(0.05, 0.55, 0.72), line_width=1.8)
                else:
                    pdf.line(pg, vx - 1.2, vy, vx - 1.2, vy - vw, color=(0.05, 0.55, 0.72), line_width=1.8)
                    pdf.line(pg, vx + 1.2, vy, vx + 1.2, vy - vw, color=(0.05, 0.55, 0.72), line_width=1.8)

            # Cotas exteriores (Frente superior y Fondo izquierdo)
            cota_y = oy + plan_h + 18
            pdf.line(pg, ox, cota_y, ox + plan_w, cota_y, color=(0.75, 0.15, 0.15), line_width=0.9)
            pdf.line(pg, ox, cota_y - 5, ox, cota_y + 5, color=(0.75, 0.15, 0.15), line_width=0.9)
            pdf.line(pg, ox + plan_w, cota_y - 5, ox + plan_w, cota_y + 5, color=(0.75, 0.15, 0.15), line_width=0.9)
            pdf.text(pg, ox + plan_w / 2.0 - 28, cota_y + 6, f"FRENTE: {frente:.2f} m", size=8.5, bold=True, color=(0.75, 0.15, 0.15))

            cota_x = ox - 18
            pdf.line(pg, cota_x, oy, cota_x, oy + plan_h, color=(0.75, 0.15, 0.15), line_width=0.9)
            pdf.line(pg, cota_x - 5, oy, cota_x + 5, oy, color=(0.75, 0.15, 0.15), line_width=0.9)
            pdf.line(pg, cota_x - 5, oy + plan_h, cota_x + 5, oy + plan_h, color=(0.75, 0.15, 0.15), line_width=0.9)
            pdf.text(pg, 36, oy + plan_h / 2.0, f"{fondo:.1f}m", size=8.2, bold=True, color=(0.75, 0.15, 0.15))

            # Escala gráfica legible en el pie de plano
            pdf.rect(pg, 36, 48, 523, 86, stroke=(0.75, 0.8, 0.86), fill=(0.97, 0.98, 0.99))
            pdf.text(pg, 48, 114, f"ESCALA GRAFICA (Aprox. 1:{escala_denom} | Unidades: metros)", size=9, bold=True)

            barra_metros = 5 if frente >= 8 else 2
            barra_pts = barra_metros * escala_pts_por_m
            bx, by = 48.0, 82.0
            segmentos = barra_metros
            seg_pts = barra_pts / segmentos
            for s in range(segmentos):
                fill_s = (0.1, 0.15, 0.22) if s % 2 == 0 else (1.0, 1.0, 1.0)
                pdf.rect(pg, bx + s * seg_pts, by, seg_pts, 8, stroke=(0.1, 0.15, 0.22), fill=fill_s, line_width=0.8)
                pdf.text(pg, bx + s * seg_pts - 2, by - 11, f"{s}m", size=7.5)
            pdf.text(pg, bx + barra_pts - 4, by - 11, f"{barra_metros}m", size=7.5, bold=True)

            # Indicador Norte y leyenda de capas
            pdf.text(pg, 345, 114, f"Frente orientado al: {terreno['orientacion']}", size=9, bold=True)
            pdf.text(pg, 345, 97, f"Retiro perimetral: {retiro:.2f} m (linea punteada)", size=8.2)
            pdf.text(pg, 345, 81, "Amarillo: Social | Azul: Privada | Verde: Servicio", size=8.0, color=(0.3, 0.35, 0.42))
            pdf.text(pg, 345, 65, "Naranja: Puertas | Cian: Ventanas | Rojo: Cotas", size=8.0, color=(0.3, 0.35, 0.42))

        return pdf.build()

    def _construir_dxf(
        self,
        terreno: dict[str, Any],
        version: dict[str, Any],
    ) -> str:
        """Genera un archivo AutoCAD ASCII DXF R12 (AC1009) en escala métrica 1:1 con capas normalizadas."""
        geom = version["geometria"]
        frente = float(terreno["frente"])
        fondo = float(terreno["fondo"])
        retiro = float(terreno["retiro"])
        num_plantas = int(geom.get("numero_plantas", 1))

        lines: list[str] = []

        def emit(code: int, value: Any) -> None:
            lines.append(str(code))
            lines.append(str(value))

        # HEADER
        emit(0, "SECTION")
        emit(2, "HEADER")
        emit(9, "$ACADVER")
        emit(1, "AC1009")
        emit(9, "$INSUNITS")
        emit(70, 6)  # 6 = Metros (escala 1:1)
        emit(0, "ENDSEC")

        # TABLES (LTYPE + LAYER)
        emit(0, "SECTION")
        emit(2, "TABLES")

        emit(0, "TABLE")
        emit(2, "LTYPE")
        emit(70, 2)
        for lt_name, lt_desc in [("CONTINUOUS", "Solid line"), ("DASHED", "Dashed __ __")]:
            emit(0, "LTYPE")
            emit(2, lt_name)
            emit(70, 0)
            emit(3, lt_desc)
            emit(72, 65)
            emit(73, 0)
            emit(40, 0.0)
        emit(0, "ENDTAB")

        emit(0, "TABLE")
        emit(2, "LAYER")
        emit(70, len(CAPAS_DXF))
        for capa, color_aci, ltype in CAPAS_DXF:
            emit(0, "LAYER")
            emit(2, capa)
            emit(70, 0)
            emit(62, color_aci)
            emit(6, ltype)
        emit(0, "ENDTAB")
        emit(0, "ENDSEC")

        # ENTITIES
        emit(0, "SECTION")
        emit(2, "ENTITIES")

        def dxf_line(capa: str, x1: float, y1: float, x2: float, y2: float) -> None:
            emit(0, "LINE")
            emit(8, capa)
            emit(10, f"{x1:.4f}")
            emit(20, f"{y1:.4f}")
            emit(30, "0.0")
            emit(11, f"{x2:.4f}")
            emit(21, f"{y2:.4f}")
            emit(31, "0.0")

        def dxf_rect(capa: str, x: float, y: float, w: float, h: float) -> None:
            dxf_line(capa, x, y, x + w, y)
            dxf_line(capa, x + w, y, x + w, y + h)
            dxf_line(capa, x + w, y + h, x, y + h)
            dxf_line(capa, x, y + h, x, y)

        def dxf_text(capa: str, x: float, y: float, texto: str, altura: float = 0.28) -> None:
            limpio = unicodedata.normalize("NFKD", texto).encode("ascii", "ignore").decode("ascii")
            emit(0, "TEXT")
            emit(8, capa)
            emit(10, f"{x:.4f}")
            emit(20, f"{y:.4f}")
            emit(30, "0.0")
            emit(40, f"{altura:.4f}")
            emit(1, limpio)

        def dxf_arc(capa: str, cx: float, cy: float, radio: float, ang_ini: float, ang_fin: float) -> None:
            emit(0, "ARC")
            emit(8, capa)
            emit(10, f"{cx:.4f}")
            emit(20, f"{cy:.4f}")
            emit(30, "0.0")
            emit(40, f"{radio:.4f}")
            emit(50, f"{ang_ini:.2f}")
            emit(51, f"{ang_fin:.2f}")

        # Dibujar cada planta lado a lado en escala 1:1 (1 unidad = 1 metro)
        separacion_plantas = frente + 4.0
        for planta in range(1, num_plantas + 1):
            offset_x = (planta - 1) * separacion_plantas

            def cad_y(my: float) -> float:
                return fondo - my

            # Perímetro del terreno y línea de retiro en MUROS / COTAS
            dxf_rect("COTAS", offset_x, 0.0, frente, fondo)
            if retiro > 0:
                dxf_rect("COTAS", offset_x + retiro, retiro, frente - 2 * retiro, fondo - 2 * retiro)

            # Título de planta
            dxf_text("TEXTOS", offset_x, fondo + 1.3, f"PLANTA {planta} - ESCALA 1:1 (METROS)", altura=0.4)

            # Muros y etiquetas de recintos
            for esp in geom["espacios"]:
                if int(esp.get("planta", 1)) != planta:
                    continue
                rx = offset_x + float(esp["x"])
                ry = cad_y(float(esp["y"]) + float(esp["alto"]))
                rw = float(esp["ancho"])
                rh = float(esp["alto"])
                dxf_rect("MUROS", rx, ry, rw, rh)
                if esp.get("tipo") == "Escalera":
                    pasos = max(4, int(rh / 0.32))
                    for st_i in range(1, pasos):
                        sy = ry + st_i * (rh / pasos)
                        dxf_line("MUROS", rx, sy, rx + rw, sy)
                dxf_text("TEXTOS", rx + 0.25, ry + rh / 2.0 + 0.15, esp["nombre"], altura=0.25)
                dxf_text(
                    "TEXTOS",
                    rx + 0.25,
                    ry + rh / 2.0 - 0.25,
                    f"{rw:.2f}x{rh:.2f}m ({esp['area_obtenida']:.2f} m2)",
                    altura=0.20,
                )

            # Puertas (hoja + arco de abatimiento en capa PUERTAS)
            for pt in geom.get("puertas", []):
                if int(pt.get("planta", 1)) != planta:
                    continue
                px = offset_x + float(pt["x"])
                py = cad_y(float(pt["y"]))
                pw = float(pt["ancho"])
                if pt["orientacion"] == "horizontal":
                    dxf_line("PUERTAS", px, py, px, py - pw)
                    dxf_arc("PUERTAS", px, py, pw, 270.0, 360.0)
                else:
                    dxf_line("PUERTAS", px, py, px + pw, py)
                    dxf_arc("PUERTAS", px, py, pw, 270.0, 360.0)

            # Ventanas (doble línea en capa VENTANAS)
            for vn in geom.get("ventanas", []):
                if int(vn.get("planta", 1)) != planta:
                    continue
                vx = offset_x + float(vn["x"])
                vy = cad_y(float(vn["y"]))
                vw = float(vn["ancho"])
                if vn["orientacion"] == "horizontal":
                    dxf_line("VENTANAS", vx, vy + 0.06, vx + vw, vy + 0.06)
                    dxf_line("VENTANAS", vx, vy - 0.06, vx + vw, vy - 0.06)
                else:
                    dxf_line("VENTANAS", vx - 0.06, vy, vx - 0.06, vy - vw)
                    dxf_line("VENTANAS", vx + 0.06, vy, vx + 0.06, vy - vw)

            # Zona de ampliación y estacionamientos en planta 1
            if planta == 1:
                za = geom.get("zona_ampliacion")
                if za:
                    zx = offset_x + float(za["x"])
                    zy = cad_y(float(za["y"]) + float(za["alto"]))
                    dxf_rect("COTAS", zx, zy, float(za["ancho"]), float(za["alto"]))
                    dxf_text("TEXTOS", zx + 0.25, zy + float(za["alto"]) / 2.0, f"AMPLIACION FUTURA ({za['area']:.1f} m2)", altura=0.22)
                for bay in geom.get("estacionamientos_geom", []):
                    bx = offset_x + float(bay["x"])
                    by = cad_y(float(bay["y"]) + float(bay["alto"]))
                    dxf_rect("COTAS", bx, by, float(bay["ancho"]), float(bay["alto"]))
                    dxf_text("TEXTOS", bx + 0.2, by + float(bay["alto"]) / 2.0, bay["etiqueta"], altura=0.20)

            # Cotas exteriores en capa COTAS
            cota_top_y = fondo + 0.65
            dxf_line("COTAS", offset_x, cota_top_y, offset_x + frente, cota_top_y)
            dxf_line("COTAS", offset_x, cota_top_y - 0.2, offset_x, cota_top_y + 0.2)
            dxf_line("COTAS", offset_x + frente, cota_top_y - 0.2, offset_x + frente, cota_top_y + 0.2)
            dxf_text("COTAS", offset_x + frente / 2.0 - 0.8, cota_top_y + 0.15, f"{frente:.2f} m", altura=0.25)

            cota_left_x = offset_x - 0.65
            dxf_line("COTAS", cota_left_x, 0.0, cota_left_x, fondo)
            dxf_line("COTAS", cota_left_x - 0.2, 0.0, cota_left_x + 0.2, 0.0)
            dxf_line("COTAS", cota_left_x - 0.2, fondo, cota_left_x + 0.2, fondo)
            dxf_text("COTAS", cota_left_x - 1.4, fondo / 2.0, f"{fondo:.2f} m", altura=0.25)

        emit(0, "ENDSEC")
        emit(0, "EOF")
        return "\n".join(lines) + "\n"

    def exportar(self, proyecto_id: str, formato: str, version_id: str | None = None) -> dict[str, Any]:
        """Genera y registra la exportación en PDF o DXF para una versión aceptada."""
        formato_limpio = str(formato or "").strip().upper()
        if formato_limpio not in ("PDF", "DXF"):
            raise ErrorValidacion("El formato de exportación debe ser PDF o DXF.")

        proyecto = self._proyecto_dao.obtener_por_id(proyecto_id)
        if not proyecto:
            raise ErrorNoEncontrado("Proyecto no encontrado.")

        propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
        if not propuesta:
            raise ErrorNegocio("El proyecto no tiene una propuesta aceptada para exportar.")

        if version_id:
            version = self._version_dao.obtener_por_id(version_id)
            if not version or version["propuesta_id"] != propuesta["id"]:
                raise ErrorNoEncontrado("Versión de layout no encontrada.")
        else:
            version = self._version_dao.obtener_aceptada(propuesta["id"])

        if not version or version["estado"] != "ACEPTADA":
            raise ErrorNegocio(
                "Solo es posible exportar una propuesta formalmente aceptada (US-07)."
            )

        terreno = self._terreno_dao.obtener_por_proyecto(proyecto_id)
        espacios = self._espacio_dao.listar_por_proyecto(proyecto_id)
        preferencias = self._preferencias_dao.obtener_por_proyecto(proyecto_id)
        if not terreno or not preferencias:
            raise ErrorNegocio("Datos incompletos del proyecto para generar la exportación.")

        nombre_archivo = self.generar_nombre_archivo(proyecto["nombre"], version["numero"], formato_limpio)
        self._directorio.mkdir(parents=True, exist_ok=True)
        ruta = self._directorio / nombre_archivo

        if formato_limpio == "PDF":
            contenido = self._construir_pdf(proyecto, terreno, espacios, preferencias, version)
            mime_type = "application/pdf"
            ruta.write_bytes(contenido)
        else:
            dxf_str = self._construir_dxf(terreno, version)
            contenido = dxf_str.encode("utf-8")
            mime_type = "application/dxf"
            ruta.write_bytes(contenido)

        ahora = datetime.now(timezone.utc).isoformat()
        with self._bd.transaccion():
            registro = self._exportacion_dao.crear(
                exportacion_id=str(uuid.uuid4()),
                version_id=version["id"],
                formato=formato_limpio,
                nombre_archivo=nombre_archivo,
                ruta_archivo=str(ruta),
                fecha_exportacion=ahora,
            )

        return {
            "ok": True,
            "mensaje": f"Archivo {formato_limpio} generado correctamente: {nombre_archivo}",
            "exportacion": registro,
            "nombre_archivo": nombre_archivo,
            "mime_type": mime_type,
            "contenido": contenido,
        }

    def listar_exportaciones(self, proyecto_id: str) -> dict[str, Any]:
        propuesta = self._propuesta_dao.obtener_por_proyecto(proyecto_id)
        if not propuesta:
            return {"ok": True, "exportaciones": []}
        version = self._version_dao.obtener_aceptada(propuesta["id"])
        if not version:
            return {"ok": True, "exportaciones": []}
        return {
            "ok": True,
            "exportaciones": self._exportacion_dao.listar_por_version(version["id"]),
        }
