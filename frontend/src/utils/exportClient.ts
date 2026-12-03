import type { ExportOptions, Floor, Plan } from '../types/plan';
import { findOpeningStyle, FLOOR_FINISHES, WALL_PRESETS } from './catalog';
import {
  getFloorBounds,
  getWallOpeningSpans,
  polygonCentroid,
  wallLength,
  wallNormal,
  wallUnit,
} from './geometry';
import { drawFurnitureSymbol } from './symbolRenderer';
import { formatArea, formatLength } from './units';

/**
 * Render a publication-ready architectural sheet onto any HTMLCanvasElement.
 * Used both for the live "Exportar plano" modal preview AND high-DPI PNG downloads.
 */
export function renderArchitecturalSheet(
  canvas: HTMLCanvasElement,
  plan: Plan,
  options: ExportOptions,
  pixelScale = 2
): void {
  const baseW = options.paperSize === 'letter' ? 1100 : 1168;
  const baseH = options.paperSize === 'letter' ? 850 : 826;
  canvas.width = Math.round(baseW * pixelScale);
  canvas.height = Math.round(baseH * pixelScale);

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(pixelScale, pixelScale);

  const bw = options.blackAndWhite;
  const floor: Floor =
    plan.floors.find((f) => f.id === (options.floorId || plan.activeFloorId)) ||
    plan.floors[0];

  // Crisp white sheet background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, baseW, baseH);

  const margin = 38;
  const headerH = 62;
  const scheduleItems = options.includeSchedule ? floor.furniture : [];
  const scheduleH = scheduleItems.length > 0 ? Math.min(130, 42 + Math.ceil(scheduleItems.length / 3) * 20) : 34;

  // Outer sheet frame
  ctx.strokeStyle = '#d4d7dc';
  ctx.lineWidth = 1;
  ctx.strokeRect(margin, margin, baseW - margin * 2, baseH - margin * 2);

  // Header divider
  const headerBottom = margin + headerH;
  ctx.beginPath();
  ctx.moveTo(margin, headerBottom);
  ctx.lineTo(baseW - margin, headerBottom);
  ctx.stroke();

  // Header left: Plan title + subtitle
  ctx.fillStyle = '#181b20';
  ctx.font = '600 20px Inter, system-ui, sans-serif';
  ctx.fillText(plan.name || 'Sin título', margin + 18, margin + 29);

  const totalArea = floor.rooms.reduce((s, r) => s + r.areaCm2, 0);
  const dateStr = new Date().toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  ctx.fillStyle = '#6b7280';
  ctx.font = '400 12px Inter, system-ui, sans-serif';
  ctx.fillText(
    `${floor.name} · ${formatArea(totalArea, plan.units)} · ${dateStr}`,
    margin + 18,
    margin + 49
  );

  // Header right: Brand & unit badge
  ctx.textAlign = 'right';
  ctx.fillStyle = '#1f2937';
  ctx.font = '600 14px Inter, system-ui, sans-serif';
  ctx.fillText('SpacePlanner 2D', baseW - margin - 18, margin + 28);
  ctx.fillStyle = '#6b7280';
  ctx.font = '400 11px "JetBrains Mono", monospace';
  ctx.fillText(`Escala ajustada · ${plan.units}`, baseW - margin - 18, margin + 47);
  ctx.textAlign = 'left';

  // Plan drawing viewport
  const vpX = margin + 20;
  const vpY = headerBottom + 18;
  const vpW = baseW - margin * 2 - 40;
  const vpH = baseH - margin * 2 - headerH - scheduleH - 36;

  const bounds = getFloorBounds(floor);
  const padCm = 90;
  const minX = bounds.minX - padCm;
  const minY = bounds.minY - padCm;
  const maxX = bounds.maxX + padCm;
  const maxY = bounds.maxY + padCm;
  const spanX = Math.max(120, maxX - minX);
  const spanY = Math.max(120, maxY - minY);
  const scale = Math.min(vpW / spanX, vpH / spanY);

  const cxWorld = (minX + maxX) / 2;
  const cyWorld = (minY + maxY) / 2;
  const cxPx = vpX + vpW / 2;
  const cyPx = vpY + vpH / 2;

  const toPx = (wx: number, wy: number) => ({
    x: cxPx + (wx - cxWorld) * scale,
    y: cyPx + (wy - cyWorld) * scale,
  });

  // Subtle architectural grid inside viewport
  ctx.save();
  ctx.beginPath();
  ctx.rect(vpX, vpY, vpW, vpH);
  ctx.clip();

  // Rooms fill + architectural floor finish patterns
  for (const room of floor.rooms) {
    if (room.polygon.length < 3) continue;
    const fin =
      FLOOR_FINISHES.find((f) => f.id === (room.floorFinish || 'default')) ||
      FLOOR_FINISHES[0];
    ctx.save();
    ctx.beginPath();
    room.polygon.forEach((p, i) => {
      const sp = toPx(p.x, p.y);
      if (i === 0) ctx.moveTo(sp.x, sp.y);
      else ctx.lineTo(sp.x, sp.y);
    });
    ctx.closePath();
    ctx.fillStyle = bw ? '#fafafa' : fin.fill;
    ctx.fill();
    if (!bw && fin.pattern !== 'none') {
      ctx.clip();
      const xs = room.polygon.map((p) => p.x);
      const ys = room.polygon.map((p) => p.y);
      const rMinX = Math.min(...xs);
      const rMaxX = Math.max(...xs);
      const rMinY = Math.min(...ys);
      const rMaxY = Math.max(...ys);
      ctx.strokeStyle = fin.lineColor;
      ctx.lineWidth = 0.85;
      if (fin.pattern === 'plank') {
        ctx.beginPath();
        for (let y = rMinY; y <= rMaxY; y += 20) {
          const a = toPx(rMinX, y);
          const b = toPx(rMaxX, y);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
        ctx.stroke();
      } else if (fin.pattern === 'tile') {
        ctx.beginPath();
        for (let x = rMinX; x <= rMaxX; x += 45) {
          const a = toPx(x, rMinY);
          const b = toPx(x, rMaxY);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
        for (let y = rMinY; y <= rMaxY; y += 45) {
          const a = toPx(rMinX, y);
          const b = toPx(rMaxX, y);
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
        }
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Furniture (drawn below walls/openings if rug, otherwise above floor)
  for (const item of floor.furniture) {
    const pos = toPx(item.x, item.y);
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.rotate((item.rotation * Math.PI) / 180);
    ctx.scale(scale, scale);
    drawFurnitureSymbol(ctx, item.catalogId, item.widthCm, item.depthCm, item.finish, {
      bw,
      lineWidth: 1.25 / scale,
    });
    ctx.restore();
  }

  // Walls
  const wallMap = new Map(floor.walls.map((w) => [w.id, w]));
  for (const wall of floor.walls) {
    const preset = WALL_PRESETS.find((p) => p.id === wall.wallType) || WALL_PRESETS[2];
    const n = wallNormal(wall);
    const ht = wall.thicknessCm / 2;
    const pts = [
      toPx(wall.a.x + n.x * ht, wall.a.y + n.y * ht),
      toPx(wall.b.x + n.x * ht, wall.b.y + n.y * ht),
      toPx(wall.b.x - n.x * ht, wall.b.y - n.y * ht),
      toPx(wall.a.x - n.x * ht, wall.a.y - n.y * ht),
    ];
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.closePath();
    ctx.fillStyle = bw ? '#dcdcdc' : preset.fill;
    ctx.fill();
    ctx.strokeStyle = bw ? '#222222' : preset.stroke;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  // Openings
  for (const op of floor.openings) {
    const wall = wallMap.get(op.wallId);
    if (!wall) continue;
    const u = wallUnit(wall);
    const n = wallNormal(wall);
    const ht = wall.thicknessCm / 2 + 1.2;
    const s0 = op.offsetCm - op.widthCm / 2;
    const s1 = op.offsetCm + op.widthCm / 2;
    const p0 = { x: wall.a.x + u.x * s0, y: wall.a.y + u.y * s0 };
    const p1 = { x: wall.a.x + u.x * s1, y: wall.a.y + u.y * s1 };

    // White cutout
    const gap = [
      toPx(p0.x + n.x * ht, p0.y + n.y * ht),
      toPx(p1.x + n.x * ht, p1.y + n.y * ht),
      toPx(p1.x - n.x * ht, p1.y - n.y * ht),
      toPx(p0.x - n.x * ht, p0.y - n.y * ht),
    ];
    ctx.beginPath();
    ctx.moveTo(gap[0].x, gap[0].y);
    ctx.lineTo(gap[1].x, gap[1].y);
    ctx.lineTo(gap[2].x, gap[2].y);
    ctx.lineTo(gap[3].x, gap[3].y);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    const style = findOpeningStyle(op.styleId, op.kind);

    if (op.kind === 'window') {
      ctx.strokeStyle = bw ? '#222222' : '#35669a';
      ctx.lineWidth = 1.2;
      for (const f of [-0.7, 0, 0.7]) {
        const a = toPx(p0.x + n.x * ht * f, p0.y + n.y * ht * f);
        const b = toPx(p1.x + n.x * ht * f, p1.y + n.y * ht * f);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      // Jamb caps
      for (const pt of [p0, p1]) {
        const a = toPx(pt.x + n.x * ht, pt.y + n.y * ht);
        const b = toPx(pt.x - n.x * ht, pt.y - n.y * ht);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    } else if (op.kind === 'door') {
      const swingDir = op.swing === 'inward' ? 1 : -1;
      const hingePt = op.hinge === 'left' ? p0 : p1;
      const latchPt = op.hinge === 'left' ? p1 : p0;
      ctx.strokeStyle = '#26292e';
      if (style.variant === 'double') {
        const halfW = op.widthCm / 2;
        for (const [hPt, lPt] of [
          [p0, { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 }],
          [p1, { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 }],
        ]) {
          const leafEnd = { x: hPt.x + n.x * halfW * swingDir, y: hPt.y + n.y * halfW * swingDir };
          const hp = toPx(hPt.x, hPt.y);
          const lp = toPx(leafEnd.x, leafEnd.y);
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(hp.x, hp.y);
          ctx.lineTo(lp.x, lp.y);
          ctx.stroke();
          ctx.lineWidth = 0.9;
          ctx.setLineDash([4, 3]);
          const a0 = Math.atan2(lPt.y - hPt.y, lPt.x - hPt.x);
          const a1 = Math.atan2(leafEnd.y - hPt.y, leafEnd.x - hPt.x);
          const diff = ((a1 - a0 + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
          ctx.beginPath();
          ctx.arc(hp.x, hp.y, halfW * scale, a0, a0 + diff, diff < 0);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      } else if (style.variant === 'sliding' || style.variant === 'sliding-double') {
        const a = toPx(p0.x + n.x * 2, p0.y + n.y * 2);
        const b = toPx(p1.x + n.x * 2, p1.y + n.y * 2);
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(m.x + 8, m.y);
        ctx.stroke();
        const a2 = toPx(p0.x - n.x * 2, p0.y - n.y * 2);
        const b2 = toPx(p1.x - n.x * 2, p1.y - n.y * 2);
        ctx.beginPath();
        ctx.moveTo((a2.x + b2.x) / 2 - 8, (a2.y + b2.y) / 2);
        ctx.lineTo(b2.x, b2.y);
        ctx.stroke();
      } else {
        const openRad = ((op.openAngle ?? 90) * Math.PI) / 180;
        const baseAng = Math.atan2(latchPt.y - hingePt.y, latchPt.x - hingePt.x);
        const targetAng = Math.atan2(n.y * swingDir, n.x * swingDir);
        const fullDiff = ((targetAng - baseAng + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        const leafAng = baseAng + (fullDiff >= 0 ? openRad : -openRad);
        const leafEnd = {
          x: hingePt.x + Math.cos(leafAng) * op.widthCm,
          y: hingePt.y + Math.sin(leafAng) * op.widthCm,
        };
        const hp = toPx(hingePt.x, hingePt.y);
        const lp = toPx(leafEnd.x, leafEnd.y);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(hp.x, hp.y);
        ctx.lineTo(lp.x, lp.y);
        ctx.stroke();
        if (openRad > 0.05) {
          ctx.lineWidth = 0.9;
          ctx.strokeStyle = '#6b7280';
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.arc(hp.x, hp.y, op.widthCm * scale, baseAng, leafAng, fullDiff < 0);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }
  }

  // Room labels & areas
  if (options.includeLabels) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const room of floor.rooms) {
      const c = polygonCentroid(room.polygon);
      const cp = toPx(c.x, c.y);
      ctx.fillStyle = '#1f2937';
      ctx.font = '600 13px Inter, system-ui, sans-serif';
      ctx.fillText(room.name, cp.x, cp.y - 8);
      ctx.fillStyle = '#6b7280';
      ctx.font = '500 11px "JetBrains Mono", monospace';
      ctx.fillText(formatArea(room.areaCm2, plan.units), cp.x, cp.y + 9);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  // Wall outer & opening split dimensions
  if (options.includeDimensions) {
    ctx.font = '500 10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const wall of floor.walls) {
      const len = wallLength(wall);
      if (len < 15) continue;
      const u = wallUnit(wall);
      const n = wallNormal(wall);
      const outN = { x: -n.x, y: -n.y };
      const dimOffset = wall.thicknessCm / 2 + 24;
      const spans = getWallOpeningSpans(wall, floor.openings);
      const d0 = toPx(wall.a.x + outN.x * dimOffset, wall.a.y + outN.y * dimOffset);
      const d1 = toPx(wall.b.x + outN.x * dimOffset, wall.b.y + outN.y * dimOffset);

      ctx.strokeStyle = '#9ca3af';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(d0.x, d0.y);
      ctx.lineTo(d1.x, d1.y);
      ctx.stroke();

      const drawSpanLabel = (s0: number, s1: number, off: number, color: string) => {
        const midS = (s0 + s1) / 2;
        const mp = toPx(
          wall.a.x + u.x * midS + outN.x * off,
          wall.a.y + u.y * midS + outN.y * off
        );
        const text = formatLength(s1 - s0, plan.units);
        const angle = Math.atan2(d1.y - d0.y, d1.x - d0.x);
        const readableAngle =
          angle > Math.PI / 2 || angle < -Math.PI / 2 ? angle + Math.PI : angle;
        ctx.save();
        ctx.translate(mp.x, mp.y);
        ctx.rotate(readableAngle);
        const tw = ctx.measureText(text).width + 8;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-tw / 2, -8, tw, 16);
        ctx.fillStyle = color;
        ctx.fillText(text, 0, 0);
        ctx.restore();
      };

      if (spans.length === 1) {
        drawSpanLabel(0, len, dimOffset, '#374151');
      } else {
        for (const sp of spans) {
          if (sp.lengthCm >= 20) {
            drawSpanLabel(sp.startCm, sp.endCm, dimOffset, sp.isOpening ? (bw ? '#111' : '#2563eb') : '#4b5563');
          }
        }
        // Overall outer line
        const outerOff = dimOffset + 22;
        const o0 = toPx(wall.a.x + outN.x * outerOff, wall.a.y + outN.y * outerOff);
        const o1 = toPx(wall.b.x + outN.x * outerOff, wall.b.y + outN.y * outerOff);
        ctx.beginPath();
        ctx.moveTo(o0.x, o0.y);
        ctx.lineTo(o1.x, o1.y);
        ctx.stroke();
        drawSpanLabel(0, len, outerOff, '#1f2937');
      }
    }
    for (const dim of floor.dimensions) {
      const len = Math.hypot(dim.b.x - dim.a.x, dim.b.y - dim.a.y);
      if (!len) continue;
      const nx = -(dim.b.y - dim.a.y) / len * dim.offsetCm;
      const ny = (dim.b.x - dim.a.x) / len * dim.offsetCm;
      const a = toPx(dim.a.x + nx, dim.a.y + ny);
      const b = toPx(dim.b.x + nx, dim.b.y + ny);
      ctx.strokeStyle = '#4b5563'; ctx.beginPath();
      ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      ctx.fillStyle = '#374151';
      ctx.fillText(formatLength(len, plan.units), (a.x + b.x) / 2, (a.y + b.y) / 2 - 9);
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  ctx.restore();

  // Bottom footer / item schedule
  const footerTop = baseH - margin - scheduleH;
  ctx.strokeStyle = '#d4d7dc';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(margin, footerTop);
  ctx.lineTo(baseW - margin, footerTop);
  ctx.stroke();

  if (scheduleItems.length > 0) {
    ctx.fillStyle = '#181b20';
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    ctx.fillText(
      `Lista de elementos (${scheduleItems.length})`,
      margin + 18,
      footerTop + 22
    );

    const colW = (baseW - margin * 2 - 36) / 3;
    ctx.font = '400 11px Inter, system-ui, sans-serif';
    scheduleItems.slice(0, 12).forEach((item, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const x = margin + 18 + col * colW;
      const y = footerTop + 42 + row * 19;
      ctx.fillStyle = '#374151';
      const dims = `${formatLength(item.widthCm, plan.units)} × ${formatLength(item.depthCm, plan.units)}`;
      ctx.fillText(`${idx + 1}. ${item.name}`, x, y);
      ctx.fillStyle = '#6b7280';
      ctx.font = '400 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(dims, x + colW - 20, y);
      ctx.textAlign = 'left';
      ctx.font = '400 11px Inter, system-ui, sans-serif';
    });
  } else {
    ctx.fillStyle = '#6b7280';
    ctx.font = '400 11px Inter, system-ui, sans-serif';
    ctx.fillText('SpacePlanner 2D · Hoja lista para impresión', margin + 18, footerTop + 21);
  }

  ctx.restore();
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportPlanAsPng(plan: Plan, options: ExportOptions): Promise<void> {
  const canvas = document.createElement('canvas');
  renderArchitecturalSheet(canvas, plan, options, 2);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png')
  );
  if (!blob) throw new Error("No se pudo generar PNG.");
  if (blob) {
    const safeName = (plan.name || 'plano').trim().replace(/\s+/g, '_');
    downloadBlob(blob, `${safeName}.png`);
  }
}

export function exportPlanAsJson(plan: Plan): void {
  const blob = new Blob([JSON.stringify(portablePlan(plan), null, 2)], { type: 'application/json' });
  const safeName = (plan.name || 'plano').trim().replace(/\s+/g, '_');
  downloadBlob(blob, `${safeName}.spaceplanner.json`);
}

/** Export the visible editor snapshot, without sending access/revision metadata. */
export async function requestBackendPdf(plan: Plan, options: ExportOptions): Promise<Blob> {
  const response = await fetch('/api/export/pdf', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ plan: portablePlan(plan), options }),
  });
  if (!response.ok) throw new Error(`No se pudo exportar PDF (HTTP ${response.status}).`);
  return response.blob();
}

function portablePlan(plan: Plan): Plan {
  const { id, name, planType, units, pinned, gridStepCm, activeFloorId, layers, floors, createdAt, updatedAt } = plan;
  return { id, name, planType, units, pinned, gridStepCm, activeFloorId, layers, floors, createdAt, updatedAt };
}
