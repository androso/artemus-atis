import { describe, expect, it } from 'vitest';
import type { GeometriaEspacio, VersionLayout } from '../types/artemus';
import { DEFAULT_LAYERS, type Wall } from '../types/plan';
import {
  EXTERIOR_WALL_CM,
  INTERIOR_WALL_CM,
  artemusVersionToSpacePlan,
  wallLengthCm,
} from '../utils/artemusToPlan';
import { geometria, proyecto, version } from './propuestaFixture';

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

describe('artemusVersionToSpacePlan', () => {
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
