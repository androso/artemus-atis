import type { EstadoVersion, GeometriaEspacio, GeometriaLayout, GeometriaTerreno } from '../types/artemus';
import { formatArea } from '../espacios/validation';

/** Pixel rectangle on the canvas (origin top-left, y grows downward). */
export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Transformacion {
  /** Pixels per meter. */
  escala: number;
  ancho: number;
  alto: number;
  /** Plot meters (y = 0 at the street) → canvas pixels, with the street at the bottom. */
  rect: (x: number, y: number, ancho: number, alto: number) => PixelRect;
  /** Canvas pixels → plot meters (the inverse of `rect` for a point). */
  metros: (px: number, py: number) => { x: number; y: number };
}

/** Fit the whole plot into ``anchoLienzo`` pixels, keeping ``margen`` free on every side. */
export function crearTransformacion(
  terreno: Pick<GeometriaTerreno, 'frente' | 'fondo'>,
  anchoLienzo: number,
  margen: number,
  altoMaximo = Number.POSITIVE_INFINITY,
): Transformacion {
  const escala = Math.min(
    (anchoLienzo - 2 * margen) / terreno.frente,
    (altoMaximo - 2 * margen) / terreno.fondo,
  );
  const ancho = Math.round(terreno.frente * escala + 2 * margen);
  const alto = Math.round(terreno.fondo * escala + 2 * margen);
  return {
    escala,
    ancho,
    alto,
    rect: (x, y, w, h) => ({
      x: margen + x * escala,
      y: margen + (terreno.fondo - y - h) * escala,
      w: w * escala,
      h: h * escala,
    }),
    metros: (px, py) => ({
      x: (px - margen) / escala,
      y: terreno.fondo - (py - margen) / escala,
    }),
  };
}

/** Every floor of the layout, 1..numero_plantas: a floor with only the stairs is still drawn. */
export function plantasDe(geometria: Pick<GeometriaLayout, 'numero_plantas'>): number[] {
  return Array.from({ length: Math.max(1, geometria.numero_plantas) }, (_, indice) => indice + 1);
}

export function espaciosDePlanta(
  geometria: Pick<GeometriaLayout, 'espacios'>,
  planta: number,
): GeometriaEspacio[] {
  return geometria.espacios.filter((espacio) => espacio.planta === planta);
}

export interface Etiqueta {
  lineas: string[];
  tamano: number;
}

const TAMANOS_FUENTE = [12, 11, 10, 9] as const;
const RELLENO = 4;

function recortar(texto: string, maximo: number, medir: (texto: string, tamano: number) => number, tamano: number) {
  if (medir(texto, tamano) <= maximo) return texto;
  let recortado = texto;
  while (recortado.length > 1 && medir(`${recortado}…`, tamano) > maximo) {
    recortado = recortado.slice(0, -1);
  }
  return recortado.length > 1 ? `${recortado}…` : null;
}

/** Split ``texto`` into two lines at a space so that both fit, or return null. */
function enDosLineas(
  texto: string,
  maximo: number,
  medir: (texto: string, tamano: number) => number,
  tamano: number,
): [string, string] | null {
  const palabras = texto.split(' ');
  for (let corte = palabras.length - 1; corte >= 1; corte -= 1) {
    const primera = palabras.slice(0, corte).join(' ');
    const segunda = palabras.slice(corte).join(' ');
    if (medir(primera, tamano) <= maximo && medir(segunda, tamano) <= maximo) return [primera, segunda];
  }
  return null;
}

/**
 * Pick the label for a room: its name (on one line, or two when that keeps it
 * whole) above its area, or a shortened name, or just the area, or nothing on a
 * room too small to read. ``medir`` returns the width of a text at a font size,
 * so this works with any canvas or in tests.
 */
export function etiquetaRecinto(
  nombre: string,
  area: number,
  caja: Pick<PixelRect, 'w' | 'h'>,
  medir: (texto: string, tamano: number) => number,
): Etiqueta | null {
  const anchoUtil = caja.w - 2 * RELLENO;
  const altoUtil = caja.h - 2 * RELLENO;
  const textoArea = `${formatArea(area)} m²`;
  for (const tamano of TAMANOS_FUENTE) {
    const altoLinea = tamano * 1.25;
    if (medir(textoArea, tamano) > anchoUtil || altoLinea > caja.h - 2) continue;
    if (2 * altoLinea <= altoUtil) {
      if (medir(nombre, tamano) <= anchoUtil) return { lineas: [nombre, textoArea], tamano };
      const partido = 3 * altoLinea <= altoUtil ? enDosLineas(nombre, anchoUtil, medir, tamano) : null;
      if (partido) return { lineas: [...partido, textoArea], tamano };
      const nombreVisible = recortar(nombre, anchoUtil, medir, tamano);
      if (nombreVisible) return { lineas: [nombreVisible, textoArea], tamano };
    }
    return { lineas: [textoArea], tamano };
  }
  return null;
}

/** "+1,5", "−2,25" or "0" for a difference in m². */
export function formatDiferencia(valor: number): string {
  if (Math.abs(valor) < 0.005) return '0';
  return `${valor > 0 ? '+' : '−'}${formatArea(Math.abs(valor))}`;
}

export function formatFechaVersion(iso: string): string {
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return iso;
  return new Intl.DateTimeFormat('es-SV', { dateStyle: 'medium', timeStyle: 'short' }).format(fecha);
}

export const ETIQUETAS_ESTADO: Record<EstadoVersion, string> = {
  BORRADOR: 'Borrador',
  ACEPTADA: 'Aceptada',
  OBSOLETA: 'Obsoleta',
};
