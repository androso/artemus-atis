import { describe, expect, it } from 'vitest';
import type { GeometriaEspacio, VersionLayout } from '../types/artemus';
import { DEFAULT_LAYERS, type Plan, type Wall } from '../types/plan';
import {
  EXTERIOR_WALL_CM,
  INTERIOR_WALL_CM,
  artemusVersionToSpacePlan,
  spacePlanToArtemusSpaces,
  wallLengthCm,
} from '../utils/artemusToPlan';
import { geometria, proyecto, version } from './propuestaFixture';
import { versionDelMotor } from './versionDelMotor';

function conEspacios(espacios: GeometriaEspacio[]): VersionLayout {
  return {
    ...version,
    geometria: { ...geometria, numero_plantas: 1, espacios, puertas: [], ventanas: [] },
  };
}

const [sala, cocina, pasillo] = geometria.espacios;

/** The point at `offsetCm` from wall.a, along the wall. */
function puntoEnMuro(wall: Wall, offsetCm: number) {
  const largo = wallLengthCm(wall);
  return {
    x: wall.a.x + ((wall.b.x - wall.a.x) * offsetCm) / largo,
    y: wall.a.y + ((wall.b.y - wall.a.y) * offsetCm) / largo,
  };
}

/**
 * Rooms you cannot walk to from the entry door: two rooms connect through an
 * opening on a wall they share, and the stairs connect consecutive floors.
 */
function noAlcanzables(plan: Plan): string[] {
  const vecinos = new Map<string, Set<string>>([['EXTERIOR', new Set()]]);
  const unir = (a: string, b: string) => {
    for (const [x, y] of [[a, b], [b, a]]) {
      if (!vecinos.has(x)) vecinos.set(x, new Set());
      vecinos.get(x)!.add(y);
    }
  };
  plan.floors.forEach((floor) => {
    for (const room of floor.rooms) vecinos.set(`${floor.id}/${room.id}`, vecinos.get(`${floor.id}/${room.id}`) ?? new Set());
    for (const opening of floor.openings) {
      if (opening.kind === 'window') continue;
      const lados = floor.rooms.filter((room) => room.wallIds.includes(opening.wallId)).map((room) => `${floor.id}/${room.id}`);
      if (lados.length === 2) unir(lados[0], lados[1]);
      else if (lados.length === 1 && opening.styleId === 'entry-door') unir('EXTERIOR', lados[0]);
    }
  });
  for (let i = 1; i < plan.floors.length; i += 1) {
    const escalera = (floor: Plan['floors'][number]) => floor.rooms.find((room) => room.id.startsWith('escalera-'))!;
    unir(`${plan.floors[i - 1].id}/${escalera(plan.floors[i - 1]).id}`, `${plan.floors[i].id}/${escalera(plan.floors[i]).id}`);
  }
  const vistos = new Set(['EXTERIOR']);
  const pendientes = ['EXTERIOR'];
  while (pendientes.length > 0) {
    for (const siguiente of vecinos.get(pendientes.pop()!) ?? []) {
      if (!vistos.has(siguiente)) {
        vistos.add(siguiente);
        pendientes.push(siguiente);
      }
    }
  }
  return [...vecinos.keys()].filter((id) => !vistos.has(id));
}

describe('artemusVersionToSpacePlan', () => {
  it('con una versión real del motor, todo recinto se alcanza desde la entrada', () => {
    const plan = artemusVersionToSpacePlan(proyecto, versionDelMotor);
    const { puertas } = versionDelMotor.geometria;

    expect(plan.floors).toHaveLength(2);
    // Every door and passage of the engine lands on a wall.
    for (const planta of [1, 2]) {
      expect(plan.floors[planta - 1].openings.filter((o) => o.kind !== 'window')).toHaveLength(
        puertas.filter((p) => p.planta === planta).length,
      );
    }
    const pasos = plan.floors.flatMap((floor) => floor.openings.filter((o) => o.kind === 'passthrough'));
    expect(pasos).toHaveLength(puertas.filter((p) => p.tipo === 'paso').length);
    expect(pasos.every((o) => o.styleId === 'passthrough-plain')).toBe(true);
    expect(plan.floors[0].openings.filter((o) => o.styleId === 'entry-door')).toHaveLength(1);
    expect(noAlcanzables(plan)).toEqual([]);
  });

  it('sin los pasos de circulación, el pasillo y los recintos quedan aislados', () => {
    const sinPasos: VersionLayout = {
      ...versionDelMotor,
      geometria: {
        ...versionDelMotor.geometria,
        puertas: versionDelMotor.geometria.puertas.filter((p) => p.tipo !== 'paso'),
      },
    };

    expect(noAlcanzables(artemusVersionToSpacePlan(proyecto, sinPasos)).length).toBeGreaterThan(0);
  });

  it('convierte metros a centímetros y crea una planta por nivel', () => {
    const plan = artemusVersionToSpacePlan(proyecto, version);

    expect(plan.units).toBe('m');
    expect(plan.planType).toBe('project');
    expect(plan.name).toBe('Casa Ana (v2.0)');
    expect(plan.layers).toEqual(DEFAULT_LAYERS);
    expect(plan.floors.map((floor) => [floor.name, floor.elevationCm])).toEqual([
      ['Planta baja', 0],
      ['Planta 2', 300],
    ]);
    expect(plan.activeFloorId).toBe(plan.floors[0].id);

    const salaPlan = plan.floors[0].rooms.find((room) => room.id === 'r-sala-1');
    expect(salaPlan?.polygon).toEqual([
      { x: 100, y: 100 },
      { x: 400, y: 100 },
      { x: 400, y: 500 },
      { x: 100, y: 500 },
    ]);
    expect(salaPlan?.areaCm2).toBe(120_000);
    expect(salaPlan?.floorFinish).toBe('#f5f0e6');
    expect(plan.floors[0].rooms.find((room) => room.id === 'pasillo-p1-1')?.floorFinish).toBe('#f1f5f9');
    expect(plan.floors[1].rooms.map((room) => room.name)).toEqual(['Dormitorio Principal']);
  });

  it('dos cuartos adyacentes comparten un muro: 7 muros, no 8', () => {
    const plan = artemusVersionToSpacePlan(proyecto, conEspacios([sala, cocina]));
    const { walls, rooms } = plan.floors[0];

    expect(walls).toHaveLength(7);
    const compartidos = rooms[0].wallIds.filter((id) => rooms[1].wallIds.includes(id));
    expect(compartidos).toHaveLength(1);
    const compartido = walls.find((wall) => wall.id === compartidos[0]);
    expect(compartido).toMatchObject({ a: { x: 400, y: 100 }, b: { x: 400, y: 500 }, thicknessCm: INTERIOR_WALL_CM });
    expect(walls.filter((wall) => wall.thicknessCm === EXTERIOR_WALL_CM)).toHaveLength(6);
  });

  it('parte el muro de un pasillo donde lo tocan varios cuartos', () => {
    const plan = artemusVersionToSpacePlan(proyecto, conEspacios([sala, cocina, pasillo]));
    const { walls, rooms } = plan.floors[0];

    // 4 (Sala) + 3 (Cocina) + 3 (Pasillo: its top wall is shared with both rooms).
    expect(walls).toHaveLength(10);
    const muroPasillo = rooms.find((room) => room.id === 'pasillo-p1-1')!.wallIds;
    for (const id of ['r-sala-1', 'r-cocina-1']) {
      const muros = rooms.find((room) => room.id === id)!.wallIds;
      expect(muros.filter((muro) => muroPasillo.includes(muro))).toHaveLength(1);
    }
    for (const room of rooms) {
      expect(room.wallIds.every((id) => walls.some((wall) => wall.id === id))).toBe(true);
    }
  });

  it('aloja puertas y ventanas en su muro con un desplazamiento válido', () => {
    const plan = artemusVersionToSpacePlan(proyecto, version);
    const [planta1, planta2] = plan.floors;

    expect(planta1.openings.map((o) => [o.kind, o.styleId])).toEqual([
      ['door', 'entry-door'],
      ['door', 'single-swing'],
      ['door', 'single-swing'],
      ['window', 'casement'],
    ]);
    expect(planta2.openings.map((o) => o.kind)).toEqual(['window']);

    for (const floor of plan.floors) {
      for (const opening of floor.openings) {
        const wall = floor.walls.find((w) => w.id === opening.wallId);
        expect(wall).toBeDefined();
        const largo = wallLengthCm(wall!);
        expect(opening.offsetCm - opening.widthCm / 2).toBeGreaterThanOrEqual(0);
        expect(opening.offsetCm + opening.widthCm / 2).toBeLessThanOrEqual(largo);
      }
    }

    // The door between the Sala and the corridor: 90 cm, centered 2.45 m from the plot edge.
    const puerta = planta1.openings[1];
    const muro = planta1.walls.find((w) => w.id === puerta.wallId)!;
    expect(puerta.widthCm).toBe(90);
    expect(puntoEnMuro(muro, puerta.offsetCm)).toEqual({ x: 245, y: 500 });
    expect(puerta).toMatchObject({ heightCm: 210, sillHeightCm: 0 });

    const ventana = planta1.openings[3];
    expect(ventana).toMatchObject({ widthCm: 120, heightCm: 120, sillHeightCm: 90 });
    expect(puntoEnMuro(planta1.walls.find((w) => w.id === ventana.wallId)!, ventana.offsetCm)).toEqual({ x: 550, y: 100 });
  });

  it('acorta una abertura más ancha que su muro', () => {
    const angosto: GeometriaEspacio = { ...sala, id: 'r-bano-1', nombre: 'Baño', ancho: 0.8, alto: 2 };
    const plan = artemusVersionToSpacePlan(proyecto, {
      ...conEspacios([angosto]),
      geometria: {
        ...conEspacios([angosto]).geometria,
        ventanas: [{ planta: 1, x: 1, y: 1, ancho: 1.2, orientacion: 'horizontal' }],
      },
    });
    const [ventana] = plan.floors[0].openings;

    expect(ventana.widthCm).toBe(70);
    // Its center moves from 60 cm to 45 cm so the 70 cm window ends 10 cm before the corner.
    expect(ventana.offsetCm).toBe(45);
  });
});

describe('spacePlanToArtemusSpaces', () => {
  it('ida y vuelta: el plano sin editar devuelve los mismos espacios', () => {
    const plan = artemusVersionToSpacePlan(proyecto, versionDelMotor);

    expect(spacePlanToArtemusSpaces(plan, versionDelMotor)).toEqual(versionDelMotor.geometria.espacios);
  });

  it('lleva a metros el recinto movido o redimensionado en el editor y conserva sus datos', () => {
    const plan = artemusVersionToSpacePlan(proyecto, versionDelMotor);
    const base = versionDelMotor.geometria.espacios.find((e) => !e.es_circulacion && e.planta === 2)!;
    const room = plan.floors[1].rooms.find((r) => r.id === base.id)!;
    // Move it 50 cm along x and make it 30 cm deeper.
    room.polygon = room.polygon.map((p, indice) => ({
      x: p.x + 50,
      y: indice >= 2 ? p.y + 30 : p.y,
    }));

    const espacios = spacePlanToArtemusSpaces(plan, versionDelMotor);
    const editado = espacios.find((e) => e.id === base.id)!;

    expect(editado).toMatchObject({
      id: base.id, nombre: base.nombre, zona: base.zona, tipo: base.tipo, planta: 2,
      area_solicitada: base.area_solicitada, espacio_requerido_id: base.espacio_requerido_id,
    });
    expect(editado.x).toBeCloseTo(base.x + 0.5, 2);
    expect(editado.y).toBeCloseTo(base.y, 2);
    expect(editado.ancho).toBeCloseTo(base.ancho, 2);
    expect(editado.alto).toBeCloseTo(base.alto + 0.3, 2);
    expect(editado.area_obtenida).toBeCloseTo(editado.ancho * editado.alto, 2);
    const otros = espacios.filter((e) => e.id !== base.id);
    expect(otros).toEqual(versionDelMotor.geometria.espacios.filter((e) => e.id !== base.id));
  });

  it('ignora recintos que la versión no conoce y conserva los que el plano ya no tiene', () => {
    const plan = artemusVersionToSpacePlan(proyecto, versionDelMotor);
    const [primero, ...resto] = plan.floors[0].rooms;
    plan.floors[0].rooms = [...resto, { ...primero, id: 'nuevo-del-editor' }];

    const espacios = spacePlanToArtemusSpaces(plan, versionDelMotor);

    expect(espacios.map((e) => e.id)).toEqual(versionDelMotor.geometria.espacios.map((e) => e.id));
    expect(espacios.find((e) => e.id === primero.id)).toEqual(
      versionDelMotor.geometria.espacios.find((e) => e.id === primero.id),
    );
  });
});
