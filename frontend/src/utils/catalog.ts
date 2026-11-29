import type { WallType } from '../types/plan';

export interface WallPreset {
  id: WallType;
  label: string;
  thicknessCm: number;
  fill: string;
  stroke: string;
}

export const WALL_PRESETS: WallPreset[] = [
  { id: 'brick', label: 'Ladrillo', thicknessCm: 15, fill: '#d7cfc6', stroke: '#4d4843' },
  { id: 'concrete', label: 'Hormigón', thicknessCm: 20, fill: '#cacbcc', stroke: '#45484d' },
  { id: 'drywall', label: 'Tabique seco', thicknessCm: 10, fill: '#dedcd8', stroke: '#4c4e52' },
  { id: 'insulated', label: 'Aislada', thicknessCm: 25, fill: '#d6d4cc', stroke: '#4a4c50' },
  { id: 'timber', label: 'Madera', thicknessCm: 12, fill: '#dfccb5', stroke: '#5a4938' },
  { id: 'stone', label: 'Piedra', thicknessCm: 30, fill: '#c8c5be', stroke: '#44433f' },
];

export interface OpeningStyle {
  id: string;
  kind: 'door' | 'window' | 'passthrough';
  category: string;
  name: string;
  widthCm: number;
  heightCm: number;
  sillHeightCm: number;
  variant:
    | 'single'
    | 'double'
    | 'sliding'
    | 'sliding-double'
    | 'folding'
    | 'arch'
    | 'win-1'
    | 'win-2'
    | 'win-3'
    | 'win-4'
    | 'win-fixed'
    | 'win-round'
    | 'win-tri';
}

export const DOOR_CATEGORIES = [
  'Comunes',
  'Cristal y francesas',
  'Correderas',
  'Plegables',
  'En arco',
] as const;

export const DOOR_STYLES: OpeningStyle[] = [
  {
    id: 'door-flush-interior',
    kind: 'door',
    category: 'Comunes',
    name: 'Puerta lisa de interior',
    widthCm: 90,
    heightCm: 220,
    sillHeightCm: 0,
    variant: 'single',
  },
  {
    id: 'door-two-panel',
    kind: 'door',
    category: 'Comunes',
    name: 'Puerta de dos paneles',
    widthCm: 90,
    heightCm: 220,
    sillHeightCm: 0,
    variant: 'single',
  },
  {
    id: 'door-entry-panel',
    kind: 'door',
    category: 'Comunes',
    name: 'Puerta de entrada con paneles',
    widthCm: 100,
    heightCm: 220,
    sillHeightCm: 0,
    variant: 'single',
  },
  {
    id: 'door-front-four',
    kind: 'door',
    category: 'Comunes',
    name: 'Puerta principal de cuatro paneles',
    widthCm: 105,
    heightCm: 220,
    sillHeightCm: 0,
    variant: 'single',
  },
  {
    id: 'door-double',
    kind: 'door',
    category: 'Comunes',
    name: 'Puerta de dos hojas',
    widthCm: 160,
    heightCm: 220,
    sillHeightCm: 0,
    variant: 'double',
  },
  {
    id: 'door-transom',
    kind: 'door',
    category: 'Comunes',
    name: 'Puerta con montante',
    widthCm: 90,
    heightCm: 245,
    sillHeightCm: 0,
    variant: 'single',
  },
  {
    id: 'door-french-double',
    kind: 'door',
    category: 'Cristal y francesas',
    name: 'Puerta francesa doble',
    widthCm: 150,
    heightCm: 220,
    sillHeightCm: 0,
    variant: 'double',
  },
  {
    id: 'door-glass-single',
    kind: 'door',
    category: 'Cristal y francesas',
    name: 'Puerta de cristal simple',
    widthCm: 90,
    heightCm: 220,
    sillHeightCm: 0,
    variant: 'single',
  },
  {
    id: 'door-sliding-single',
    kind: 'door',
    category: 'Correderas',
    name: 'Puerta corredera simple',
    widthCm: 95,
    heightCm: 220,
    sillHeightCm: 0,
    variant: 'sliding',
  },
  {
    id: 'door-sliding-double',
    kind: 'door',
    category: 'Correderas',
    name: 'Puerta corredera doble',
    widthCm: 180,
    heightCm: 220,
    sillHeightCm: 0,
    variant: 'sliding-double',
  },
  {
    id: 'door-folding',
    kind: 'door',
    category: 'Plegables',
    name: 'Puerta plegable',
    widthCm: 120,
    heightCm: 220,
    sillHeightCm: 0,
    variant: 'folding',
  },
  {
    id: 'door-arch',
    kind: 'door',
    category: 'En arco',
    name: 'Paso en arco',
    widthCm: 120,
    heightCm: 225,
    sillHeightCm: 0,
    variant: 'arch',
  },
];

export const WINDOW_CATEGORIES = [
  'Rectangulares',
  'Redondas',
  'Triangulares',
  'Varias',
] as const;

export const WINDOW_STYLES: OpeningStyle[] = [
  {
    id: 'win-single',
    kind: 'window',
    category: 'Rectangulares',
    name: 'Ventana de una hoja',
    widthCm: 90,
    heightCm: 120,
    sillHeightCm: 90,
    variant: 'win-1',
  },
  {
    id: 'win-casement-double',
    kind: 'window',
    category: 'Rectangulares',
    name: 'Ventana abatible de dos hojas',
    widthCm: 140,
    heightCm: 120,
    sillHeightCm: 90,
    variant: 'win-2',
  },
  {
    id: 'win-casement-triple',
    kind: 'window',
    category: 'Rectangulares',
    name: 'Ventana abatible de tres hojas',
    widthCm: 200,
    heightCm: 120,
    sillHeightCm: 90,
    variant: 'win-3',
  },
  {
    id: 'win-four',
    kind: 'window',
    category: 'Rectangulares',
    name: 'Ventana de cuatro hojas',
    widthCm: 240,
    heightCm: 120,
    sillHeightCm: 90,
    variant: 'win-4',
  },
  {
    id: 'win-panoramic',
    kind: 'window',
    category: 'Rectangulares',
    name: 'Ventana fija panorámica',
    widthCm: 180,
    heightCm: 140,
    sillHeightCm: 75,
    variant: 'win-fixed',
  },
  {
    id: 'win-sliding',
    kind: 'window',
    category: 'Varias',
    name: 'Ventana corredera',
    widthCm: 150,
    heightCm: 120,
    sillHeightCm: 90,
    variant: 'win-2',
  },
  {
    id: 'win-round',
    kind: 'window',
    category: 'Redondas',
    name: 'Ventana circular',
    widthCm: 90,
    heightCm: 90,
    sillHeightCm: 110,
    variant: 'win-round',
  },
  {
    id: 'win-triangular',
    kind: 'window',
    category: 'Triangulares',
    name: 'Ventana triangular',
    widthCm: 120,
    heightCm: 100,
    sillHeightCm: 100,
    variant: 'win-tri',
  },
];

export const PASSTHROUGH_STYLE: OpeningStyle = {
  id: 'passthrough-plain',
  kind: 'passthrough',
  category: 'Comunes',
  name: 'Vano abierto',
  widthCm: 120,
  heightCm: 220,
  sillHeightCm: 0,
  variant: 'arch',
};

export function findOpeningStyle(styleId: string, kind: string): OpeningStyle {
  if (kind === 'passthrough') return PASSTHROUGH_STYLE;
  const list = kind === 'window' ? WINDOW_STYLES : DOOR_STYLES;
  return list.find((s) => s.id === styleId) || list[0];
}

export interface CatalogItem {
  id: string;
  name: string;
  category: 'Salón' | 'Dormitorio' | 'Cocina' | 'Baño' | 'Comedor' | 'Oficina';
  keywords: string[];
  widthCm: number;
  depthCm: number;
  heightCm: number;
  defaultFinish: string;
}

export const FURNITURE_CATEGORIES = [
  'Todos',
  'Salón',
  'Dormitorio',
  'Cocina',
  'Baño',
  'Comedor',
  'Oficina',
] as const;

export const FURNITURE_CATALOG: CatalogItem[] = [
  // Salón
  {
    id: 'sofa-3',
    name: 'Sofá (3 plazas)',
    category: 'Salón',
    keywords: ['sofa', 'sillon', 'living', 'sala', 'couch'],
    widthCm: 220,
    depthCm: 95,
    heightCm: 85,
    defaultFinish: '#ece8e1',
  },
  {
    id: 'sofa-2',
    name: 'Sofá (2 plazas)',
    category: 'Salón',
    keywords: ['sofa', 'loveseat', 'sala'],
    widthCm: 165,
    depthCm: 90,
    heightCm: 85,
    defaultFinish: '#ece8e1',
  },
  {
    id: 'sofa-l',
    name: 'Sofá en L',
    category: 'Salón',
    keywords: ['sofa', 'esquinero', 'sectional', 'sala'],
    widthCm: 250,
    depthCm: 175,
    heightCm: 85,
    defaultFinish: '#ece8e1',
  },
  {
    id: 'armchair',
    name: 'Sillón',
    category: 'Salón',
    keywords: ['sillon', 'butaca', 'armchair', 'sala'],
    widthCm: 85,
    depthCm: 85,
    heightCm: 82,
    defaultFinish: '#ece8e1',
  },
  {
    id: 'coffee-table',
    name: 'Mesa de centro',
    category: 'Salón',
    keywords: ['mesa', 'centro', 'coffee', 'sala'],
    widthCm: 120,
    depthCm: 65,
    heightCm: 42,
    defaultFinish: '#e8dfd2',
  },
  {
    id: 'tv-stand',
    name: 'Mueble de TV',
    category: 'Salón',
    keywords: ['tv', 'television', 'consola', 'mueble', 'sala'],
    widthCm: 160,
    depthCm: 45,
    heightCm: 55,
    defaultFinish: '#e5dfd5',
  },
  {
    id: 'rug',
    name: 'Alfombra',
    category: 'Salón',
    keywords: ['alfombra', 'tapete', 'rug'],
    widthCm: 240,
    depthCm: 170,
    heightCm: 2,
    defaultFinish: '#f0ece4',
  },
  {
    id: 'plant',
    name: 'Planta de interior',
    category: 'Salón',
    keywords: ['planta', 'maceta', 'plant'],
    widthCm: 55,
    depthCm: 55,
    heightCm: 120,
    defaultFinish: '#dce7d8',
  },

  // Dormitorio
  {
    id: 'bed-queen',
    name: 'Cama queen',
    category: 'Dormitorio',
    keywords: ['cama', 'queen', 'dormitorio', 'bed'],
    widthCm: 160,
    depthCm: 210,
    heightCm: 100,
    defaultFinish: '#f1ede6',
  },
  {
    id: 'bed-king',
    name: 'Cama king',
    category: 'Dormitorio',
    keywords: ['cama', 'king', 'dormitorio', 'bed'],
    widthCm: 195,
    depthCm: 210,
    heightCm: 100,
    defaultFinish: '#f1ede6',
  },
  {
    id: 'bed-double',
    name: 'Cama doble',
    category: 'Dormitorio',
    keywords: ['cama', 'doble', 'matrimonial', 'bed'],
    widthCm: 140,
    depthCm: 200,
    heightCm: 100,
    defaultFinish: '#f1ede6',
  },
  {
    id: 'bed-single',
    name: 'Cama individual',
    category: 'Dormitorio',
    keywords: ['cama', 'individual', 'single', 'bed'],
    widthCm: 100,
    depthCm: 200,
    heightCm: 95,
    defaultFinish: '#f1ede6',
  },
  {
    id: 'nightstand',
    name: 'Mesita de noche',
    category: 'Dormitorio',
    keywords: ['mesita', 'noche', 'buro', 'nightstand'],
    widthCm: 50,
    depthCm: 45,
    heightCm: 55,
    defaultFinish: '#e7dfd3',
  },
  {
    id: 'wardrobe',
    name: 'Armario',
    category: 'Dormitorio',
    keywords: ['armario', 'closet', 'ropero', 'wardrobe'],
    widthCm: 180,
    depthCm: 60,
    heightCm: 220,
    defaultFinish: '#eae4da',
  },
  {
    id: 'dresser',
    name: 'Cómoda',
    category: 'Dormitorio',
    keywords: ['comoda', 'cajonera', 'dresser'],
    widthCm: 120,
    depthCm: 50,
    heightCm: 85,
    defaultFinish: '#e8e0d4',
  },

  // Comedor
  {
    id: 'dining-table',
    name: 'Mesa de comedor (6)',
    category: 'Comedor',
    keywords: ['mesa', 'comedor', 'dining'],
    widthCm: 180,
    depthCm: 95,
    heightCm: 75,
    defaultFinish: '#e7ddd0',
  },
  {
    id: 'round-table',
    name: 'Mesa redonda (4)',
    category: 'Comedor',
    keywords: ['mesa', 'redonda', 'comedor'],
    widthCm: 115,
    depthCm: 115,
    heightCm: 75,
    defaultFinish: '#e7ddd0',
  },
  {
    id: 'chair',
    name: 'Silla de comedor',
    category: 'Comedor',
    keywords: ['silla', 'chair', 'comedor'],
    widthCm: 48,
    depthCm: 50,
    heightCm: 85,
    defaultFinish: '#ece7df',
  },

  // Cocina
  {
    id: 'kitchen-sink',
    name: 'Encimera con fregadero',
    category: 'Cocina',
    keywords: ['fregadero', 'cocina', 'lavaplatos', 'sink', 'encimera'],
    widthCm: 180,
    depthCm: 60,
    heightCm: 90,
    defaultFinish: '#efede9',
  },
  {
    id: 'stove',
    name: 'Cocina / Estufa',
    category: 'Cocina',
    keywords: ['estufa', 'cocina', 'horno', 'quemadores', 'stove'],
    widthCm: 75,
    depthCm: 65,
    heightCm: 90,
    defaultFinish: '#edece8',
  },
  {
    id: 'fridge',
    name: 'Refrigerador',
    category: 'Cocina',
    keywords: ['refrigerador', 'nevera', 'heladera', 'fridge'],
    widthCm: 75,
    depthCm: 75,
    heightCm: 180,
    defaultFinish: '#e8eaed',
  },
  {
    id: 'kitchen-island',
    name: 'Isla de cocina',
    category: 'Cocina',
    keywords: ['isla', 'cocina', 'barra'],
    widthCm: 180,
    depthCm: 90,
    heightCm: 90,
    defaultFinish: '#ece8e0',
  },

  // Baño
  {
    id: 'toilet',
    name: 'Inodoro',
    category: 'Baño',
    keywords: ['inodoro', 'wc', 'bano', 'toilet'],
    widthCm: 40,
    depthCm: 68,
    heightCm: 78,
    defaultFinish: '#f7f7f5',
  },
  {
    id: 'sink',
    name: 'Lavabo',
    category: 'Baño',
    keywords: ['lavabo', 'lavamanos', 'bano', 'vanity'],
    widthCm: 65,
    depthCm: 50,
    heightCm: 85,
    defaultFinish: '#f4f3ef',
  },
  {
    id: 'shower',
    name: 'Ducha',
    category: 'Baño',
    keywords: ['ducha', 'regadera', 'bano', 'shower'],
    widthCm: 95,
    depthCm: 95,
    heightCm: 210,
    defaultFinish: '#f2f5f7',
  },
  {
    id: 'bathtub',
    name: 'Bañera',
    category: 'Baño',
    keywords: ['banera', 'tina', 'bano', 'bathtub'],
    widthCm: 170,
    depthCm: 75,
    heightCm: 58,
    defaultFinish: '#f5f6f7',
  },

  // Oficina
  {
    id: 'desk',
    name: 'Escritorio',
    category: 'Oficina',
    keywords: ['escritorio', 'oficina', 'trabajo', 'desk'],
    widthCm: 140,
    depthCm: 70,
    heightCm: 75,
    defaultFinish: '#e9e1d5',
  },
  {
    id: 'office-chair',
    name: 'Silla de oficina',
    category: 'Oficina',
    keywords: ['silla', 'oficina', 'escritorio'],
    widthCm: 62,
    depthCm: 62,
    heightCm: 95,
    defaultFinish: '#e5e7eb',
  },
  {
    id: 'bookshelf',
    name: 'Estantería',
    category: 'Oficina',
    keywords: ['estanteria', 'librero', 'repisa', 'shelf'],
    widthCm: 120,
    depthCm: 35,
    heightCm: 200,
    defaultFinish: '#e7dfd3',
  },
];

export const FINISH_SWATCHES = [
  { name: 'Acabado original', color: '#ece8e1' },
  { name: 'Roble claro', color: '#e6d5bc' },
  { name: 'Nogal', color: '#c8b093' },
  { name: 'Blanco cálido', color: '#f7f5f0' },
  { name: 'Gris piedra', color: '#d7dadf' },
  { name: 'Pizarra', color: '#b4bcc6' },
  { name: 'Salvia', color: '#d4dfd2' },
  { name: 'Terracota suave', color: '#e2cabd' },
];

export interface FloorFinishOption {
  id: string;
  label: string;
  fill: string;
  pattern: 'none' | 'plank' | 'tile';
  lineColor: string;
}

export const FLOOR_FINISHES: FloorFinishOption[] = [
  { id: 'default', label: 'Por defecto', fill: '#faf9f6', pattern: 'none', lineColor: 'transparent' },
  { id: 'oak', label: 'Roble natural', fill: '#f5ede0', pattern: 'plank', lineColor: 'rgba(168, 134, 96, 0.22)' },
  { id: 'walnut', label: 'Madera cálida', fill: '#ebe0d2', pattern: 'plank', lineColor: 'rgba(126, 94, 64, 0.24)' },
  { id: 'tile', label: 'Cerámica clara', fill: '#f4f4f1', pattern: 'tile', lineColor: 'rgba(148, 152, 160, 0.24)' },
  { id: 'concrete', label: 'Hormigón pulido', fill: '#ececeb', pattern: 'none', lineColor: 'transparent' },
  { id: 'carpet', label: 'Alfombra beige', fill: '#f3efe6', pattern: 'none', lineColor: 'transparent' },
];

