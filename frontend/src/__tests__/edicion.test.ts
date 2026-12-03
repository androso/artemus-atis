import { describe, expect, it } from 'vitest';
import {
  ANCHO_MINIMO_HABITABLE,
  ajustarRecinto,
  cambiosDeEdicion,
  conflictosLocales,
  enEsquinaDeRedimension,
  idsEnConflicto,
  limitesConstruibles,
  moverRecinto,
  origenVersion,
  recintoEnPunto,
  redimensionarRecinto,
} from '../propuesta/edicion';
import { crearTransformacion } from '../propuesta/layout';
import type { GeometriaEspacio } from '../types/artemus';
import { geometria, version } from './propuestaFixture';

// Fixture, floor 1: Sala (1, 1, 3 × 4), Cocina (4, 1, 3 × 4), Pasillo (1, 5, 6 × 1.2) and
// the parking bay Estac. 1 at (6.5, 7, 2.5 × 5); buildable area x 1..9, y 1..19.
const [sala, cocina, pasillo, dormitorio] = geometria.espacios;

function con(espacio: GeometriaEspacio, cambios: Partial<GeometriaEspacio>): GeometriaEspacio {
  return { ...espacio, ...cambios };
}

function reemplazar(espacio: GeometriaEspacio): GeometriaEspacio[] {
  return geometria.espacios.map((e) => (e.id === espacio.id ? espacio : e));
}

describe('conflictos visibles al editar (US-06)', () => {
  it('la distribución generada no tiene conflictos', () => {
    expect(conflictosLocales(geometria, geometria.espacios)).toEqual([]);
  });

  it('marca en rojo los dos recintos que chocan', () => {
    const conflictos = conflictosLocales(geometria, reemplazar(con(cocina, { x: 3 })));

    expect(conflictos.map((c) => c.tipo)).toEqual(['SOLAPE']);
    expect(conflictos[0].mensaje).toContain("'Sala' y 'Cocina'");
    expect(idsEnConflicto(conflictos)).toEqual(new Set([sala.id, cocina.id]));
  });

  it('detecta un recinto fuera del área construible', () => {
    const conflictos = conflictosLocales(geometria, reemplazar(con(sala, { x: 0.5 })));

    expect(conflictos).toEqual([expect.objectContaining({ tipo: 'FUERA_DE_LIMITES', espacio_id: sala.id })]);
  });

  it('detecta un recinto más angosto que una puerta', () => {
    const conflictos = conflictosLocales(geometria, reemplazar(con(cocina, { ancho: ANCHO_MINIMO_HABITABLE - 0.3 })));

    expect(conflictos).toEqual([expect.objectContaining({ tipo: 'DIMENSION_INVALIDA', espacio_id: cocina.id })]);
  });

  it('detecta un recinto sobre un estacionamiento', () => {
    const conflictos = conflictosLocales(geometria, reemplazar(con(cocina, { x: 6, y: 7 })));

    expect(conflictos).toContainEqual(expect.objectContaining({ tipo: 'SOLAPE', otro_nombre: 'Estac. 1' }));
  });

  it('los recintos de plantas distintas no chocan', () => {
    const conflictos = conflictosLocales(geometria, reemplazar(con(dormitorio, { x: sala.x, y: sala.y })));

    expect(conflictos).toEqual([]);
  });
});

describe('mover y redimensionar recintos (US-06)', () => {
  const limites = limitesConstruibles(geometria);
  const a = con(sala, { id: 'a', x: 2, y: 2, ancho: 2, alto: 2, area_obtenida: 4 });
  const b = con(cocina, { id: 'b', x: 5, y: 2, ancho: 2, alto: 2, area_obtenida: 4 });

  it('usa el rectángulo construible como límite', () => {
    expect(limites).toEqual({ x0: 1, y0: 1, x1: 9, y1: 19 });
  });

  it('mueve en pasos de 5 cm', () => {
    expect(moverRecinto(a, 0.33, -0.02, [], limites)).toMatchObject({ x: 2.35, y: 2, ancho: 2, alto: 2 });
  });

  it('el imán junta el borde con el del recinto vecino', () => {
    // 2.9 + 2 leaves a 10 cm gap to b, which the magnet closes.
    expect(moverRecinto(a, 0.92, 0, [b], limites)).toMatchObject({ x: 3, y: 2 });
  });

  it('el imán también lleva el borde al límite construible', () => {
    expect(moverRecinto(a, -0.88, 0, [], limites).x).toBe(1);
  });

  it('redimensiona desde la esquina lejana y recalcula el área', () => {
    const agrandado = redimensionarRecinto(a, 0.88, 0.5, [b], limites);

    expect(agrandado).toMatchObject({ x: 2, y: 2, ancho: 3, alto: 2.5, area_obtenida: 7.5 });
    expect(redimensionarRecinto(a, -5, -5, [], limites)).toMatchObject({ ancho: 0.3, alto: 0.3 });
  });

  it('ajusta medidas exactas sin imán (teclado y formulario)', () => {
    expect(ajustarRecinto(a, { x: 2.05, alto: 2.4 })).toMatchObject({ x: 2.05, y: 2, alto: 2.4, area_obtenida: 4.8 });
  });

  it('elige el recinto bajo el puntero, nunca la circulación', () => {
    expect(recintoEnPunto(geometria.espacios, 1, 2, 2)?.id).toBe(sala.id);
    expect(recintoEnPunto(geometria.espacios, 1, 3, 5.5)).toBeNull(); // the corridor
    expect(recintoEnPunto(geometria.espacios, 2, 2, 2)?.id).toBe(dormitorio.id);
    expect(pasillo.es_circulacion).toBe(true);
  });

  it('reconoce el asa de redimensión en la esquina superior derecha', () => {
    expect(enEsquinaDeRedimension(sala, 4.05, 4.95, 0.1)).toBe(true);
    expect(enEsquinaDeRedimension(sala, 1, 1, 0.1)).toBe(false);
  });

  it('envía solo los recintos que cambiaron, redondeados al centímetro', () => {
    const editados = reemplazar(con(sala, { x: 1.2345, ancho: 2.7655 }));

    expect(cambiosDeEdicion(geometria.espacios, editados)).toEqual([
      { id: sala.id, planta: 1, x: 1.23, y: 1, ancho: 2.77, alto: 4 },
    ]);
    expect(cambiosDeEdicion(geometria.espacios, geometria.espacios)).toEqual([]);
  });

  it('convierte un punto del lienzo a metros del terreno', () => {
    const t = crearTransformacion({ frente: 10, fondo: 20 }, 760, 34);
    const r = t.rect(2, 3, 1, 1);
    const esquina = t.metros(r.x, r.y + r.h); // bottom-left on screen = (x, y) on the plot

    expect(esquina.x).toBeCloseTo(2, 6);
    expect(esquina.y).toBeCloseTo(3, 6);
  });
});

describe('origen de cada versión (US-06)', () => {
  it('distingue generadas, editadas y restauradas', () => {
    expect(origenVersion(version)).toBe('Generada');
    expect(origenVersion({ geometria: { ...geometria, editado_manualmente: true, version_origen: 'v1.0' } }))
      .toBe('Editada de v1.0');
    expect(origenVersion({ geometria: { ...geometria, restaurada_desde: 'v1.1' } })).toBe('Restaurada de v1.1');
  });
});
