"""Pure-Python crisp vector PDF 1.4 architectural sheet exporter for SpacePlanner 2D."""

from __future__ import annotations

import math
from datetime import datetime
from typing import Any


def _pdf_escape(text: str) -> str:
    safe = (
        text.replace("—", "-")
        .replace("–", "-")
        .replace("“", '"')
        .replace("”", '"')
        .replace("’", "'")
    )
    encoded = safe.encode("latin-1", errors="replace").decode("latin-1")
    return encoded.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def format_length(cm: float, units: str) -> str:
    if units == "m":
        return f"{cm / 100.0:.2f} m"
    if units == "cm":
        return f"{round(cm)} cm"
    if units == "mm":
        return f"{round(cm * 10)} mm"
    if units == "ft":
        return f"{cm / 30.48:.2f} ft"
    if units == "in":
        return f"{cm / 2.54:.1f}\""
    total_inches = max(0.0, cm / 2.54)
    eighths = round(total_inches * 8)
    feet = eighths // (12 * 8)
    rem_eighths = eighths % (12 * 8)
    whole_in = rem_eighths // 8
    frac = rem_eighths % 8
    frac_map = {1: "1/8", 2: "1/4", 3: "3/8", 4: "1/2", 5: "5/8", 6: "3/4", 7: "7/8"}
    if frac:
        if whole_in:
            return f"{feet}' {whole_in} {frac_map[frac]}\""
        return f"{feet}' {frac_map[frac]}\""
    return f"{feet}' {whole_in}\""


def format_area(area_cm2: float, units: str) -> str:
    if units in ("ft-in", "ft", "in"):
        ft2 = abs(area_cm2) / 929.0304
        return f"{ft2:.2f} ft²"
    m2 = abs(area_cm2) / 10000.0
    return f"{m2:.2f} m²"


def _compute_bounds(floor: dict[str, Any]) -> tuple[float, float, float, float]:
    xs: list[float] = []
    ys: list[float] = []
    for w in floor.get("walls", []):
        pad = float(w.get("thicknessCm", 12.0)) / 2.0
        for pt in (w.get("a", {}), w.get("b", {})):
            x = float(pt.get("x", 0.0))
            y = float(pt.get("y", 0.0))
            xs.extend([x - pad, x + pad])
            ys.extend([y - pad, y + pad])
    for item in floor.get("furniture", []):
        cx = float(item.get("x", 0.0))
        cy = float(item.get("y", 0.0))
        r = math.hypot(float(item.get("widthCm", 60.0)), float(item.get("depthCm", 60.0))) / 2.0
        xs.extend([cx - r, cx + r])
        ys.extend([cy - r, cy + r])
    for dim in floor.get("dimensions", []):
        a, b = dim["a"], dim["b"]
        dx, dy = b["x"] - a["x"], b["y"] - a["y"]
        length = math.hypot(dx, dy)
        if length:
            nx, ny = -dy / length * dim["offsetCm"], dx / length * dim["offsetCm"]
            xs.extend([a["x"], b["x"], a["x"] + nx, b["x"] + nx])
            ys.extend([a["y"], b["y"], a["y"] + ny, b["y"] + ny])
    if not xs or not ys:
        return (-250.0, -200.0, 250.0, 200.0)
    return (min(xs), min(ys), max(xs), max(ys))


def _wall_opening_spans(wall: dict[str, Any], openings: list[dict[str, Any]]) -> list[tuple[float, float, bool]]:
    ax, ay = float(wall["a"]["x"]), float(wall["a"]["y"])
    bx, by = float(wall["b"]["x"]), float(wall["b"]["y"])
    wlen = math.hypot(bx - ax, by - ay)
    hosted = sorted(
        [o for o in openings if o.get("wallId") == wall.get("id")],
        key=lambda o: float(o.get("offsetCm", 0.0)),
    )
    if not hosted:
        return [(0.0, wlen, False)]
    spans: list[tuple[float, float, bool]] = []
    cursor = 0.0
    for op in hosted:
        off = float(op.get("offsetCm", wlen / 2.0))
        ow = float(op.get("widthCm", 90.0))
        s0 = max(cursor, off - ow / 2.0)
        s1 = min(wlen, off + ow / 2.0)
        if s0 - cursor > 1.0:
            spans.append((cursor, s0, False))
        if s1 - s0 > 1.0:
            spans.append((s0, s1, True))
        cursor = s1
    if wlen - cursor > 1.0:
        spans.append((cursor, wlen, False))
    return spans


def generate_plan_pdf(plan: dict[str, Any], options: dict[str, Any] | None = None) -> bytes:
    """Render a print-ready architectural vector PDF sheet (A4 or Letter landscape)."""
    opts = options or {}
    paper = str(opts.get("paperSize", "A4")).lower()
    bw = bool(opts.get("blackAndWhite", False))
    include_dims = bool(opts.get("includeDimensions", True))
    include_labels = bool(opts.get("includeLabels", True))
    include_schedule = bool(opts.get("includeSchedule", True))
    floor_id = opts.get("floorId") or plan.get("activeFloorId")

    if paper == "letter":
        page_w, page_h = 792.0, 612.0
    else:
        page_w, page_h = 841.89, 595.28  # A4 landscape

    floors = plan.get("floors") or []
    floor = next((f for f in floors if f.get("id") == floor_id), floors[0] if floors else {})
    units = str(plan.get("units", "ft-in"))
    plan_name = str(plan.get("name", "Sin titulo"))
    floor_name = str(floor.get("name", "Planta baja"))

    margin = 32.0
    header_h = 44.0
    schedule_h = 86.0 if (include_schedule and floor.get("furniture")) else 24.0

    vp_x = margin + 12.0
    vp_y = margin + schedule_h + 10.0
    vp_w = page_w - 2 * margin - 24.0
    vp_h = page_h - 2 * margin - header_h - schedule_h - 18.0

    min_x, min_y, max_x, max_y = _compute_bounds(floor)
    pad_cm = 95.0
    min_x -= pad_cm
    min_y -= pad_cm
    max_x += pad_cm
    max_y += pad_cm
    span_x = max(120.0, max_x - min_x)
    span_y = max(120.0, max_y - min_y)

    scale = min(vp_w / span_x, vp_h / span_y)
    mid_wx = (min_x + max_x) / 2.0
    mid_wy = (min_y + max_y) / 2.0
    mid_px = vp_x + vp_w / 2.0
    mid_py = vp_y + vp_h / 2.0

    def to_pdf(wx: float, wy: float) -> tuple[float, float]:
        return (mid_px + (wx - mid_wx) * scale, mid_py - (wy - mid_wy) * scale)

    cmds: list[str] = []

    def set_stroke(r: float, g: float, b: float) -> None:
        if bw:
            luma = 0.299 * r + 0.587 * g + 0.114 * b
            cmds.append(f"{luma:.3f} {luma:.3f} {luma:.3f} RG")
        else:
            cmds.append(f"{r:.3f} {g:.3f} {b:.3f} RG")

    def set_fill(r: float, g: float, b: float) -> None:
        if bw:
            luma = 0.299 * r + 0.587 * g + 0.114 * b
            cmds.append(f"{luma:.3f} {luma:.3f} {luma:.3f} rg")
        else:
            cmds.append(f"{r:.3f} {g:.3f} {b:.3f} rg")

    def draw_text(
        x: float,
        y: float,
        text: str,
        size: float = 9.0,
        bold: bool = False,
        vertical: bool = False,
    ) -> None:
        font = "/F2" if bold else "/F1"
        if vertical:
            cmds.append(f"BT {font} {size:.2f} Tf 0 1 -1 0 {x:.2f} {y:.2f} Tm ({_pdf_escape(text)}) Tj ET")
        else:
            cmds.append(f"BT {font} {size:.2f} Tf 1 0 0 1 {x:.2f} {y:.2f} Tm ({_pdf_escape(text)}) Tj ET")

    def draw_poly(pts: list[tuple[float, float]], mode: str = "B") -> None:
        if len(pts) < 2:
            return
        seg = [f"{pts[0][0]:.2f} {pts[0][1]:.2f} m"]
        for p in pts[1:]:
            seg.append(f"{p[0]:.2f} {p[1]:.2f} l")
        if mode in ("B", "f", "s"):
            seg.append("h")
        seg.append(mode)
        cmds.append(" ".join(seg))

    def draw_circle(cx: float, cy: float, radius: float, mode: str = "S") -> None:
        pts = [
            (cx + radius * math.cos(2 * math.pi * i / 20), cy + radius * math.sin(2 * math.pi * i / 20))
            for i in range(20)
        ]
        draw_poly(pts, mode)

    # Sheet background + crisp architectural border
    set_fill(1.0, 1.0, 1.0)
    cmds.append(f"0 0 {page_w:.2f} {page_h:.2f} re f")
    set_stroke(0.83, 0.84, 0.86)
    cmds.append("0.75 w")
    cmds.append(f"{margin:.2f} {margin:.2f} {page_w - 2 * margin:.2f} {page_h - 2 * margin:.2f} re S")

    # Header bar
    header_y = page_h - margin - header_h
    cmds.append(f"{margin:.2f} {header_y:.2f} m {page_w - margin:.2f} {header_y:.2f} l S")
    set_fill(0.10, 0.12, 0.16)
    draw_text(margin + 14.0, page_h - margin - 20.0, plan_name, size=14.0, bold=True)
    today_str = datetime.now().strftime("%d %b %Y")
    total_area_cm2 = sum(float(r.get("areaCm2", 0.0)) for r in floor.get("rooms", []))
    subtitle = f"{floor_name}  -  {format_area(total_area_cm2, units)}  -  {today_str}"
    set_fill(0.42, 0.45, 0.50)
    draw_text(margin + 14.0, page_h - margin - 34.0, subtitle, size=8.5, bold=False)
    set_fill(0.14, 0.20, 0.28)
    draw_text(page_w - margin - 118.0, page_h - margin - 22.0, "SpacePlanner 2D", size=10.5, bold=True)
    set_fill(0.48, 0.51, 0.56)
    draw_text(page_w - margin - 118.0, page_h - margin - 34.0, f"Unidades: {units}", size=8.0, bold=False)

    # Rooms fill
    finish_fills = {
        "default": (0.98, 0.975, 0.96),
        "oak": (0.96, 0.93, 0.88),
        "walnut": (0.92, 0.88, 0.82),
        "tile": (0.96, 0.96, 0.95),
        "concrete": (0.93, 0.93, 0.92),
        "carpet": (0.95, 0.94, 0.90),
    }
    for room in floor.get("rooms", []):
        poly = room.get("polygon") or []
        if len(poly) >= 3:
            rgb = finish_fills.get(str(room.get("floorFinish", "default")), finish_fills["default"])
            set_fill(*(rgb if not bw else (0.98, 0.98, 0.98)))
            draw_poly([to_pdf(float(p["x"]), float(p["y"])) for p in poly], "f")

    # Detailed Top-Down CAD Furniture Vectors (drawn before walls so flush edges look crisp)
    for item in floor.get("furniture", []):
        cx = float(item.get("x", 0.0))
        cy = float(item.get("y", 0.0))
        fw = float(item.get("widthCm", 100.0))
        fd = float(item.get("depthCm", 60.0))
        rot = math.radians(float(item.get("rotation", 0.0)))
        cat_id = str(item.get("catalogId", ""))
        cos_r, sin_r = math.cos(rot), math.sin(rot)

        def lp(lx: float, ly: float) -> tuple[float, float]:
            return to_pdf(cx + lx * cos_r - ly * sin_r, cy + lx * sin_r + ly * cos_r)

        def draw_local_rect(x0: float, y0: float, w: float, h: float, mode: str = "S") -> None:
            draw_poly([lp(x0, y0), lp(x0 + w, y0), lp(x0 + w, y0 + h), lp(x0, y0 + h)], mode)

        hw, hd = fw / 2.0, fd / 2.0
        set_fill(0.94, 0.925, 0.90) if not bw else set_fill(0.97, 0.97, 0.97)
        set_stroke(0.30, 0.32, 0.36)
        cmds.append("0.75 w")

        if cat_id == "plant":
            c_pdf = lp(0, 0)
            set_fill(0.86, 0.91, 0.84) if not bw else set_fill(0.94, 0.94, 0.94)
            draw_circle(c_pdf[0], c_pdf[1], min(hw, hd) * 0.9 * scale, "B")
            continue

        if cat_id == "round-table":
            c_pdf = lp(0, 0)
            draw_circle(c_pdf[0], c_pdf[1], min(hw, hd) * scale, "B")
            cmds.append("0.45 w")
            draw_circle(c_pdf[0], c_pdf[1], min(hw, hd) * 0.78 * scale, "S")
            continue

        # Outer furniture silhouette
        draw_local_rect(-hw, -hd, fw, fd, "B")

        # Interior CAD architectural linework
        set_stroke(0.48, 0.50, 0.54)
        cmds.append("0.45 w")
        if cat_id in ("sofa-3", "sofa-2", "armchair"):
            seats = 3 if cat_id == "sofa-3" else (2 if cat_id == "sofa-2" else 1)
            arm = min(fw * 0.13, 18.0)
            back = min(fd * 0.24, 21.0)
            draw_local_rect(-hw + 2, -hd + 2, arm, fd - 4, "S")
            draw_local_rect(hw - arm - 2, -hd + 2, arm, fd - 4, "S")
            draw_local_rect(-hw + arm + 2, -hd + 2, fw - arm * 2 - 4, back, "S")
            inner_w = fw - arm * 2 - 4
            sw = inner_w / seats
            for i in range(seats):
                draw_local_rect(-hw + arm + 2 + i * sw + 1.5, -hd + back + 3, sw - 3, fd - back - 6, "S")
        elif cat_id in ("bed-queen", "bed-king", "bed-double", "bed-single"):
            head = min(fd * 0.08, 12.0)
            ph = min(fd * 0.20, 35.0)
            draw_local_rect(-hw + 1, -hd + 1, fw - 2, head, "S")
            set_fill(1.0, 1.0, 1.0)
            if cat_id != "bed-single":
                pw = (fw - 20) / 2.0
                draw_local_rect(-hw + 7, -hd + head + 6, pw, ph, "B")
                draw_local_rect(hw - 7 - pw, -hd + head + 6, pw, ph, "B")
            else:
                draw_local_rect(-hw + 10, -hd + head + 6, fw - 20, ph, "B")
            fold_y = -hd + head + ph + 14.0
            a1, b1 = lp(-hw + 3, fold_y), lp(hw - 3, fold_y)
            cmds.append(f"{a1[0]:.2f} {a1[1]:.2f} m {b1[0]:.2f} {b1[1]:.2f} l S")
        elif cat_id == "tv-stand":
            for sx in (-hw * 0.35, hw * 0.35):
                p0, p1 = lp(sx, -hd + 3), lp(sx, hd - 3)
                cmds.append(f"{p0[0]:.2f} {p0[1]:.2f} m {p1[0]:.2f} {p1[1]:.2f} l S")
            set_stroke(0.20, 0.22, 0.26)
            cmds.append("1.0 w")
            t0, t1 = lp(-hw * 0.68, 0), lp(hw * 0.68, 0)
            cmds.append(f"{t0[0]:.2f} {t0[1]:.2f} m {t1[0]:.2f} {t1[1]:.2f} l S")
            cmds.append("0.45 w")
            draw_local_rect(-hw * 0.16, -4, fw * 0.16, 8, "S")
        elif cat_id == "coffee-table":
            draw_local_rect(-hw + 5, -hd + 5, fw - 10, fd - 10, "S")
        elif cat_id == "stove":
            r_b = min(fw, fd) * 0.15 * scale
            for bx in (-hw * 0.45, hw * 0.45):
                for by in (-hd * 0.42, hd * 0.42):
                    bp = lp(bx, by)
                    draw_circle(bp[0], bp[1], r_b, "S")
        elif cat_id == "shower":
            draw_local_rect(-hw + 5, -hd + 5, fw - 10, fd - 10, "S")
            p0, p1 = lp(-hw + 5, -hd + 5), lp(hw - 5, hd - 5)
            p2, p3 = lp(hw - 5, -hd + 5), lp(-hw + 5, hd - 5)
            cmds.append(f"{p0[0]:.2f} {p0[1]:.2f} m {p1[0]:.2f} {p1[1]:.2f} l {p2[0]:.2f} {p2[1]:.2f} m {p3[0]:.2f} {p3[1]:.2f} l S")
        elif cat_id == "bathtub":
            draw_local_rect(-hw + 8, -hd + 8, fw - 16, fd - 16, "S")
        else:
            p0, p1 = lp(-hw + 5, -hd + 5), lp(hw - 5, -hd + 5)
            cmds.append(f"{p0[0]:.2f} {p0[1]:.2f} m {p1[0]:.2f} {p1[1]:.2f} l S")

    # Walls (extended by half-thickness for crisp mitered architectural corners)
    walls_by_id: dict[str, dict[str, Any]] = {}
    for w in floor.get("walls", []):
        walls_by_id[w["id"]] = w
        ax, ay = float(w["a"]["x"]), float(w["a"]["y"])
        bx, by = float(w["b"]["x"]), float(w["b"]["y"])
        dx, dy = bx - ax, by - ay
        length = math.hypot(dx, dy)
        if length < 1e-3:
            continue
        ux, uy = dx / length, dy / length
        nx, ny = -uy, ux
        ht = float(w.get("thicknessCm", 12.0)) / 2.0
        eax, eay = ax - ux * ht, ay - uy * ht
        ebx, eby = bx + ux * ht, by + uy * ht
        corners = [
            to_pdf(eax + nx * ht, eay + ny * ht),
            to_pdf(ebx + nx * ht, eby + ny * ht),
            to_pdf(ebx - nx * ht, eby - ny * ht),
            to_pdf(eax - nx * ht, eay - ny * ht),
        ]
        set_fill(0.86, 0.85, 0.83) if not bw else set_fill(0.85, 0.85, 0.85)
        set_stroke(0.24, 0.25, 0.28)
        cmds.append("0.95 w")
        draw_poly(corners, "B")

    # Openings (doors + windows + mullions)
    for op in floor.get("openings", []):
        w = walls_by_id.get(op.get("wallId", ""))
        if not w:
            continue
        ax, ay = float(w["a"]["x"]), float(w["a"]["y"])
        bx, by = float(w["b"]["x"]), float(w["b"]["y"])
        dx, dy = bx - ax, by - ay
        wlen = math.hypot(dx, dy)
        if wlen < 1e-3:
            continue
        ux, uy = dx / wlen, dy / wlen
        nx, ny = -uy, ux
        offset = float(op.get("offsetCm", wlen / 2.0))
        ow = float(op.get("widthCm", 90.0))
        ht = float(w.get("thicknessCm", 12.0)) / 2.0 + 1.0
        s0 = max(0.0, offset - ow / 2.0)
        s1 = min(wlen, offset + ow / 2.0)
        p0x, p0y = ax + ux * s0, ay + uy * s0
        p1x, p1y = ax + ux * s1, ay + uy * s1

        # White cutout
        gap = [
            to_pdf(p0x + nx * ht, p0y + ny * ht),
            to_pdf(p1x + nx * ht, p1y + ny * ht),
            to_pdf(p1x - nx * ht, p1y - ny * ht),
            to_pdf(p0x - nx * ht, p0y - ny * ht),
        ]
        set_fill(1.0, 1.0, 1.0)
        draw_poly(gap, "f")

        # Jamb caps
        set_stroke(0.28, 0.30, 0.34)
        cmds.append("0.9 w")
        for jx, jy in ((p0x, p0y), (p1x, p1y)):
            ja = to_pdf(jx + nx * ht, jy + ny * ht)
            jb = to_pdf(jx - nx * ht, jy - ny * ht)
            cmds.append(f"{ja[0]:.2f} {ja[1]:.2f} m {jb[0]:.2f} {jb[1]:.2f} l S")

        kind = op.get("kind", "door")
        style_id = str(op.get("styleId", ""))
        if kind == "window":
            set_stroke(0.20, 0.44, 0.68) if not bw else set_stroke(0.15, 0.15, 0.15)
            cmds.append("0.85 w")
            for factor in (-0.72, 0.0, 0.72):
                a_pt = to_pdf(p0x + nx * ht * factor, p0y + ny * ht * factor)
                b_pt = to_pdf(p1x + nx * ht * factor, p1y + ny * ht * factor)
                cmds.append(f"{a_pt[0]:.2f} {a_pt[1]:.2f} m {b_pt[0]:.2f} {b_pt[1]:.2f} l S")
            # Window mullions
            panes = 3 if "triple" in style_id else (2 if "double" in style_id else 1)
            for i in range(1, panes):
                t = i / panes
                mx = p0x + (p1x - p0x) * t
                my = p0y + (p1y - p0y) * t
                ma = to_pdf(mx + nx * ht * 0.72, my + ny * ht * 0.72)
                mb = to_pdf(mx - nx * ht * 0.72, my - ny * ht * 0.72)
                cmds.append(f"{ma[0]:.2f} {ma[1]:.2f} m {mb[0]:.2f} {mb[1]:.2f} l S")
        elif kind == "door":
            hinge_left = op.get("hinge", "left") == "left"
            swing_dir = 1.0 if op.get("swing", "inward") == "inward" else -1.0
            hx, hy = (p0x, p0y) if hinge_left else (p1x, p1y)
            lx, ly = (p1x, p1y) if hinge_left else (p0x, p0y)
            leaf_x = hx + nx * ow * swing_dir
            leaf_y = hy + ny * ow * swing_dir
            hp = to_pdf(hx, hy)
            lp_end = to_pdf(leaf_x, leaf_y)
            set_stroke(0.18, 0.20, 0.24)
            cmds.append("1.35 w")
            cmds.append(f"{hp[0]:.2f} {hp[1]:.2f} m {lp_end[0]:.2f} {lp_end[1]:.2f} l S")
            cmds.append("0.55 w [2.5 2] 0 d")
            set_stroke(0.45, 0.48, 0.54)
            ang0 = math.atan2(ly - hy, lx - hx)
            ang1 = math.atan2(leaf_y - hy, leaf_x - hx)
            diff = (ang1 - ang0 + math.pi) % (2 * math.pi) - math.pi
            arc_pts = [
                to_pdf(hx + ow * math.cos(ang0 + diff * i / 18.0), hy + ow * math.sin(ang0 + diff * i / 18.0))
                for i in range(19)
            ]
            draw_poly(arc_pts, "S")
            cmds.append("[] 0 d")

    # Room labels & areas
    if include_labels:
        for room in floor.get("rooms", []):
            poly = room.get("polygon") or []
            if not poly:
                continue
            cx = sum(float(p["x"]) for p in poly) / len(poly)
            cy = sum(float(p["y"]) for p in poly) / len(poly)
            px, py = to_pdf(cx, cy)
            rname = str(room.get("name", "Habitacion"))
            area_txt = format_area(float(room.get("areaCm2", 0.0)), units)
            tw = max(len(rname), len(area_txt)) * 5.0 + 12.0
            set_fill(1.0, 1.0, 1.0)
            cmds.append(f"{px - tw/2:.2f} {py - 12:.2f} {tw:.2f} 24.00 re f")
            set_fill(0.16, 0.18, 0.22)
            draw_text(px - len(rname) * 2.45, py + 3.0, rname, size=9.0, bold=True)
            set_fill(0.38, 0.42, 0.48)
            draw_text(px - len(area_txt) * 2.15, py - 8.0, area_txt, size=7.8, bold=False)

    # Wall outer + opening-split dimensions
    if include_dims:
        all_openings = floor.get("openings", [])
        for w in floor.get("walls", []):
            ax, ay = float(w["a"]["x"]), float(w["a"]["y"])
            bx, by = float(w["b"]["x"]), float(w["b"]["y"])
            dx, dy = bx - ax, by - ay
            wlen = math.hypot(dx, dy)
            if wlen < 15.0:
                continue
            ux, uy = dx / wlen, dy / wlen
            out_x, out_y = uy, -ux  # outward for clockwise loops
            inner_off = float(w.get("thicknessCm", 12.0)) / 2.0 + 22.0
            spans = _wall_opening_spans(w, all_openings)

            def draw_dim_span(s0: float, s1: float, off_cm: float, is_op: bool) -> None:
                p0 = to_pdf(ax + ux * s0 + out_x * off_cm, ay + uy * s0 + out_y * off_cm)
                p1 = to_pdf(ax + ux * s1 + out_x * off_cm, ay + uy * s1 + out_y * off_cm)
                set_stroke(0.58, 0.62, 0.68)
                cmds.append("0.55 w")
                cmds.append(f"{p0[0]:.2f} {p0[1]:.2f} m {p1[0]:.2f} {p1[1]:.2f} l S")
                # End ticks
                tx, ty = out_x * 3.0, -out_y * 3.0
                cmds.append(
                    f"{p0[0] - tx:.2f} {p0[1] - ty:.2f} m {p0[0] + tx:.2f} {p0[1] + ty:.2f} l "
                    f"{p1[0] - tx:.2f} {p1[1] - ty:.2f} m {p1[0] + tx:.2f} {p1[1] + ty:.2f} l S"
                )
                lbl = format_length(s1 - s0, units)
                mx, my = (p0[0] + p1[0]) / 2.0, (p0[1] + p1[1]) / 2.0
                is_vert = abs(dy) > abs(dx)
                tw = len(lbl) * 4.1 + 7.0
                set_fill(1.0, 1.0, 1.0)
                if is_vert:
                    cmds.append(f"{mx - 5.0:.2f} {my - tw/2:.2f} 10.0 {tw:.2f} re f")
                else:
                    cmds.append(f"{mx - tw/2:.2f} {my - 4.8:.2f} {tw:.2f} 9.6 re f")
                if is_op and not bw:
                    set_fill(0.15, 0.39, 0.92)
                else:
                    set_fill(0.24, 0.28, 0.34)
                if is_vert:
                    draw_text(mx + 2.3, my - len(lbl) * 1.95, lbl, size=6.8, bold=is_op, vertical=True)
                else:
                    draw_text(mx - len(lbl) * 1.95, my - 2.3, lbl, size=6.8, bold=is_op)

            if len(spans) == 1:
                draw_dim_span(0.0, wlen, inner_off, False)
            else:
                for s0, s1, is_op in spans:
                    if s1 - s0 >= 15.0:
                        draw_dim_span(s0, s1, inner_off, is_op)
                draw_dim_span(0.0, wlen, inner_off + 24.0, False)

        for dim in floor.get("dimensions", []):
            a, b = dim["a"], dim["b"]
            dx, dy = b["x"] - a["x"], b["y"] - a["y"]
            length = math.hypot(dx, dy)
            if not length:
                continue
            nx, ny = -dy / length * dim["offsetCm"], dx / length * dim["offsetCm"]
            p0, p1 = to_pdf(a["x"] + nx, a["y"] + ny), to_pdf(b["x"] + nx, b["y"] + ny)
            set_stroke(0.24, 0.28, 0.34)
            cmds.append(f"0.55 w {p0[0]:.2f} {p0[1]:.2f} m {p1[0]:.2f} {p1[1]:.2f} l S")
            set_fill(0.24, 0.28, 0.34)
            draw_text((p0[0]+p1[0])/2, (p0[1]+p1[1])/2 + 5, format_length(length, units), size=7)

    # Graphic architectural scale bar in bottom-left of viewport
    sb_cm = 152.4 if units in ("ft-in", "ft", "in") else 200.0
    sb_pt = sb_cm * scale
    while sb_pt > 110.0:
        sb_cm /= 2
        sb_pt = sb_cm * scale
    sb_x = margin + 16.0
    sb_y = vp_y + 8.0
    set_stroke(0.22, 0.24, 0.28)
    cmds.append("0.6 w")
    set_fill(0.22, 0.24, 0.28)
    cmds.append(f"{sb_x:.2f} {sb_y:.2f} {sb_pt / 2:.2f} 3.5 re B")
    set_fill(1.0, 1.0, 1.0)
    cmds.append(f"{sb_x + sb_pt / 2:.2f} {sb_y:.2f} {sb_pt / 2:.2f} 3.5 re B")
    set_fill(0.38, 0.42, 0.48)
    draw_text(sb_x, sb_y + 6.5, "0", size=6.5)
    sb_lbl = format_length(sb_cm, units)
    draw_text(sb_x + sb_pt - len(sb_lbl) * 3.2, sb_y + 6.5, sb_lbl, size=6.5)

    # Bottom schedule strip ("Lista de elementos")
    footer_top = margin + schedule_h
    set_stroke(0.83, 0.84, 0.86)
    cmds.append("0.75 w")
    cmds.append(f"{margin:.2f} {footer_top:.2f} m {page_w - margin:.2f} {footer_top:.2f} l S")

    if include_schedule and floor.get("furniture"):
        set_fill(0.14, 0.16, 0.20)
        draw_text(
            margin + 14.0,
            footer_top - 15.0,
            f"Lista de elementos ({len(floor['furniture'])})",
            size=8.5,
            bold=True,
        )
        col_w = (page_w - 2 * margin - 28.0) / 3.0
        for idx, item in enumerate(floor["furniture"][:12]):
            col = idx % 3
            row = idx // 3
            tx = margin + 14.0 + col * col_w
            ty = footer_top - 30.0 - row * 14.0
            dims = f"{format_length(float(item.get('widthCm', 0)), units)} x {format_length(float(item.get('depthCm', 0)), units)}"
            set_fill(0.24, 0.27, 0.32)
            draw_text(tx, ty, f"{idx + 1}. {item.get('name', 'Elemento')} ({dims})", size=7.4, bold=False)
    else:
        set_fill(0.45, 0.48, 0.53)
        draw_text(margin + 14.0, margin + 8.0, "Generado con SpacePlanner 2D - Escala ajustada a la pagina", size=7.5)

    stream = "\n".join(cmds).encode("latin-1")

    objects: list[bytes] = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        (
            f"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {page_w:.2f} {page_h:.2f}] "
            f"/Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n"
        ).encode("ascii"),
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n",
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n",
        b"6 0 obj\n<< /Length " + str(len(stream)).encode("ascii") + b" >>\nstream\n" + stream + b"\nendstream\nendobj\n",
    ]

    buf = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets: list[int] = [0]
    for obj in objects:
        offsets.append(len(buf))
        buf.extend(obj)

    xref_pos = len(buf)
    buf.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    buf.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        buf.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    buf.extend(
        (
            f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\n"
            f"startxref\n{xref_pos}\n%%EOF\n"
        ).encode("ascii")
    )
    return bytes(buf)
