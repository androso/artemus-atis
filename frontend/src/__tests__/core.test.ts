import { describe, expect, it } from 'vitest';
import { artemusVersionToSpacePlan, spacePlanToArtemusSpaces } from '../utils/artemusToPlan';
import { FURNITURE_CATALOG } from '../utils/catalog';
import {
  clampOpeningsToWalls,
  computeMagneticFurniturePos,
  computeSpacingGuides,
  createRectangleRoomWalls,
  detectClosedRooms,
  findWallSnapTarget,
  getWallOpeningSpans,
  resizeWallKeepClosed,
  splitWallsAtPoint,
  wallLength,
} from '../utils/geometry';
import { formatArea, formatLength, parseLengthInput } from '../utils/units';
import type { Floor, Opening } from '../types/plan';

describe('Units conversion & mixed-format parser', () => {
  it('parses feet-inches, metric, and bare values into canonical cm', () => {
    expect(parseLengthInput(`12' 0"`, 'ft-in')).toBeCloseTo(365.76, 2);
    expect(parseLengthInput('12 ft', 'm')).toBeCloseTo(365.76, 2);
    expect(parseLengthInput('400 cm', 'ft-in')).toBeCloseTo(400, 2);
    expect(parseLengthInput('3.5 m', 'cm')).toBeCloseTo(350, 2);
    expect(parseLengthInput(`2' 11 1/2"`, 'ft-in')).toBeCloseTo(90.17, 2);
    expect(parseLengthInput('3500 mm', 'm')).toBeCloseTo(350, 2);
  });

  it('converts canonical cm losslessly between imperial and metric labels', () => {
    const cm = 365.76; // exact 12 ft
    expect(formatLength(cm, 'ft-in')).toBe(`12' 0"`);
    expect(formatLength(cm, 'm')).toBe('3.66 m');
    expect(formatLength(cm, 'cm')).toBe('366 cm');
    expect(formatArea(365.76 * 304.8, 'ft-in')).toBe('120.00 ft²');
    expect(formatArea(400 * 300, 'm')).toBe('12.00 m²');
  });
});

describe('Room geometry, wall resizing & opening spans', () => {
  it('creates a 12ft x 10ft closed room with exact 120.00 ft² area', () => {
    const walls = createRectangleRoomWalls(365.76, 304.8, 0, 0, 10, 270, 'drywall');
    const rooms = detectClosedRooms(walls);
    expect(rooms).toHaveLength(1);
    expect(formatArea(rooms[0].areaCm2, 'ft-in')).toBe('120.00 ft²');
  });

  it('resizing one wall keeps the room closed and updates opposite wall & area', () => {
    const walls = createRectangleRoomWalls(400, 300, 0, 0, 10, 270, 'drywall');
    const topWall = walls[0];
    const resized = resizeWallKeepClosed(walls, topWall.id, 500);

    expect(wallLength(resized[0])).toBeCloseTo(500, 2); // top wall
    expect(wallLength(resized[2])).toBeCloseTo(500, 2); // opposite bottom wall
    expect(wallLength(resized[1])).toBeCloseTo(300, 2); // right wall unchanged

    const rooms = detectClosedRooms(resized);
    expect(rooms).toHaveLength(1);
    expect(formatArea(rooms[0].areaCm2, 'm')).toBe('15.00 m²');
  });

  it('splits wall dimension spans around hosted doors and windows', () => {
    const walls = createRectangleRoomWalls(400, 300, 0, 0, 10, 270, 'drywall');
    const op: Opening = {
      id: 'op-1',
      kind: 'door',
      styleId: 'door-flush-interior',
      wallId: walls[0].id,
      offsetCm: 200,
      widthCm: 90,
      heightCm: 220,
      sillHeightCm: 0,
      hinge: 'left',
      swing: 'inward',
      openAngle: 90,
    };
    const clamped = clampOpeningsToWalls([op], walls);
    const spans = getWallOpeningSpans(walls[0], clamped);
    expect(spans).toHaveLength(3);
    expect(spans[0].lengthCm).toBeCloseTo(155, 1);
    expect(spans[1].isOpening).toBe(true);
    expect(spans[1].lengthCm).toBeCloseTo(90, 1);
    expect(spans[2].lengthCm).toBeCloseTo(155, 1);
  });

  it('computes live blue spacing guides from furniture to enclosing walls', () => {
    const walls = createRectangleRoomWalls(400, 300, 0, 0, 10, 270, 'drywall');
    const floor: Floor = {
      id: 'f1',
      name: 'Planta baja',
      elevationCm: 0,
      walls,
      rooms: detectClosedRooms(walls),
      openings: [],
      furniture: [
        {
          id: 'item-1',
          catalogId: 'sofa-3',
          name: 'Sofá (3 plazas)',
          category: 'Salón',
          x: 0,
          y: 0,
          rotation: 0,
          widthCm: 200,
          depthCm: 100,
          heightCm: 85,
          elevationCm: 0,
          finish: '#ece8e1',
        },
      ],
      dimensions: [],
    };
    const guides = computeSpacingGuides(floor.furniture[0], floor);
    expect(guides).toHaveLength(4); // left, right, top, bottom distances to room walls
    // 400cm wide room centered at 0, half-wall thickness 5cm -> inner wall at ±195cm; 200cm sofa spans ±100cm -> 95cm gap
    const horiz = guides.filter((g) => g.orientation === 'h');
    expect(horiz[0].distanceCm).toBeCloseTo(95, 1);
    expect(horiz[1].distanceCm).toBeCloseTo(95, 1);
  });

  it('splits existing walls at T-junctions so partition walls create two closed rooms', () => {
    const walls = createRectangleRoomWalls(400, 300, 0, 0, 10, 270, 'drywall');
    const a = { x: 0, y: -150 }; // midpoint of top wall
    const b = { x: 0, y: 150 };  // midpoint of bottom wall
    const s1 = splitWallsAtPoint(walls, [], a);
    const s2 = splitWallsAtPoint(s1.walls, s1.openings, b);
    const withPartition = [
      ...s2.walls,
      { id: 'part-1', a, b, thicknessCm: 10, heightCm: 270, wallType: 'drywall' as const },
    ];
    const rooms = detectClosedRooms(withPartition);
    expect(rooms).toHaveLength(2);
    expect(formatArea(rooms[0].areaCm2, 'm')).toBe('6.00 m²');
    expect(formatArea(rooms[1].areaCm2, 'm')).toBe('6.00 m²');
  });

  it('snaps walls to endpoints/midpoints and snaps furniture flush against interior walls', () => {
    const walls = createRectangleRoomWalls(400, 300, 0, 0, 10, 270, 'drywall');
    const midSnap = findWallSnapTarget({ x: 3, y: -148 }, walls, 15);
    expect(midSnap?.kind).toBe('midpoint');
    expect(midSnap?.point.x).toBeCloseTo(0, 1);

    const floor: Floor = {
      id: 'f1',
      name: 'Planta baja',
      elevationCm: 0,
      walls,
      rooms: detectClosedRooms(walls),
      openings: [],
      furniture: [
        {
          id: 'sofa-1',
          catalogId: 'sofa-3',
          name: 'Sofá',
          category: 'Salón',
          x: 130,
          y: 0,
          rotation: 90,
          widthCm: 200,
          depthCm: 100,
          heightCm: 85,
          elevationCm: 0,
          finish: '#ece8e1',
        },
      ],
      dimensions: [],
    };
    // Wall inner face at x = 200 - 5 - 2 = 193; rotated sofa half-width = 50 -> flush center at x = 143
    const snapped = computeMagneticFurniturePos(floor.furniture[0], { x: 138, y: 0 }, floor, 12);
    expect(snapped.x).toBeCloseTo(143, 1);
  });
});

describe('Spanish furniture catalog', () => {
  it('provides at least 25 real-scale architectural symbols searchable by Spanish keywords', () => {
    expect(FURNITURE_CATALOG.length).toBeGreaterThanOrEqual(25);
    const camas = FURNITURE_CATALOG.filter(
      (i) => i.name.toLowerCase().includes('cama') || i.keywords.includes('cama')
    );
    expect(camas.length).toBeGreaterThanOrEqual(4);
    const sofas = FURNITURE_CATALOG.filter(
      (i) => i.name.toLowerCase().includes('sofá') || i.keywords.includes('sofa')
    );
    expect(sofas.length).toBeGreaterThanOrEqual(3);
  });
});

describe('Artemus layout to SpacePlanner converter (US-05)', () => {
  it('converts Artemus meters geometry into SpacePlanner cm floors, deduplicated walls, rooms, and openings', () => {
    const plan = artemusVersionToSpacePlan(
      {
        id: 'proj-1',
        usuario_id: 'user-1',
        nombre: 'Casa San Miguel',
        descripcion: 'Demo',
        estado: 'PROPUESTA_GENERADA',
        creado_en: '2026-11-29T00:00:00Z',
        actualizado_en: '2026-11-29T00:00:00Z',
      },
      {
        id: 'ver-1',
        propuesta_id: 'prop-1',
        codigo_version: 'v1.0',
        estado: 'GENERADA',
        creado_en: '2026-11-29T00:00:00Z',
        geometria: {
          terreno: {
            frente: 12,
            fondo: 18,
            retiro: 1,
            orientacion: 'NORTE',
            area_total: 216,
            area_construible_planta: 160,
            area_construible_total: 160,
          },
          numero_plantas: 1,
          variante: 0,
          estilo: 'Contemporáneo',
          estacionamientos: 1,
          ampliacion: false,
          espacios: [
            {
              id: 'r1',
              nombre: 'Sala',
              tipo: 'Sala',
              zona: 'social',
              planta: 1,
              area_solicitada: 20,
              es_circulacion: false,
              x: 1,
              y: 1,
              ancho: 4,
              alto: 5,
              area_obtenida: 20,
            },
            {
              id: 'r2',
              nombre: 'Cocina',
              tipo: 'Cocina',
              zona: 'servicio',
              planta: 1,
              area_solicitada: 15,
              es_circulacion: false,
              x: 5,
              y: 1,
              ancho: 3,
              alto: 5,
              area_obtenida: 15,
            },
          ],
          puertas: [{ planta: 1, x: 5, y: 2.5, ancho: 0.9, orientacion: 'vertical', principal: false }],
          ventanas: [{ planta: 1, x: 2, y: 1, ancho: 1.5, orientacion: 'horizontal' }],
        },
      }
    );

    expect(plan.units).toBe('m');
    expect(plan.floors).toHaveLength(1);
    const floor = plan.floors[0];
    expect(floor.rooms).toHaveLength(2);
    // Two adjacent 4-wall rooms share 1 vertical wall => 7 deduplicated walls
    expect(floor.walls).toHaveLength(7);
    expect(floor.openings.filter((o) => o.kind === 'door')).toHaveLength(1);
    expect(floor.openings.filter((o) => o.kind === 'window')).toHaveLength(1);

    // Reverse conversion preserves room coordinates in meters for US-06 collision checks
    const back = spacePlanToArtemusSpaces(plan, {
      id: 'ver-1',
      propuesta_id: 'prop-1',
      codigo_version: 'v1.0',
      estado: 'BORRADOR',
      creado_en: '2026-11-29T00:00:00Z',
      geometria: {
        terreno: {
          frente: 12,
          fondo: 18,
          retiro: 1,
          orientacion: 'NORTE',
          area_total: 216,
          area_construible_planta: 160,
          area_construible_total: 160,
        },
        numero_plantas: 1,
        variante: 0,
        estilo: 'Contemporáneo',
        estacionamientos: 1,
        ampliacion: false,
        espacios: [
          {
            id: 'r1',
            nombre: 'Sala',
            tipo: 'Sala',
            zona: 'social',
            planta: 1,
            area_solicitada: 20,
            es_circulacion: false,
            x: 1,
            y: 1,
            ancho: 4,
            alto: 5,
            area_obtenida: 20,
          },
          {
            id: 'r2',
            nombre: 'Cocina',
            tipo: 'Cocina',
            zona: 'servicio',
            planta: 1,
            area_solicitada: 15,
            es_circulacion: false,
            x: 5,
            y: 1,
            ancho: 3,
            alto: 5,
            area_obtenida: 15,
          },
        ],
        puertas: [],
        ventanas: [],
      },
    });
    expect(back).toHaveLength(2);
    expect(back[0]).toMatchObject({ id: 'r1', x: 1, y: 1, ancho: 4, alto: 5, zona: 'social' });
    expect(back[1]).toMatchObject({ id: 'r2', x: 5, y: 1, ancho: 3, alto: 5, zona: 'servicio' });
  });
});
