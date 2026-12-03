import type {
  Floor,
  FurnitureItem,
  Opening,
  Point,
  Room,
  Wall,
  WallType,
} from '../types/plan';

export function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Math.random().toString(36).slice(2, 11)}-${Date.now().toString(36)}`;
}

export function dist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function wallLength(w: Wall): number {
  return dist(w.a, w.b);
}

export function wallUnit(w: Wall): Point {
  const len = wallLength(w);
  if (len < 1e-6) return { x: 1, y: 0 };
  return { x: (w.b.x - w.a.x) / len, y: (w.b.y - w.a.y) / len };
}

/** Right-hand normal (points inward for clockwise loops in screen Y-down coords) */
export function wallNormal(w: Wall): Point {
  const u = wallUnit(w);
  return { x: -u.y, y: u.x };
}

export function projectPointOnSegment(
  pt: Point,
  a: Point,
  b: Point
): { t: number; offsetCm: number; distCm: number; point: Point } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    return { t: 0, offsetCm: 0, distCm: dist(pt, a), point: { ...a } };
  }
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
  const px = a.x + t * dx;
  const py = a.y + t * dy;
  const len = Math.sqrt(lenSq);
  return {
    t,
    offsetCm: t * len,
    distCm: Math.hypot(pt.x - px, pt.y - py),
    point: { x: px, y: py },
  };
}

export function polygonSignedArea(poly: Point[]): number {
  if (poly.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i];
    const p2 = poly[(i + 1) % poly.length];
    sum += p1.x * p2.y - p2.x * p1.y;
  }
  return sum / 2;
}

export function polygonArea(poly: Point[]): number {
  return Math.abs(polygonSignedArea(poly));
}

export function polygonCentroid(poly: Point[]): Point {
  if (poly.length === 0) return { x: 0, y: 0 };
  let x = 0;
  let y = 0;
  for (const p of poly) {
    x += p.x;
    y += p.y;
  }
  return { x: x / poly.length, y: y / poly.length };
}

export function pointInPolygon(pt: Point, poly: Point[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Create 4 clockwise walls for a rectangular room centered at (cx, cy) */
export function createRectangleRoomWalls(
  widthCm: number,
  depthCm: number,
  cx: number,
  cy: number,
  thicknessCm: number,
  heightCm: number,
  wallType: WallType
): Wall[] {
  const x0 = cx - widthCm / 2;
  const y0 = cy - depthCm / 2;
  const x1 = cx + widthCm / 2;
  const y1 = cy + depthCm / 2;
  return [
    { id: uid(), a: { x: x0, y: y0 }, b: { x: x1, y: y0 }, thicknessCm, heightCm, wallType },
    { id: uid(), a: { x: x1, y: y0 }, b: { x: x1, y: y1 }, thicknessCm, heightCm, wallType },
    { id: uid(), a: { x: x1, y: y1 }, b: { x: x0, y: y1 }, thicknessCm, heightCm, wallType },
    { id: uid(), a: { x: x0, y: y1 }, b: { x: x0, y: y0 }, thicknessCm, heightCm, wallType },
  ];
}

/**
 * Detect minimal closed wall loops (planar faces) using half-edge traversal.
 * Preserves existing room names/finishes by matching wallIds or centroids.
 */
export function detectClosedRooms(walls: Wall[], existingRooms: Room[] = []): Room[] {
  const validWalls = walls.filter((w) => wallLength(w) > 5);
  if (validWalls.length < 3) return [];

  // Cluster endpoints within tolerance
  const TOL = 3.0; // 3 cm vertex merge tolerance
  const vertices: Point[] = [];
  const findOrAddVertex = (p: Point): number => {
    for (let i = 0; i < vertices.length; i++) {
      if (dist(vertices[i], p) <= TOL) return i;
    }
    vertices.push({ x: p.x, y: p.y });
    return vertices.length - 1;
  };

  interface HalfEdge {
    id: number;
    from: number;
    to: number;
    wallId: string;
    angle: number;
    twin: number;
  }

  const halfEdges: HalfEdge[] = [];
  const outgoing: number[][] = [];
  const ensureOutgoing = (v: number) => {
    while (outgoing.length <= v) outgoing.push([]);
  };

  const edgeKeys = new Set<string>();
  for (const w of validWalls) {
    const va = findOrAddVertex(w.a);
    const vb = findOrAddVertex(w.b);
    if (va === vb) continue;
    const key = va < vb ? `${va}-${vb}` : `${vb}-${va}`;
    if (edgeKeys.has(key)) continue;
    edgeKeys.add(key);

    ensureOutgoing(va);
    ensureOutgoing(vb);
    const e1 = halfEdges.length;
    const e2 = e1 + 1;
    halfEdges.push({
      id: e1,
      from: va,
      to: vb,
      wallId: w.id,
      angle: Math.atan2(vertices[vb].y - vertices[va].y, vertices[vb].x - vertices[va].x),
      twin: e2,
    });
    halfEdges.push({
      id: e2,
      from: vb,
      to: va,
      wallId: w.id,
      angle: Math.atan2(vertices[va].y - vertices[vb].y, vertices[va].x - vertices[vb].x),
      twin: e1,
    });
    outgoing[va].push(e1);
    outgoing[vb].push(e2);
  }

  // Sort outgoing half-edges at each vertex by angle ascending
  for (const list of outgoing) {
    list.sort((a, b) => halfEdges[a].angle - halfEdges[b].angle);
  }

  const visited = new Set<number>();
  const detectedPolys: { poly: Point[]; wallIds: string[]; area: number }[] = [];

  for (const startEdge of halfEdges) {
    if (visited.has(startEdge.id)) continue;
    const cycleEdges: HalfEdge[] = [];
    let curr: HalfEdge | undefined = startEdge;
    let steps = 0;
    let closed = false;

    while (curr && steps <= halfEdges.length) {
      if (visited.has(curr.id)) break;
      visited.add(curr.id);
      cycleEdges.push(curr);
      steps++;

      // At curr.to, find twin edge and take the PREVIOUS outgoing edge (minimal clockwise inner face in Y-down)
      const list: number[] | undefined = outgoing[curr.to];
      if (!list || list.length < 1) break;
      const twinIdx: number = list.indexOf(curr.twin);
      if (twinIdx === -1) break;
      const nextEdgeId: number = list[(twinIdx - 1 + list.length) % list.length];
      if (nextEdgeId === startEdge.id) {
        closed = true;
        break;
      }
      curr = halfEdges[nextEdgeId];
    }

    if (closed && cycleEdges.length >= 3) {
      // A dangling wall traverses both directions in the same face. Exclude
      // these bridge edges from the boundary (and from room wallIds).
      const edgeIds = new Set(cycleEdges.map((e) => e.id));
      const boundary = cycleEdges.filter((e) => !edgeIds.has(e.twin));
      const poly = boundary.map((e) => ({ ...vertices[e.from] }));
      const signedArea = polygonSignedArea(poly);
      // In Y-down coordinates, clockwise loops have positive signed area; the outer infinite face has negative area
      if (signedArea > 500) {
        detectedPolys.push({
          poly,
          wallIds: boundary.map((e) => e.wallId),
          area: signedArea,
        });
      }
    }
  }

  // Match detected rooms to existing rooms so custom names persist
  const usedExisting = new Set<string>();
  return detectedPolys.map((dp, idx) => {
    const centroid = polygonCentroid(dp.poly);
    let matched: Room | undefined;

    // 1. Match by wallIds overlap
    for (const er of existingRooms) {
      if (usedExisting.has(er.id)) continue;
      const shared = er.wallIds.filter((id) => dp.wallIds.includes(id)).length;
      if (shared >= Math.min(3, dp.wallIds.length)) {
        matched = er;
        break;
      }
    }
    // 2. Fallback: match by centroid containment
    if (!matched) {
      for (const er of existingRooms) {
        if (usedExisting.has(er.id)) continue;
        if (pointInPolygon(centroid, er.polygon) || dist(centroid, polygonCentroid(er.polygon)) < 80) {
          matched = er;
          break;
        }
      }
    }

    if (matched) {
      usedExisting.add(matched.id);
      return {
        ...matched,
        wallIds: dp.wallIds,
        polygon: dp.poly,
        areaCm2: dp.area,
      };
    }

    return {
      id: uid(),
      name: detectedPolys.length === 1 && existingRooms.length === 0 ? 'Habitación' : `Habitación ${idx + 1}`,
      wallIds: dp.wallIds,
      polygon: dp.poly,
      areaCm2: dp.area,
      floorFinish: 'default',
    };
  });
}

/**
 * Resize a wall to `newLengthCm` while keeping connected walls & rectangular rooms closed!
 * Moves endpoint `b` (and any walls touching `b`, plus parallel opposite walls in a rectangle).
 */
export function resizeWallKeepClosed(walls: Wall[], wallId: string, newLengthCm: number): Wall[] {
  const target = walls.find((w) => w.id === wallId);
  if (!target) return walls;
  const oldLen = wallLength(target);
  if (oldLen < 1 || newLengthCm < 20) return walls;

  const u = wallUnit(target);
  const delta = newLengthCm - oldLen;
  const shiftX = u.x * delta;
  const shiftY = u.y * delta;

  const TOL = 3.0;
  const movedPointKeys: Point[] = [{ ...target.b }];

  // Also include the other endpoint of any perpendicular wall starting at target.b
  // so rectangular rooms expand/shrink cleanly along the axis while staying rectangular!
  for (const w of walls) {
    if (w.id === wallId) continue;
    const wu = wallUnit(w);
    const dot = Math.abs(wu.x * u.x + wu.y * u.y);
    if (dot < 0.15) {
      // Perpendicular wall
      if (dist(w.a, target.b) <= TOL) {
        movedPointKeys.push({ ...w.b });
      } else if (dist(w.b, target.b) <= TOL) {
        movedPointKeys.push({ ...w.a });
      }
    }
  }

  const shouldShift = (p: Point): boolean =>
    movedPointKeys.some((mp) => dist(mp, p) <= TOL);

  return walls.map((w) => {
    const moveA = w.id !== wallId && shouldShift(w.a);
    const moveB = w.id === wallId || shouldShift(w.b);
    if (!moveA && !moveB) return w;
    return {
      ...w,
      a: moveA ? { x: w.a.x + shiftX, y: w.a.y + shiftY } : { ...w.a },
      b: moveB ? { x: w.b.x + shiftX, y: w.b.y + shiftY } : { ...w.b },
    };
  });
}

/** Clamp openings so they remain valid inside their host walls after wall edits */
export function clampOpeningsToWalls(openings: Opening[], walls: Wall[]): Opening[] {
  const byId = new Map(walls.map((w) => [w.id, w]));
  return openings
    .filter((o) => byId.has(o.wallId))
    .map((o) => {
      const w = byId.get(o.wallId)!;
      const len = wallLength(w);
      const padding = Math.min(5, len / 4);
      const maxWidth = Math.max(0.01, len - 2 * padding);
      const widthCm = Math.min(o.widthCm, maxWidth);
      const minOff = widthCm / 2 + padding;
      const maxOff = Math.max(minOff, len - widthCm / 2 - padding);
      const offsetCm = Math.max(minOff, Math.min(maxOff, o.offsetCm));
      return { ...o, widthCm, offsetCm };
    });
}

export interface WallSegmentSpan {
  startCm: number;
  endCm: number;
  lengthCm: number;
  isOpening: boolean;
  openingId?: string;
}

/** Split a wall into alternating solid & opening spans for crisp auto-dimension lines */
export function getWallOpeningSpans(wall: Wall, openings: Opening[]): WallSegmentSpan[] {
  const len = wallLength(wall);
  const hosted = openings
    .filter((o) => o.wallId === wall.id)
    .sort((a, b) => a.offsetCm - b.offsetCm);

  if (hosted.length === 0) {
    return [{ startCm: 0, endCm: len, lengthCm: len, isOpening: false }];
  }

  const spans: WallSegmentSpan[] = [];
  let cursor = 0;
  for (const op of hosted) {
    const s0 = Math.max(cursor, op.offsetCm - op.widthCm / 2);
    const s1 = Math.min(len, op.offsetCm + op.widthCm / 2);
    if (s0 - cursor > 1) {
      spans.push({ startCm: cursor, endCm: s0, lengthCm: s0 - cursor, isOpening: false });
    }
    if (s1 - s0 > 1) {
      spans.push({
        startCm: s0,
        endCm: s1,
        lengthCm: s1 - s0,
        isOpening: true,
        openingId: op.id,
      });
    }
    cursor = s1;
  }
  if (len - cursor > 1) {
    spans.push({ startCm: cursor, endCm: len, lengthCm: len - cursor, isOpening: false });
  }
  return spans;
}

export function getOrientedCorners(
  cx: number,
  cy: number,
  w: number,
  d: number,
  rotDeg: number
): Point[] {
  const rad = (rotDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const hw = w / 2;
  const hd = d / 2;
  const local: Point[] = [
    { x: -hw, y: -hd },
    { x: hw, y: -hd },
    { x: hw, y: hd },
    { x: -hw, y: hd },
  ];
  return local.map((p) => ({
    x: cx + p.x * c - p.y * s,
    y: cy + p.x * s + p.y * c,
  }));
}

export function getFurnitureAABB(item: FurnitureItem): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  const corners = getOrientedCorners(item.x, item.y, item.widthCm, item.depthCm, item.rotation);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of corners) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

export function pointInFurniture(pt: Point, item: FurnitureItem, paddingCm = 0): boolean {
  const rad = (-item.rotation * Math.PI) / 180;
  const dx = pt.x - item.x;
  const dy = pt.y - item.y;
  const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
  return (
    Math.abs(lx) <= item.widthCm / 2 + paddingCm &&
    Math.abs(ly) <= item.depthCm / 2 + paddingCm
  );
}

export interface SpacingGuide {
  from: Point;
  to: Point;
  distanceCm: number;
  orientation: 'h' | 'v';
}

/**
 * Compute live blue spacing guides from a selected/dragging furniture item
 * to the nearest horizontal and vertical walls or adjacent furniture edges!
 */
export function computeSpacingGuides(item: FurnitureItem, floor: Floor): SpacingGuide[] {
  const box = getFurnitureAABB(item);
  const midX = (box.minX + box.maxX) / 2;
  const midY = (box.minY + box.maxY) / 2;

  let bestLeft: { x: number; d: number } | null = null;
  let bestRight: { x: number; d: number } | null = null;
  let bestTop: { y: number; d: number } | null = null;
  let bestBottom: { y: number; d: number } | null = null;

  // Check axis-aligned or near-axis walls
  for (const w of floor.walls) {
    const halfT = w.thicknessCm / 2;
    const isVert = Math.abs(w.a.x - w.b.x) < 3;
    const isHoriz = Math.abs(w.a.y - w.b.y) < 3;

    if (isVert) {
      const wy0 = Math.min(w.a.y, w.b.y);
      const wy1 = Math.max(w.a.y, w.b.y);
      if (midY >= wy0 - 15 && midY <= wy1 + 15) {
        const wx = (w.a.x + w.b.x) / 2;
        if (wx + halfT <= box.minX + 1) {
          const d = box.minX - (wx + halfT);
          if (d >= 0 && (!bestLeft || d < bestLeft.d)) bestLeft = { x: wx + halfT, d };
        }
        if (wx - halfT >= box.maxX - 1) {
          const d = wx - halfT - box.maxX;
          if (d >= 0 && (!bestRight || d < bestRight.d)) bestRight = { x: wx - halfT, d };
        }
      }
    }
    if (isHoriz) {
      const wx0 = Math.min(w.a.x, w.b.x);
      const wx1 = Math.max(w.a.x, w.b.x);
      if (midX >= wx0 - 15 && midX <= wx1 + 15) {
        const wy = (w.a.y + w.b.y) / 2;
        if (wy + halfT <= box.minY + 1) {
          const d = box.minY - (wy + halfT);
          if (d >= 0 && (!bestTop || d < bestTop.d)) bestTop = { y: wy + halfT, d };
        }
        if (wy - halfT >= box.maxY - 1) {
          const d = wy - halfT - box.maxY;
          if (d >= 0 && (!bestBottom || d < bestBottom.d)) bestBottom = { y: wy - halfT, d };
        }
      }
    }
  }

  // Also check other furniture items with overlapping span
  for (const other of floor.furniture) {
    if (other.id === item.id) continue;
    const ob = getFurnitureAABB(other);
    const overlapY = Math.min(box.maxY, ob.maxY) - Math.max(box.minY, ob.minY) > 5;
    const overlapX = Math.min(box.maxX, ob.maxX) - Math.max(box.minX, ob.minX) > 5;

    if (overlapY) {
      if (ob.maxX <= box.minX + 1) {
        const d = box.minX - ob.maxX;
        if (d >= 0 && (!bestLeft || d < bestLeft.d)) bestLeft = { x: ob.maxX, d };
      }
      if (ob.minX >= box.maxX - 1) {
        const d = ob.minX - box.maxX;
        if (d >= 0 && (!bestRight || d < bestRight.d)) bestRight = { x: ob.minX, d };
      }
    }
    if (overlapX) {
      if (ob.maxY <= box.minY + 1) {
        const d = box.minY - ob.maxY;
        if (d >= 0 && (!bestTop || d < bestTop.d)) bestTop = { y: ob.maxY, d };
      }
      if (ob.minY >= box.maxY - 1) {
        const d = ob.minY - box.maxY;
        if (d >= 0 && (!bestBottom || d < bestBottom.d)) bestBottom = { y: ob.minY, d };
      }
    }
  }

  const guides: SpacingGuide[] = [];
  if (bestLeft && bestLeft.d > 1) {
    guides.push({
      from: { x: bestLeft.x, y: midY },
      to: { x: box.minX, y: midY },
      distanceCm: bestLeft.d,
      orientation: 'h',
    });
  }
  if (bestRight && bestRight.d > 1) {
    guides.push({
      from: { x: box.maxX, y: midY },
      to: { x: bestRight.x, y: midY },
      distanceCm: bestRight.d,
      orientation: 'h',
    });
  }
  if (bestTop && bestTop.d > 1) {
    guides.push({
      from: { x: midX, y: bestTop.y },
      to: { x: midX, y: box.minY },
      distanceCm: bestTop.d,
      orientation: 'v',
    });
  }
  if (bestBottom && bestBottom.d > 1) {
    guides.push({
      from: { x: midX, y: box.maxY },
      to: { x: midX, y: bestBottom.y },
      distanceCm: bestBottom.d,
      orientation: 'v',
    });
  }
  return guides;
}

/**
 * Split any wall whose interior contains `pt` (within `tolCm`) into two collinear segments,
 * migrating hosted openings cleanly to the matching half. Enables T-junction partition walls
 * to immediately form closed rooms!
 */
export function splitWallsAtPoint(
  walls: Wall[],
  openings: Opening[],
  pt: Point,
  tolCm = 4.0
): { walls: Wall[]; openings: Opening[] } {
  let nextWalls: Wall[] = [];
  let nextOpenings = openings.map((o) => ({ ...o }));
  let changed = false;

  for (const w of walls) {
    const len = wallLength(w);
    if (len < 20) {
      nextWalls.push(w);
      continue;
    }
    const proj = projectPointOnSegment(pt, w.a, w.b);
    // Must lie strictly in the interior (not near endpoints)
    if (proj.distCm <= tolCm && proj.offsetCm > 8 && proj.offsetCm < len - 8) {
      changed = true;
      const splitPt = { x: proj.point.x, y: proj.point.y };
      const w1: Wall = { ...w, id: uid(), a: { ...w.a }, b: { ...splitPt } };
      const w2: Wall = { ...w, id: uid(), a: { ...splitPt }, b: { ...w.b } };
      nextWalls.push(w1, w2);

      // Re-host openings from original wall onto w1 or w2
      const remapped: Opening[] = [];
      for (const op of nextOpenings) {
        if (op.wallId !== w.id) {
          remapped.push(op);
        } else if (op.offsetCm <= proj.offsetCm) {
          remapped.push({ ...op, wallId: w1.id });
        } else {
          remapped.push({ ...op, wallId: w2.id, offsetCm: op.offsetCm - proj.offsetCm });
        }
      }
      nextOpenings = remapped;
    } else {
      nextWalls.push(w);
    }
  }

  if (!changed) return { walls, openings };
  return { walls: nextWalls, openings: clampOpeningsToWalls(nextOpenings, nextWalls) };
}

/**
 * Snap a drawing point to existing wall endpoints, wall midpoints, or wall interiors (T-junctions).
 */
export function findWallSnapTarget(
  pt: Point,
  walls: Wall[],
  thresholdCm: number
): { point: Point; kind: 'endpoint' | 'midpoint' | 'edge' } | null {
  // 1. Endpoints have highest priority
  let bestEnd: { point: Point; d: number } | null = null;
  for (const w of walls) {
    const da = dist(pt, w.a);
    if (da <= thresholdCm && (!bestEnd || da < bestEnd.d)) {
      bestEnd = { point: { ...w.a }, d: da };
    }
    const db = dist(pt, w.b);
    if (db <= thresholdCm && (!bestEnd || db < bestEnd.d)) {
      bestEnd = { point: { ...w.b }, d: db };
    }
  }
  if (bestEnd) return { point: bestEnd.point, kind: 'endpoint' };

  // 2. Wall midpoints
  let bestMid: { point: Point; d: number } | null = null;
  for (const w of walls) {
    const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
    const dm = dist(pt, mid);
    if (dm <= thresholdCm * 0.9 && (!bestMid || dm < bestMid.d)) {
      bestMid = { point: mid, d: dm };
    }
  }
  if (bestMid) return { point: bestMid.point, kind: 'midpoint' };

  // 3. Projection along wall segment (T-junction)
  let bestEdge: { point: Point; d: number } | null = null;
  for (const w of walls) {
    const proj = projectPointOnSegment(pt, w.a, w.b);
    if (proj.distCm <= thresholdCm * 0.85 && (!bestEdge || proj.distCm < bestEdge.d)) {
      bestEdge = { point: proj.point, d: proj.distCm };
    }
  }
  if (bestEdge) return { point: bestEdge.point, kind: 'edge' };

  return null;
}

export interface AlignmentLine {
  from: Point;
  to: Point;
}

/**
 * Magnetic flush-to-wall & furniture center/edge alignment snapping while dragging furniture!
 */
export function computeMagneticFurniturePos(
  item: FurnitureItem,
  proposed: Point,
  floor: Floor,
  snapDistCm = 10
): { x: number; y: number; alignLines: AlignmentLine[] } {
  const candidate: FurnitureItem = { ...item, x: proposed.x, y: proposed.y };
  const box = getFurnitureAABB(candidate);
  const halfW = (box.maxX - box.minX) / 2;
  const halfH = (box.maxY - box.minY) / 2;

  let dx = 0;
  let dy = 0;
  let bestDx = snapDistCm + 1;
  let bestDy = snapDistCm + 1;
  let snappedXLine: AlignmentLine | null = null;
  let snappedYLine: AlignmentLine | null = null;

  // 1. Snap flush against interior faces of axis-aligned walls (with 2 cm baseboard clearance)
  const WALL_CLEARANCE = 2.0;
  for (const w of floor.walls) {
    const ht = w.thicknessCm / 2 + WALL_CLEARANCE;
    if (Math.abs(w.a.x - w.b.x) < 3) {
      const wy0 = Math.min(w.a.y, w.b.y);
      const wy1 = Math.max(w.a.y, w.b.y);
      if (proposed.y >= wy0 - 10 && proposed.y <= wy1 + 10) {
        const wx = (w.a.x + w.b.x) / 2;
        const leftFace = wx + ht;
        const rightFace = wx - ht;
        const errLeft = leftFace - (proposed.x - halfW);
        if (Math.abs(errLeft) < bestDx) {
          bestDx = Math.abs(errLeft);
          dx = errLeft;
          snappedXLine = null;
        }
        const errRight = rightFace - (proposed.x + halfW);
        if (Math.abs(errRight) < bestDx) {
          bestDx = Math.abs(errRight);
          dx = errRight;
          snappedXLine = null;
        }
      }
    }
    if (Math.abs(w.a.y - w.b.y) < 3) {
      const wx0 = Math.min(w.a.x, w.b.x);
      const wx1 = Math.max(w.a.x, w.b.x);
      if (proposed.x >= wx0 - 10 && proposed.x <= wx1 + 10) {
        const wy = (w.a.y + w.b.y) / 2;
        const topFace = wy + ht;
        const botFace = wy - ht;
        const errTop = topFace - (proposed.y - halfH);
        if (Math.abs(errTop) < bestDy) {
          bestDy = Math.abs(errTop);
          dy = errTop;
          snappedYLine = null;
        }
        const errBot = botFace - (proposed.y + halfH);
        if (Math.abs(errBot) < bestDy) {
          bestDy = Math.abs(errBot);
          dy = errBot;
          snappedYLine = null;
        }
      }
    }
  }

  // 2. Center-to-center alignment snap with other furniture
  for (const other of floor.furniture) {
    if (other.id === item.id) continue;
    const errCx = other.x - proposed.x;
    if (Math.abs(errCx) < bestDx) {
      bestDx = Math.abs(errCx);
      dx = errCx;
      snappedXLine = {
        from: { x: other.x, y: Math.min(other.y, proposed.y) - 40 },
        to: { x: other.x, y: Math.max(other.y, proposed.y) + 40 },
      };
    }
    const errCy = other.y - proposed.y;
    if (Math.abs(errCy) < bestDy) {
      bestDy = Math.abs(errCy);
      dy = errCy;
      snappedYLine = {
        from: { x: Math.min(other.x, proposed.x) - 40, y: other.y },
        to: { x: Math.max(other.x, proposed.x) + 40, y: other.y },
      };
    }
  }

  const alignLines: AlignmentLine[] = [];
  if (bestDx <= snapDistCm && snappedXLine) alignLines.push(snappedXLine);
  if (bestDy <= snapDistCm && snappedYLine) alignLines.push(snappedYLine);

  return {
    x: proposed.x + (bestDx <= snapDistCm ? dx : 0),
    y: proposed.y + (bestDy <= snapDistCm ? dy : 0),
    alignLines,
  };
}

export function getFloorBounds(floor: Floor): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  isEmpty: boolean;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const w of floor.walls) {
    const pad = w.thicknessCm / 2;
    minX = Math.min(minX, w.a.x - pad, w.b.x - pad);
    minY = Math.min(minY, w.a.y - pad, w.b.y - pad);
    maxX = Math.max(maxX, w.a.x + pad, w.b.x + pad);
    maxY = Math.max(maxY, w.a.y + pad, w.b.y + pad);
  }
  for (const f of floor.furniture) {
    const b = getFurnitureAABB(f);
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }
  for (const dim of floor.dimensions) {
    const len = dist(dim.a, dim.b);
    const dx = len ? -(dim.b.y - dim.a.y) / len * dim.offsetCm : 0;
    const dy = len ? (dim.b.x - dim.a.x) / len * dim.offsetCm : 0;
    for (const pt of [dim.a, dim.b, { x: dim.a.x + dx, y: dim.a.y + dy }, { x: dim.b.x + dx, y: dim.b.y + dy }]) {
      minX = Math.min(minX, pt.x); minY = Math.min(minY, pt.y);
      maxX = Math.max(maxX, pt.x); maxY = Math.max(maxY, pt.y);
    }
  }
  if (!Number.isFinite(minX)) {
    return { minX: -250, minY: -200, maxX: 250, maxY: 200, isEmpty: true };
  }
  return { minX, minY, maxX, maxY, isEmpty: false };
}
