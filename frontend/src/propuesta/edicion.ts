import type {
  ConflictoEspacial,
  EspacioEditado,
  GeometriaEspacio,
  GeometriaLayout,
  VersionLayout,
} from '../types/artemus';

/**
 * Manual editing of a layout (US-06), as pure functions so the canvas, the form
 * and the tests share them. Measures are meters; `y` grows from the street.
 *
 * The browser checks what it can see at once (bounds, overlaps, parking bays and
 * the narrowest side) and marks those rooms in red. The server repeats the same
 * checks, recomputes doors and windows, and also rejects rooms left without
 * access from the main door.
 */

/** Same limits as the layout engine. */
export const ANCHO_MINIMO_HABITABLE = 0.9;
const EPSILON = 0.02;
/** Moves and resizes go in steps of 5 cm... */
export const PASO_EDICION = 0.05;
/** ...and an edge closer than this to another edge snaps onto it, so rooms touch exactly. */
export const TOLERANCIA_IMAN = 0.15;
/** Smallest side while dragging, so a room never collapses (it still shows in red below 0.9 m). */
const LADO_MINIMO_ARRASTRE = 0.3;

export function redondear(valor: number): number {
  return Math.round(valor * 100) / 100;
}

function alPaso(valor: number): number {
  return Math.round(valor / PASO_EDICION) * PASO_EDICION;
}

interface Limites {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Where rooms may stand: the buildable rectangle, which already respects the setbacks. */
export function limitesConstruibles(geometria: Pick<GeometriaLayout, 'terreno'>): Limites {
  const { terreno } = geometria;
  const x0 = Math.max(terreno.origen_x, terreno.retiro);
  const y0 = Math.max(terreno.origen_y, terreno.retiro);
  return {
    x0,
    y0,
    x1: Math.min(terreno.origen_x + terreno.ancho_construible, terreno.frente - terreno.retiro),
    y1: Math.min(terreno.origen_y + terreno.fondo_construible, terreno.fondo - terreno.retiro),
  };
}

function traslape(
  a: { x: number; y: number; ancho: number; alto: number },
  b: { x: number; y: number; ancho: number; alto: number },
): boolean {
  const enX = Math.min(a.x + a.ancho, b.x + b.ancho) - Math.max(a.x, b.x);
  const enY = Math.min(a.y + a.alto, b.y + b.alto) - Math.max(a.y, b.y);
  return enX > EPSILON && enY > EPSILON;
}

/** Conflicts visible before saving: everything the server checks except access. */
export function conflictosLocales(
  geometria: Pick<GeometriaLayout, 'terreno' | 'estacionamientos_geom'>,
  espacios: GeometriaEspacio[],
): ConflictoEspacial[] {
  const conflictos: ConflictoEspacial[] = [];
  const limites = limitesConstruibles(geometria);
  for (const espacio of espacios) {
    const { id: espacio_id, nombre } = espacio;
    if (!espacio.es_circulacion && Math.min(espacio.ancho, espacio.alto) < ANCHO_MINIMO_HABITABLE - EPSILON) {
      conflictos.push({
        tipo: 'DIMENSION_INVALIDA', espacio_id, nombre,
        mensaje: `'${nombre}' mide ${formatMetros(espacio.ancho)} × ${formatMetros(espacio.alto)} m; `
          + `su lado menor debe medir al menos ${formatMetros(ANCHO_MINIMO_HABITABLE)} m.`,
      });
    }
    if (
      espacio.x < limites.x0 - EPSILON || espacio.y < limites.y0 - EPSILON ||
      espacio.x + espacio.ancho > limites.x1 + EPSILON || espacio.y + espacio.alto > limites.y1 + EPSILON
    ) {
      conflictos.push({
        tipo: 'FUERA_DE_LIMITES', espacio_id, nombre,
        mensaje: `'${nombre}' excede el área construible del terreno.`,
      });
    }
  }
  espacios.forEach((a, indice) => {
    for (const b of espacios.slice(indice + 1)) {
      if (a.planta === b.planta && traslape(a, b)) {
        conflictos.push({
          tipo: 'SOLAPE', espacio_id: a.id, otro_espacio_id: b.id, nombre: a.nombre, otro_nombre: b.nombre,
          mensaje: `Colisión entre '${a.nombre}' y '${b.nombre}' en planta ${a.planta}.`,
        });
      }
    }
  });
  for (const bahia of geometria.estacionamientos_geom) {
    for (const espacio of espacios) {
      if (espacio.planta === bahia.planta && traslape(espacio, bahia)) {
        conflictos.push({
          tipo: 'SOLAPE', espacio_id: espacio.id, nombre: espacio.nombre, otro_nombre: bahia.etiqueta,
          mensaje: `Colisión entre '${espacio.nombre}' y '${bahia.etiqueta}' en planta ${bahia.planta}.`,
        });
      }
    }
  }
  return conflictos;
}

/** Every room a conflict names, to draw it in red. */
export function idsEnConflicto(conflictos: ConflictoEspacial[]): Set<string> {
  const ids = new Set<string>();
  for (const conflicto of conflictos) {
    if (conflicto.espacio_id) ids.add(conflicto.espacio_id);
    if (conflicto.otro_espacio_id) ids.add(conflicto.otro_espacio_id);
  }
  return ids;
}

/** The rooms whose place or size changed, as the edit request expects them. */
export function cambiosDeEdicion(base: GeometriaEspacio[], editados: GeometriaEspacio[]): EspacioEditado[] {
  const porId = new Map(base.map((espacio) => [espacio.id, espacio]));
  return editados.flatMap((espacio) => {
    const original = porId.get(espacio.id);
    const cambio = original && (
      original.planta !== espacio.planta ||
      (['x', 'y', 'ancho', 'alto'] as const).some((campo) => Math.abs(original[campo] - espacio[campo]) > 0.005)
    );
    if (!cambio) return [];
    const { id, planta, x, y, ancho, alto } = espacio;
    return [{ id, planta, x: redondear(x), y: redondear(y), ancho: redondear(ancho), alto: redondear(alto) }];
  });
}

/** The shift (≤ TOLERANCIA_IMAN) that puts one of `bordes` onto one of `objetivos`, or 0. */
function iman(bordes: number[], objetivos: number[]): number {
  let mejor: number | null = null;
  for (const borde of bordes) {
    for (const objetivo of objetivos) {
      const desplazamiento = objetivo - borde;
      if (Math.abs(desplazamiento) <= TOLERANCIA_IMAN && (mejor === null || Math.abs(desplazamiento) < Math.abs(mejor))) {
        mejor = desplazamiento;
      }
    }
  }
  return mejor ?? 0;
}

function objetivos(otros: GeometriaEspacio[], limites: Limites) {
  return {
    enX: [limites.x0, limites.x1, ...otros.flatMap((o) => [o.x, o.x + o.ancho])],
    enY: [limites.y0, limites.y1, ...otros.flatMap((o) => [o.y, o.y + o.alto])],
  };
}

function conMedidas(espacio: GeometriaEspacio, x: number, y: number, ancho: number, alto: number): GeometriaEspacio {
  const medidas = { x: redondear(x), y: redondear(y), ancho: redondear(ancho), alto: redondear(alto) };
  return { ...espacio, ...medidas, area_obtenida: redondear(medidas.ancho * medidas.alto) };
}

/**
 * Move a room by (dx, dy) meters in 5 cm steps; an edge near another room's edge
 * or the buildable limit snaps onto it. `otros` are the other spaces of its floor.
 */
export function moverRecinto(
  espacio: GeometriaEspacio,
  dx: number,
  dy: number,
  otros: GeometriaEspacio[],
  limites: Limites,
): GeometriaEspacio {
  const { enX, enY } = objetivos(otros, limites);
  let x = espacio.x + alPaso(dx);
  let y = espacio.y + alPaso(dy);
  x += iman([x, x + espacio.ancho], enX);
  y += iman([y, y + espacio.alto], enY);
  return conMedidas(espacio, x, y, espacio.ancho, espacio.alto);
}

/**
 * Resize a room from its far corner (right edge and back edge, the top-right
 * corner on the canvas) by (dAncho, dAlto) meters, with the same steps and snapping.
 */
export function redimensionarRecinto(
  espacio: GeometriaEspacio,
  dAncho: number,
  dAlto: number,
  otros: GeometriaEspacio[],
  limites: Limites,
): GeometriaEspacio {
  const { enX, enY } = objetivos(otros, limites);
  let derecha = espacio.x + espacio.ancho + alPaso(dAncho);
  let fondo = espacio.y + espacio.alto + alPaso(dAlto);
  derecha += iman([derecha], enX);
  fondo += iman([fondo], enY);
  return conMedidas(
    espacio,
    espacio.x,
    espacio.y,
    Math.max(LADO_MINIMO_ARRASTRE, derecha - espacio.x),
    Math.max(LADO_MINIMO_ARRASTRE, fondo - espacio.y),
  );
}

/** Move and resize by exact amounts, without snapping (keyboard and form input). */
export function ajustarRecinto(
  espacio: GeometriaEspacio,
  cambios: Partial<Pick<GeometriaEspacio, 'x' | 'y' | 'ancho' | 'alto'>>,
): GeometriaEspacio {
  const { x = espacio.x, y = espacio.y, ancho = espacio.ancho, alto = espacio.alto } = cambios;
  return conMedidas(espacio, x, y, Math.max(LADO_MINIMO_ARRASTRE, ancho), Math.max(LADO_MINIMO_ARRASTRE, alto));
}

/** The room under a point of a floor (the last drawn wins), or null. Circulation is not editable. */
export function recintoEnPunto(
  espacios: GeometriaEspacio[],
  planta: number,
  x: number,
  y: number,
): GeometriaEspacio | null {
  const candidatos = espacios.filter(
    (e) => e.planta === planta && !e.es_circulacion && x >= e.x && x <= e.x + e.ancho && y >= e.y && y <= e.y + e.alto,
  );
  return candidatos.at(-1) ?? null;
}

/** Whether a point is on the resize handle: the room's far corner (top-right on the canvas). */
export function enEsquinaDeRedimension(espacio: GeometriaEspacio, x: number, y: number, tolerancia: number): boolean {
  return Math.abs(x - (espacio.x + espacio.ancho)) <= tolerancia && Math.abs(y - (espacio.y + espacio.alto)) <= tolerancia;
}

/** Where a version comes from: generated, edited from another, or restored. */
export function origenVersion(version: Pick<VersionLayout, 'geometria'>): string {
  const { geometria } = version;
  if (geometria.restaurada_desde) return `Restaurada de ${geometria.restaurada_desde}`;
  if (geometria.editado_manualmente) return `Editada de ${geometria.version_origen ?? 'otra versión'}`;
  return 'Generada';
}

export function formatMetros(valor: number): string {
  return new Intl.NumberFormat('es-SV', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(valor);
}
