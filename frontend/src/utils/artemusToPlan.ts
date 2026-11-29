import type { ArtemusProject, GeometriaEspacio, VersionLayout } from '../types/artemus';
import {
  DEFAULT_LAYERS,
  type Floor,
  type Opening,
  type Plan,
  type Point,
  type Room,
  type Wall,
} from '../types/plan';
import { projectPointOnSegment, uid, wallLength } from './geometry';

const FLOOR_FINISH_BY_ZONE: Record<string, string> = {
  social: '#f5f0e6',
  privada: '#eef2f9',
  servicio: '#ebf5f0',
  circulacion: '#f1f5f9',
};

function roundCm(val: number): number {
  return Math.round(val * 10) / 10;
}

function segmentKey(a: Point, b: Point): string {
  const ax = Math.round(a.x);
  const ay = Math.round(a.y);
  const bx = Math.round(b.x);
  const by = Math.round(b.y);
  if (ax < bx || (ax === bx && ay <= by)) {
    return `${ax},${ay}|${bx},${by}`;
  }
  return `${bx},${by}|${ax},${ay}`;
}

function floorLabel(planta: number): string {
  if (planta === 1) return 'Planta baja';
  return `Planta ${planta}`;
}

/**
 * Converts an Artemus generated 2D layout version into a SpacePlanner Plan
 * with closed rooms, deduplicated shared walls, and hosted doors/windows.
 */
export function artemusVersionToSpacePlan(
  project: ArtemusProject,
  version: VersionLayout
): Plan {
  const geom = version.geometria;
  const numFloors = Math.max(1, geom.numero_plantas || 1);
  const floors: Floor[] = [];

  for (let p = 1; p <= numFloors; p++) {
    const espaciosPlanta: GeometriaEspacio[] = (geom.espacios || []).filter(
      (e) => (e.planta || 1) === p
    );
    const wallMap = new Map<string, Wall>();
    const rooms: Room[] = [];

    for (const esp of espaciosPlanta) {
      const x1 = roundCm(esp.x * 100);
      const y1 = roundCm(esp.y * 100);
      const x2 = roundCm((esp.x + esp.ancho) * 100);
      const y2 = roundCm((esp.y + esp.alto) * 100);

      const corners: Point[] = [
        { x: x1, y: y1 },
        { x: x2, y: y1 },
        { x: x2, y: y2 },
        { x: x1, y: y2 },
      ];

      const wallIds: string[] = [];
      for (let i = 0; i < 4; i++) {
        const a = corners[i];
        const b = corners[(i + 1) % 4];
        const key = segmentKey(a, b);
        let wall = wallMap.get(key);
        if (!wall) {
          wall = {
            id: uid(),
            a,
            b,
            thicknessCm: esp.es_circulacion ? 12 : 15,
            heightCm: 280,
            wallType: 'brick',
          };
          wallMap.set(key, wall);
        }
        wallIds.push(wall.id);
      }

      const finishKey = esp.es_circulacion ? 'circulacion' : esp.zona || 'social';
      rooms.push({
        id: esp.id || uid(),
        name: esp.nombre || esp.tipo,
        wallIds,
        polygon: corners,
        areaCm2: Math.round(esp.ancho * 100 * (esp.alto * 100)),
        floorFinish: FLOOR_FINISH_BY_ZONE[finishKey] || '#f8fafc',
      });
    }

    const walls = Array.from(wallMap.values());
    const openings: Opening[] = [];

    // Place Artemus doors onto the closest matching SpacePlanner wall
    for (const puerta of (geom.puertas || []).filter((d) => (d.planta || 1) === p)) {
      const widthCm = Math.max(60, Math.min(180, roundCm((puerta.ancho || 0.9) * 100)));
      const center: Point =
        puerta.orientacion === 'horizontal'
          ? { x: roundCm((puerta.x + (puerta.ancho || 0.9) / 2) * 100), y: roundCm(puerta.y * 100) }
          : { x: roundCm(puerta.x * 100), y: roundCm((puerta.y + (puerta.ancho || 0.9) / 2) * 100) };

      const host = findBestHostWall(walls, center, puerta.orientacion, widthCm);
      if (host) {
        openings.push({
          id: uid(),
          kind: 'door',
          styleId: puerta.principal ? 'entry-door' : 'single-swing',
          wallId: host.wall.id,
          offsetCm: host.offsetCm,
          widthCm: Math.min(widthCm, Math.max(55, wallLength(host.wall) - 20)),
          heightCm: 210,
          sillHeightCm: 0,
          hinge: 'left',
          swing: 'inward',
          openAngle: 90,
        });
      }
    }

    // Place Artemus windows onto the closest matching SpacePlanner wall
    for (const ventana of (geom.ventanas || []).filter((w) => (w.planta || 1) === p)) {
      const widthCm = Math.max(60, Math.min(240, roundCm((ventana.ancho || 1.2) * 100)));
      const center: Point =
        ventana.orientacion === 'horizontal'
          ? { x: roundCm((ventana.x + (ventana.ancho || 1.2) / 2) * 100), y: roundCm(ventana.y * 100) }
          : { x: roundCm(ventana.x * 100), y: roundCm((ventana.y + (ventana.ancho || 1.2) / 2) * 100) };

      const host = findBestHostWall(walls, center, ventana.orientacion, widthCm);
      if (host) {
        openings.push({
          id: uid(),
          kind: 'window',
          styleId: 'casement',
          wallId: host.wall.id,
          offsetCm: host.offsetCm,
          widthCm: Math.min(widthCm, Math.max(55, wallLength(host.wall) - 20)),
          heightCm: 120,
          sillHeightCm: 90,
          hinge: 'left',
          swing: 'inward',
          openAngle: 0,
        });
      }
    }

    floors.push({
      id: uid(),
      name: floorLabel(p),
      elevationCm: (p - 1) * 300,
      walls,
      rooms,
      openings,
      furniture: [],
      dimensions: [],
    });
  }

  const versionTag = version.codigo_version || version.numero || 'v1.0';
  const now = new Date().toISOString();
  return {
    id: `artemus-${project.id}-${version.id}`,
    name: `${project.nombre} (${versionTag})`,
    planType: 'project',
    units: 'm',
    pinned: false,
    gridStepCm: 50,
    activeFloorId: floors[0].id,
    layers: { ...DEFAULT_LAYERS },
    floors,
    createdAt: version.creado_en || now,
    updatedAt: now,
  };
}

function findBestHostWall(
  walls: Wall[],
  center: Point,
  orientacion: 'horizontal' | 'vertical',
  openingWidthCm: number
): { wall: Wall; offsetCm: number } | null {
  let best: { wall: Wall; offsetCm: number; dist: number } | null = null;

  for (const wall of walls) {
    const len = wallLength(wall);
    if (len < Math.min(70, openingWidthCm)) continue;

    const dx = Math.abs(wall.b.x - wall.a.x);
    const dy = Math.abs(wall.b.y - wall.a.y);
    const isHoriz = dx >= dy;
    if (orientacion === 'horizontal' && !isHoriz) continue;
    if (orientacion === 'vertical' && isHoriz) continue;

    const proj = projectPointOnSegment(center, wall.a, wall.b);
    if (proj.distCm > 25) continue;

    const margin = Math.min(openingWidthCm / 2 + 5, len / 2 - 5);
    const clampedOffset = Math.max(margin, Math.min(len - margin, proj.offsetCm));

    if (!best || proj.distCm < best.dist) {
      best = { wall, offsetCm: roundCm(clampedOffset), dist: proj.distCm };
    }
  }

  return best ? { wall: best.wall, offsetCm: best.offsetCm } : null;
}


/**
 * Converts edited SpacePlanner rooms back into Artemus `GeometriaEspacio[]` (in meters)
 * so changes made in the SpacePlanner 2D canvas can be validated for collisions/lot bounds
 * and saved as an immutable Artemus version (US-06).
 */
export function spacePlanToArtemusSpaces(
  plan: Plan,
  baseVersion: VersionLayout
): GeometriaEspacio[] {
  const baseById = new Map<string, GeometriaEspacio>();
  for (const esp of baseVersion.geometria.espacios || []) {
    baseById.set(esp.id, esp);
  }

  const result: GeometriaEspacio[] = [];
  plan.floors.forEach((floor, floorIdx) => {
    const planta = floorIdx + 1;
    for (const room of floor.rooms) {
      if (!room.polygon || room.polygon.length < 3) continue;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const pt of room.polygon) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
      const x = Math.round((minX / 100) * 100) / 100;
      const y = Math.round((minY / 100) * 100) / 100;
      const ancho = Math.max(0.5, Math.round(((maxX - minX) / 100) * 100) / 100);
      const alto = Math.max(0.5, Math.round(((maxY - minY) / 100) * 100) / 100);
      const orig = baseById.get(room.id);

      result.push({
        id: room.id,
        espacio_requerido_id: orig?.espacio_requerido_id ?? null,
        nombre: room.name || orig?.nombre || 'Recinto',
        tipo: orig?.tipo || room.name || 'Recinto',
        zona: orig?.zona || 'social',
        planta,
        area_solicitada: orig?.area_solicitada ?? Math.round(ancho * alto * 100) / 100,
        es_circulacion: orig?.es_circulacion ?? false,
        x,
        y,
        ancho,
        alto,
        area_obtenida: Math.round(ancho * alto * 100) / 100,
      });
    }
  });

  return result;
}
