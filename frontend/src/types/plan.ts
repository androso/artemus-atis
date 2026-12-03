export type UnitSystem = 'ft-in' | 'm' | 'cm' | 'mm' | 'ft' | 'in';

export type PlanType = 'single' | 'project';

export type WallType =
  | 'brick'
  | 'concrete'
  | 'drywall'
  | 'insulated'
  | 'timber'
  | 'stone';

export type ToolType =
  | 'select'
  | 'pan'
  | 'wall'
  | 'room'
  | 'door'
  | 'window'
  | 'passthrough'
  | 'furniture'
  | 'measure'
  | 'dimension';

export interface Point {
  x: number; // cm
  y: number; // cm
}

export interface Wall {
  id: string;
  a: Point;
  b: Point;
  thicknessCm: number;
  heightCm: number;
  wallType: WallType;
}

export interface Room {
  id: string;
  name: string;
  wallIds: string[];
  polygon: Point[];
  areaCm2: number;
  floorFinish: string;
}

export type OpeningKind = 'door' | 'window' | 'passthrough';

export interface Opening {
  id: string;
  kind: OpeningKind;
  styleId: string;
  wallId: string;
  offsetCm: number; // distance from wall.a to center of opening
  widthCm: number;
  heightCm: number;
  sillHeightCm: number;
  hinge: 'left' | 'right';
  swing: 'inward' | 'outward';
  openAngle: number; // 0 = closed, 90 = open
}

export interface FurnitureItem {
  id: string;
  catalogId: string;
  name: string;
  category: string;
  x: number; // center cm
  y: number; // center cm
  rotation: number; // degrees 0..359
  widthCm: number;
  depthCm: number;
  heightCm: number;
  elevationCm: number;
  finish: string;
  label?: string;
  locked?: boolean;
}

export interface CustomDimension {
  id: string;
  a: Point;
  b: Point;
  offsetCm: number;
}

export interface Floor {
  id: string;
  name: string;
  elevationCm: number;
  walls: Wall[];
  rooms: Room[];
  openings: Opening[];
  furniture: FurnitureItem[];
  dimensions: CustomDimension[];
}

export interface LayerVisibility {
  walls: boolean;
  openings: boolean;
  sillHeights: boolean;
  furniture: boolean;
  roomLabels: boolean;
  roomAreas: boolean;
  dimensions: boolean;
  wallMeasureLines: boolean;
  spacingGuides: boolean;
  grid: boolean;
}

export interface Plan {
  id: string;
  name: string;
  planType: PlanType;
  units: UnitSystem;
  pinned: boolean;
  gridStepCm: number;
  activeFloorId: string;
  layers: LayerVisibility;
  floors: Floor[];
  createdAt: string;
  updatedAt: string;
}

export type Selection =
  | { type: 'wall'; id: string }
  | { type: 'room'; id: string }
  | { type: 'opening'; id: string }
  | { type: 'furniture'; id: string }
  | { type: 'dimension'; id: string }
  | null;

export interface ExportOptions {
  format: 'png' | 'pdf' | 'json';
  paperSize: 'A4' | 'letter';
  blackAndWhite: boolean;
  includeDimensions: boolean;
  includeLabels: boolean;
  includeSchedule: boolean;
  floorId?: string;
}

export interface WallDefaults {
  thicknessCm: number;
  heightCm: number;
  wallType: WallType;
}

export const DEFAULT_LAYERS: LayerVisibility = {
  walls: true,
  openings: true,
  sillHeights: false,
  furniture: true,
  roomLabels: true,
  roomAreas: true,
  dimensions: true,
  wallMeasureLines: true,
  spacingGuides: true,
  grid: true,
};
