import type { CustomDimension, Floor, FurnitureItem, LayerVisibility, Opening, OpeningKind, Plan, Point, Room, UnitSystem, Wall, WallType } from '../types/plan';
import type { PlanAccess, PlanRecord } from './types';

// Leave room for the enclosing API envelope when the imported Plan is uploaded.
export const MAX_PLAN_BACKUP_BYTES = 2 * 1024 * 1024 - 1_024;

const MAX_FLOORS = 50;
const MAX_COLLECTION_SIZE = 10_000;
const MAX_TOTAL_ITEMS = 25_000;
const MAX_COORDINATE_CM = 1_000_000;
const MAX_ID_LENGTH = 128;
const MAX_NAME_LENGTH = 200;

export class PlanImportError extends Error {
  constructor(readonly path: string, reason: string) {
    super(`${path}: ${reason}`);
    this.name = 'PlanImportError';
  }
}

export function validatePlanBackupSize(byteLength: number): void {
  if (!Number.isSafeInteger(byteLength) || byteLength < 0) {
    invalid('archivo', 'el tamaño no es válido.');
  }
  if (byteLength > MAX_PLAN_BACKUP_BYTES) {
    invalid('archivo', `no puede superar ${MAX_PLAN_BACKUP_BYTES} bytes.`);
  }
}

interface ParseBudget {
  totalItems: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(path: string, reason: string): never {
  throw new PlanImportError(path, reason);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) {
    return invalid(path, 'debe ser un objeto.');
  }
  return value;
}

function string(value: unknown, path: string, maxLength: number, allowEmpty = false): string {
  if (typeof value !== 'string') {
    return invalid(path, 'debe ser texto.');
  }
  const length = Array.from(value).length;
  if ((!allowEmpty && value.trim().length === 0) || length > maxLength) {
    return invalid(path, allowEmpty ? `debe tener como máximo ${maxLength} caracteres.` : `debe contener entre 1 y ${maxLength} caracteres.`);
  }
  return value;
}

function planName(value: unknown): string {
  const name = string(value, 'plan.name', MAX_NAME_LENGTH);
  if (Array.from(name.trim()).length > 160) {
    return invalid('plan.name', 'no puede superar 160 caracteres.');
  }
  return name;
}

function finiteNumber(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    return invalid(path, `debe ser un número entre ${min} y ${max}.`);
  }
  return value;
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') {
    return invalid(path, 'debe ser verdadero o falso.');
  }
  return value;
}

function array(value: unknown, path: string, budget: ParseBudget, maxLength = MAX_COLLECTION_SIZE): unknown[] {
  if (!Array.isArray(value)) {
    return invalid(path, 'debe ser una lista.');
  }
  if (value.length > maxLength) {
    return invalid(path, `no puede contener más de ${maxLength} elementos.`);
  }
  budget.totalItems += value.length;
  if (budget.totalItems > MAX_TOTAL_ITEMS) {
    return invalid(path, `el archivo no puede superar ${MAX_TOTAL_ITEMS} elementos.`);
  }
  return value;
}

function parseUnitSystem(value: unknown, path: string): UnitSystem {
  if (value === 'ft-in' || value === 'm' || value === 'cm' || value === 'mm' || value === 'ft' || value === 'in') {
    return value;
  }
  return invalid(path, 'usa una unidad de medida desconocida.');
}

function parseWallType(value: unknown, path: string): WallType {
  if (
    value === 'brick' || value === 'concrete' || value === 'drywall' ||
    value === 'insulated' || value === 'timber' || value === 'stone'
  ) {
    return value;
  }
  return invalid(path, 'usa un tipo de muro desconocido.');
}

function parseOpeningKind(value: unknown, path: string): OpeningKind {
  if (value === 'door' || value === 'window' || value === 'passthrough') {
    return value;
  }
  return invalid(path, 'usa un tipo de abertura desconocido.');
}

function parsePoint(value: unknown, path: string): Point {
  const source = record(value, path);
  return {
    x: finiteNumber(source.x, `${path}.x`, -MAX_COORDINATE_CM, MAX_COORDINATE_CM),
    y: finiteNumber(source.y, `${path}.y`, -MAX_COORDINATE_CM, MAX_COORDINATE_CM),
  };
}

function parseWall(value: unknown, path: string): Wall {
  const source = record(value, path);
  const wall: Wall = {
    id: string(source.id, `${path}.id`, MAX_ID_LENGTH),
    a: parsePoint(source.a, `${path}.a`),
    b: parsePoint(source.b, `${path}.b`),
    thicknessCm: finiteNumber(source.thicknessCm, `${path}.thicknessCm`, 0.01, 200),
    heightCm: finiteNumber(source.heightCm, `${path}.heightCm`, 0.01, 1_000),
    wallType: parseWallType(source.wallType, `${path}.wallType`),
  };
  if (Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) < 0.1) {
    return invalid(path, 'el muro debe tener una longitud mayor que cero.');
  }
  return wall;
}

function parseStringList(value: unknown, path: string, budget: ParseBudget): string[] {
  const values = array(value, path, budget);
  const result = values.map((item, index) => string(item, `${path}[${index}]`, MAX_ID_LENGTH));
  if (new Set(result).size !== result.length) {
    return invalid(path, 'no puede repetir elementos.');
  }
  return result;
}

function parseRoom(value: unknown, path: string, budget: ParseBudget): Room {
  const source = record(value, path);
  const polygon = array(source.polygon, `${path}.polygon`, budget, 500)
    .map((pointValue, index) => parsePoint(pointValue, `${path}.polygon[${index}]`));
  if (polygon.length < 3) {
    return invalid(`${path}.polygon`, 'debe tener al menos tres puntos.');
  }

  let twiceArea = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const current = polygon[index];
    const next = polygon[(index + 1) % polygon.length];
    twiceArea += current.x * next.y - next.x * current.y;
  }
  if (Math.abs(twiceArea) < 0.02) {
    return invalid(`${path}.polygon`, 'debe delimitar un área mayor que cero.');
  }

  return {
    id: string(source.id, `${path}.id`, MAX_ID_LENGTH),
    name: string(source.name, `${path}.name`, MAX_NAME_LENGTH),
    wallIds: parseStringList(source.wallIds, `${path}.wallIds`, budget),
    polygon,
    areaCm2: finiteNumber(source.areaCm2, `${path}.areaCm2`, 0, 1_000_000_000_000),
    floorFinish: string(source.floorFinish, `${path}.floorFinish`, 128, true),
  };
}

function parseOpening(value: unknown, path: string): Opening {
  const source = record(value, path);
  const hinge = source.hinge;
  const swing = source.swing;
  if (hinge !== 'left' && hinge !== 'right') {
    return invalid(`${path}.hinge`, 'debe ser left o right.');
  }
  if (swing !== 'inward' && swing !== 'outward') {
    return invalid(`${path}.swing`, 'debe ser inward o outward.');
  }
  const heightCm = finiteNumber(source.heightCm, `${path}.heightCm`, 0.01, 1_000);
  const sillHeightCm = finiteNumber(source.sillHeightCm, `${path}.sillHeightCm`, 0, 1_000);
  if (sillHeightCm > heightCm) {
    return invalid(`${path}.sillHeightCm`, 'no puede superar la altura de la abertura.');
  }
  return {
    id: string(source.id, `${path}.id`, MAX_ID_LENGTH),
    kind: parseOpeningKind(source.kind, `${path}.kind`),
    styleId: string(source.styleId, `${path}.styleId`, MAX_ID_LENGTH),
    wallId: string(source.wallId, `${path}.wallId`, MAX_ID_LENGTH),
    offsetCm: finiteNumber(source.offsetCm, `${path}.offsetCm`, 0, MAX_COORDINATE_CM),
    widthCm: finiteNumber(source.widthCm, `${path}.widthCm`, 0.01, MAX_COORDINATE_CM),
    heightCm,
    sillHeightCm,
    hinge,
    swing,
    openAngle: finiteNumber(source.openAngle, `${path}.openAngle`, 0, 90),
  };
}

function parseFurnitureItem(value: unknown, path: string): FurnitureItem {
  const source = record(value, path);
  const item: FurnitureItem = {
    id: string(source.id, `${path}.id`, MAX_ID_LENGTH),
    catalogId: string(source.catalogId, `${path}.catalogId`, MAX_ID_LENGTH),
    name: string(source.name, `${path}.name`, MAX_NAME_LENGTH),
    category: string(source.category, `${path}.category`, MAX_NAME_LENGTH, true),
    x: finiteNumber(source.x, `${path}.x`, -MAX_COORDINATE_CM, MAX_COORDINATE_CM),
    y: finiteNumber(source.y, `${path}.y`, -MAX_COORDINATE_CM, MAX_COORDINATE_CM),
    rotation: finiteNumber(source.rotation, `${path}.rotation`, 0, 359.999999),
    widthCm: finiteNumber(source.widthCm, `${path}.widthCm`, 0.01, MAX_COORDINATE_CM),
    depthCm: finiteNumber(source.depthCm, `${path}.depthCm`, 0.01, MAX_COORDINATE_CM),
    heightCm: finiteNumber(source.heightCm, `${path}.heightCm`, 0.01, MAX_COORDINATE_CM),
    elevationCm: finiteNumber(source.elevationCm, `${path}.elevationCm`, -MAX_COORDINATE_CM, MAX_COORDINATE_CM),
    finish: string(source.finish, `${path}.finish`, 128, true),
  };
  if (source.label !== undefined) {
    item.label = string(source.label, `${path}.label`, 500, true);
  }
  if (source.locked !== undefined) {
    item.locked = boolean(source.locked, `${path}.locked`);
  }
  return item;
}

function parseDimension(value: unknown, path: string): CustomDimension {
  const source = record(value, path);
  return {
    id: string(source.id, `${path}.id`, MAX_ID_LENGTH),
    a: parsePoint(source.a, `${path}.a`),
    b: parsePoint(source.b, `${path}.b`),
    offsetCm: finiteNumber(source.offsetCm, `${path}.offsetCm`, -MAX_COORDINATE_CM, MAX_COORDINATE_CM),
  };
}

function parseLayers(value: unknown, path: string): LayerVisibility {
  const source = record(value, path);
  return {
    walls: boolean(source.walls, `${path}.walls`),
    openings: boolean(source.openings, `${path}.openings`),
    sillHeights: boolean(source.sillHeights, `${path}.sillHeights`),
    furniture: boolean(source.furniture, `${path}.furniture`),
    roomLabels: boolean(source.roomLabels, `${path}.roomLabels`),
    roomAreas: boolean(source.roomAreas, `${path}.roomAreas`),
    dimensions: boolean(source.dimensions, `${path}.dimensions`),
    wallMeasureLines: boolean(source.wallMeasureLines, `${path}.wallMeasureLines`),
    spacingGuides: boolean(source.spacingGuides, `${path}.spacingGuides`),
    grid: boolean(source.grid, `${path}.grid`),
  };
}

function parseFloor(value: unknown, index: number, budget: ParseBudget): Floor {
  const path = `floors[${index}]`;
  const source = record(value, path);
  const walls = array(source.walls, `${path}.walls`, budget).map((item, itemIndex) => parseWall(item, `${path}.walls[${itemIndex}]`));
  const rooms = array(source.rooms, `${path}.rooms`, budget).map((item, itemIndex) => parseRoom(item, `${path}.rooms[${itemIndex}]`, budget));
  const openings = array(source.openings, `${path}.openings`, budget).map((item, itemIndex) => parseOpening(item, `${path}.openings[${itemIndex}]`));
  const furniture = array(source.furniture, `${path}.furniture`, budget).map((item, itemIndex) => parseFurnitureItem(item, `${path}.furniture[${itemIndex}]`));
  const dimensions = array(source.dimensions, `${path}.dimensions`, budget).map((item, itemIndex) => parseDimension(item, `${path}.dimensions[${itemIndex}]`));

  const wallIds = new Set(walls.map((wall) => wall.id));
  for (const [roomIndex, room] of rooms.entries()) {
    for (const wallId of room.wallIds) {
      if (!wallIds.has(wallId)) {
        return invalid(`${path}.rooms[${roomIndex}].wallIds`, `el muro "${wallId}" no existe en esta planta.`);
      }
    }
  }
  const wallsById = new Map(walls.map((wall) => [wall.id, wall]));
  for (const [openingIndex, opening] of openings.entries()) {
    const wall = wallsById.get(opening.wallId);
    if (!wall) {
      return invalid(`${path}.openings[${openingIndex}].wallId`, 'el muro de la abertura no existe en esta planta.');
    }
    const wallLength = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    const halfWidth = opening.widthCm / 2;
    if (opening.offsetCm - halfWidth < -0.01 || opening.offsetCm + halfWidth > wallLength + 0.01) {
      return invalid(`${path}.openings[${openingIndex}]`, 'la abertura debe caber dentro de su muro.');
    }
  }

  return {
    id: string(source.id, `${path}.id`, MAX_ID_LENGTH),
    name: string(source.name, `${path}.name`, MAX_NAME_LENGTH),
    elevationCm: finiteNumber(source.elevationCm, `${path}.elevationCm`, -100_000, 100_000),
    walls,
    rooms,
    openings,
    furniture,
    dimensions,
  };
}

function assertPlanUniqueIds(floors: Floor[]): void {
  const seenIds = new Set<string>();
  for (const [floorIndex, floor] of floors.entries()) {
    const entities = [
      { id: floor.id, path: `floors[${floorIndex}].id` },
      ...floor.walls.map((item, index) => ({ id: item.id, path: `floors[${floorIndex}].walls[${index}].id` })),
      ...floor.rooms.map((item, index) => ({ id: item.id, path: `floors[${floorIndex}].rooms[${index}].id` })),
      ...floor.openings.map((item, index) => ({ id: item.id, path: `floors[${floorIndex}].openings[${index}].id` })),
      ...floor.furniture.map((item, index) => ({ id: item.id, path: `floors[${floorIndex}].furniture[${index}].id` })),
      ...floor.dimensions.map((item, index) => ({ id: item.id, path: `floors[${floorIndex}].dimensions[${index}].id` })),
    ];
    for (const entity of entities) {
      if (seenIds.has(entity.id)) {
        invalid(entity.path, 'el identificador ya se usa en este plano.');
      }
      seenIds.add(entity.id);
    }
  }
}

function parseTimestamp(value: unknown, path: string): string {
  const timestamp = string(value, path, 100);
  if (!Number.isFinite(Date.parse(timestamp))) {
    return invalid(path, 'debe ser una fecha válida.');
  }
  return timestamp;
}

/** Parse a SpacePlanner JSON backup at the import boundary; the backup is a Plan object. */
export function parseImportedPlan(value: unknown): Plan {
  const source = record(value, 'plan');
  if (source.planType !== 'single' && source.planType !== 'project') {
    return invalid('plan.planType', 'debe ser single o project.');
  }
  const budget = { totalItems: 0 };
  const floors = array(source.floors, 'plan.floors', budget, MAX_FLOORS)
    .map((floor, index) => parseFloor(floor, index, budget));
  if (floors.length === 0) {
    return invalid('plan.floors', 'debe incluir al menos una planta.');
  }
  assertPlanUniqueIds(floors);

  const activeFloorId = string(source.activeFloorId, 'plan.activeFloorId', MAX_ID_LENGTH);
  if (!floors.some((floor) => floor.id === activeFloorId)) {
    return invalid('plan.activeFloorId', 'debe apuntar a una planta existente.');
  }

  const plan: Plan = {
    id: string(source.id, 'plan.id', MAX_ID_LENGTH),
    name: planName(source.name),
    planType: source.planType,
    units: parseUnitSystem(source.units, 'plan.units'),
    pinned: boolean(source.pinned, 'plan.pinned'),
    gridStepCm: finiteNumber(source.gridStepCm, 'plan.gridStepCm', 0.01, 10_000),
    activeFloorId,
    layers: parseLayers(source.layers, 'plan.layers'),
    floors,
    createdAt: parseTimestamp(source.createdAt, 'plan.createdAt'),
    updatedAt: parseTimestamp(source.updatedAt, 'plan.updatedAt'),
  };
  return plan;
}

/** Parse a JSON text backup, enforcing the same request-size limit as the plan API. */
export function parsePlanBackupText(text: string): Plan {
  validatePlanBackupSize(new TextEncoder().encode(text).byteLength);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return invalid('archivo', 'no contiene JSON válido.');
  }
  return parseImportedPlan(value);
}

function parseAccess(value: unknown): PlanAccess {
  if (value === 'owner' || value === 'edit' || value === 'read') {
    return value;
  }
  return invalid('plan.access', 'debe ser owner, edit o read.');
}

/** Parse a server PlanRecord with the same nested geometry checks as a backup. */
export function parsePlanRecord(value: unknown): PlanRecord {
  const source = record(value, 'plan');
  const plan = parseImportedPlan(value);
  const revision = finiteNumber(source.revision, 'plan.revision', 1, Number.MAX_SAFE_INTEGER);
  if (!Number.isInteger(revision)) {
    return invalid('plan.revision', 'debe ser un entero positivo.');
  }
  return { ...plan, access: parseAccess(source.access), revision };
}
