import type {
  ArtemusProject,
  GeometriaEspacio,
  OrientacionAbertura,
  VersionLayout,
} from '../types/artemus';
import { DEFAULT_LAYERS, type Floor, type Opening, type Plan, type Point, type Room, type Wall } from '../types/plan';

// Artemus geometry is in meters with y = 0 at the street; SpacePlanner works in centimeters.
// `artemusVersionToSpacePlan` opens a version in the editor (US-05), and
// `spacePlanToArtemusSpaces` turns the edited plan back into spaces (US-06).

const FLOOR_FINISH_BY_ZONE: Record<string, string> = {
  social: '#f5f0e6',
  privada: '#eef2f9',
  servicio: '#ebf5f0',
  circulacion: '#f1f5f9',
};

export const EXTERIOR_WALL_CM = 15;
export const INTERIOR_WALL_CM = 12;
const WALL_HEIGHT_CM = 280;
const FLOOR_HEIGHT_CM = 300;
/** Two coordinates closer than this (cm) are the same line or point. */
const SNAP_CM = 1;

function toCm(meters: number): number {
  return Math.round(meters * 1000) / 10;
}

function toMeters(centimeters: number): number {
  return Math.round(centimeters) / 100;
}

export function floorLabel(planta: number): string {
  return planta === 1 ? 'Planta baja' : `Planta ${planta}`;
}

interface Rect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function rectCm(espacio: GeometriaEspacio): Rect {
  return {
    x1: toCm(espacio.x),
    y1: toCm(espacio.y),
    x2: toCm(espacio.x + espacio.ancho),
    y2: toCm(espacio.y + espacio.alto),
  };
}

/** One edge of a room: a stretch [from, to] of a horizontal (y = line) or vertical (x = line) line. */
interface Edge {
  orientation: OrientacionAbertura;
  line: number;
  from: number;
  to: number;
}

function edgesOf(rect: Rect): Edge[] {
  return [
    { orientation: 'horizontal', line: rect.y1, from: rect.x1, to: rect.x2 },
    { orientation: 'vertical', line: rect.x2, from: rect.y1, to: rect.y2 },
    { orientation: 'horizontal', line: rect.y2, from: rect.x1, to: rect.x2 },
    { orientation: 'vertical', line: rect.x1, from: rect.y1, to: rect.y2 },
  ];
}

function lineKey(orientation: OrientacionAbertura, line: number): string {
  return `${orientation}:${Math.round(line / SNAP_CM)}`;
}

function point(orientation: OrientacionAbertura, line: number, along: number): Point {
  return orientation === 'horizontal' ? { x: along, y: line } : { x: line, y: along };
}

export function wallLengthCm(wall: Wall): number {
  return Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
}

interface FloorWalls {
  walls: Wall[];
  /** Wall ids per room id, in edge order. */
  wallIdsByRoom: Map<string, string[]>;
}

/**
 * Close every room with walls, sharing one wall wherever two rooms touch.
 *
 * Edges on the same line are cut at every room corner on that line, so a wall
 * shared over only part of its length (a corridor along several rooms) is still
 * a single wall. Two adjacent rooms give 7 walls, not 8.
 */
function buildWalls(espacios: GeometriaEspacio[], planta: number): FloorWalls {
  const edgesByRoom = espacios.map((espacio) => ({ id: espacio.id, edges: edgesOf(rectCm(espacio)) }));

  const breakpoints = new Map<string, number[]>();
  for (const { edges } of edgesByRoom) {
    for (const edge of edges) {
      const key = lineKey(edge.orientation, edge.line);
      const points = breakpoints.get(key) ?? [];
      points.push(edge.from, edge.to);
      breakpoints.set(key, points);
    }
  }

  const walls = new Map<string, Wall & { rooms: number }>();
  const wallIdsByRoom = new Map<string, string[]>();
  for (const { id, edges } of edgesByRoom) {
    const ids: string[] = [];
    for (const edge of edges) {
      const key = lineKey(edge.orientation, edge.line);
      const cuts = [...new Set(breakpoints.get(key) ?? [])]
        .filter((p) => p > edge.from + SNAP_CM / 2 && p < edge.to - SNAP_CM / 2)
        .sort((a, b) => a - b);
      const stops = [edge.from, ...cuts, edge.to];
      for (let i = 0; i < stops.length - 1; i += 1) {
        const segmentKey = `${key}:${Math.round(stops[i] / SNAP_CM)}:${Math.round(stops[i + 1] / SNAP_CM)}`;
        let wall = walls.get(segmentKey);
        if (!wall) {
          wall = {
            id: `w-p${planta}-${walls.size + 1}`,
            a: point(edge.orientation, edge.line, stops[i]),
            b: point(edge.orientation, edge.line, stops[i + 1]),
            thicknessCm: EXTERIOR_WALL_CM,
            heightCm: WALL_HEIGHT_CM,
            wallType: 'brick',
            rooms: 0,
          };
          walls.set(segmentKey, wall);
        }
        wall.rooms += 1;
        ids.push(wall.id);
      }
    }
    wallIdsByRoom.set(id, ids);
  }

  return {
    walls: [...walls.values()].map(({ rooms, ...wall }) => ({
      ...wall,
      thicknessCm: rooms > 1 ? INTERIOR_WALL_CM : EXTERIOR_WALL_CM,
    })),
    wallIdsByRoom,
  };
}

/** The wall that holds an opening, and where its center falls along that wall. */
function hostWall(
  walls: Wall[],
  orientation: OrientacionAbertura,
  center: Point,
): { wall: Wall; offsetCm: number } | null {
  let best: { wall: Wall; offsetCm: number; distance: number } | null = null;
  for (const wall of walls) {
    const horizontal = Math.abs(wall.b.y - wall.a.y) < SNAP_CM;
    if (horizontal !== (orientation === 'horizontal')) continue;
    const line = horizontal ? wall.a.y : wall.a.x;
    const along = horizontal ? center.x : center.y;
    const start = horizontal ? Math.min(wall.a.x, wall.b.x) : Math.min(wall.a.y, wall.b.y);
    const end = horizontal ? Math.max(wall.a.x, wall.b.x) : Math.max(wall.a.y, wall.b.y);
    const distance = Math.abs((horizontal ? center.y : center.x) - line);
    if (distance > 5 || along < start - SNAP_CM || along > end + SNAP_CM) continue;
    if (!best || distance < best.distance) {
      const origin = horizontal ? wall.a.x : wall.a.y;
      best = { wall, offsetCm: Math.abs(along - origin), distance };
    }
  }
  return best && { wall: best.wall, offsetCm: best.offsetCm };
}

/** Keep the opening inside its wall: shrink it if needed and keep the center clear of the ends. */
function fitOpening(wall: Wall, offsetCm: number, widthCm: number): { offsetCm: number; widthCm: number } {
  const length = wallLengthCm(wall);
  const width = Math.min(widthCm, Math.max(10, length - 10));
  const half = width / 2;
  return {
    offsetCm: Math.round(Math.min(length - half, Math.max(half, offsetCm)) * 10) / 10,
    widthCm: Math.round(width * 10) / 10,
  };
}

function openingCenter(x: number, y: number, ancho: number, orientation: OrientacionAbertura): Point {
  return orientation === 'horizontal'
    ? { x: toCm(x + ancho / 2), y: toCm(y) }
    : { x: toCm(x), y: toCm(y + ancho / 2) };
}

/**
 * Convert an Artemus layout version into a SpacePlanner plan: one Floor per
 * planta with closed rooms, shared walls deduplicated, and every door, open
 * passage (`passthrough`) and window hosted on its wall with a valid offset and
 * width. The passages join the hall, corridors and stairs, so every room stays
 * reachable from the entrance.
 */
export function artemusVersionToSpacePlan(project: ArtemusProject, version: VersionLayout): Plan {
  const geometria = version.geometria;
  const floors: Floor[] = [];

  for (let planta = 1; planta <= Math.max(1, geometria.numero_plantas); planta += 1) {
    const espacios = geometria.espacios.filter((espacio) => espacio.planta === planta);
    const { walls, wallIdsByRoom } = buildWalls(espacios, planta);

    const rooms: Room[] = espacios.map((espacio) => {
      const rect = rectCm(espacio);
      return {
        id: espacio.id,
        name: espacio.nombre,
        wallIds: wallIdsByRoom.get(espacio.id) ?? [],
        polygon: [
          { x: rect.x1, y: rect.y1 },
          { x: rect.x2, y: rect.y1 },
          { x: rect.x2, y: rect.y2 },
          { x: rect.x1, y: rect.y2 },
        ],
        areaCm2: Math.round((rect.x2 - rect.x1) * (rect.y2 - rect.y1)),
        floorFinish: FLOOR_FINISH_BY_ZONE[espacio.es_circulacion ? 'circulacion' : espacio.zona] ?? '#f8fafc',
      };
    });

    const openings: Opening[] = [];
    for (const puerta of geometria.puertas.filter((p) => p.planta === planta)) {
      const host = hostWall(walls, puerta.orientacion, openingCenter(puerta.x, puerta.y, puerta.ancho, puerta.orientacion));
      if (!host) continue;
      const paso = puerta.tipo === 'paso';
      openings.push({
        id: `o-p${planta}-${openings.length + 1}`,
        kind: paso ? 'passthrough' : 'door',
        styleId: paso ? 'passthrough-plain' : puerta.principal ? 'entry-door' : 'single-swing',
        wallId: host.wall.id,
        ...fitOpening(host.wall, host.offsetCm, toCm(puerta.ancho)),
        heightCm: 210,
        sillHeightCm: 0,
        hinge: 'left',
        swing: 'inward',
        openAngle: paso ? 0 : 90,
      });
    }
    for (const ventana of geometria.ventanas.filter((v) => v.planta === planta)) {
      const host = hostWall(walls, ventana.orientacion, openingCenter(ventana.x, ventana.y, ventana.ancho, ventana.orientacion));
      if (!host) continue;
      openings.push({
        id: `o-p${planta}-${openings.length + 1}`,
        kind: 'window',
        styleId: 'casement',
        wallId: host.wall.id,
        ...fitOpening(host.wall, host.offsetCm, toCm(ventana.ancho)),
        heightCm: 120,
        sillHeightCm: 90,
        hinge: 'left',
        swing: 'inward',
        openAngle: 0,
      });
    }

    floors.push({
      id: `floor-${planta}`,
      name: floorLabel(planta),
      elevationCm: (planta - 1) * FLOOR_HEIGHT_CM,
      walls,
      rooms,
      openings,
      furniture: [],
      dimensions: [],
    });
  }

  return {
    id: `artemus-${project.proyecto_id}-${version.version_id}`,
    name: `${project.nombre} (${version.codigo_version})`,
    planType: 'project',
    units: 'm',
    pinned: false,
    gridStepCm: 50,
    activeFloorId: floors[0].id,
    layers: { ...DEFAULT_LAYERS },
    floors,
    createdAt: version.fecha_generacion,
    updatedAt: version.fecha_generacion,
  };
}

/** The planta of a floor made by `artemusVersionToSpacePlan` ("floor-2" → 2), else its position. */
function plantaDeFloor(floor: Floor, indice: number): number {
  const numero = /^floor-(\d+)$/.exec(floor.id);
  return numero ? Number(numero[1]) : indice + 1;
}

/**
 * The inverse of `artemusVersionToSpacePlan` (US-06): the rooms of an edited plan
 * as Artemus spaces in meters, ready for `editVersionLayout`.
 *
 * Every space of `baseVersion` comes back in its order. A room of the plan with
 * the same `id` gives it a new rectangle (the bounding box of its polygon, in
 * meters) and the planta of its floor; `id`, `nombre`, `zona`, `tipo` and
 * `area_solicitada` stay those of the base version. A space the plan no longer
 * has keeps its place, and a room the base version does not know is ignored:
 * rooms are added or removed in Espacios, not in the drawing.
 */
export function spacePlanToArtemusSpaces(plan: Plan, baseVersion: VersionLayout): GeometriaEspacio[] {
  const editadas = new Map<string, { room: Room; planta: number }>();
  plan.floors.forEach((floor, indice) => {
    for (const room of floor.rooms) {
      if (room.polygon.length > 0) editadas.set(room.id, { room, planta: plantaDeFloor(floor, indice) });
    }
  });
  return baseVersion.geometria.espacios.map((espacio) => {
    const editada = editadas.get(espacio.id);
    if (!editada) return { ...espacio };
    const xs = editada.room.polygon.map((p) => p.x);
    const ys = editada.room.polygon.map((p) => p.y);
    const x = toMeters(Math.min(...xs));
    const y = toMeters(Math.min(...ys));
    const ancho = toMeters(Math.max(...xs) - Math.min(...xs));
    const alto = toMeters(Math.max(...ys) - Math.min(...ys));
    return {
      ...espacio,
      planta: editada.planta,
      x,
      y,
      ancho,
      alto,
      area_obtenida: Math.round(ancho * alto * 100) / 100,
    };
  });
}
