import type { EspacioCatalogoItem, EspacioInput, EspacioZona } from '../types/artemus';

export const ESPACIO_ZONAS: readonly {
  value: EspacioZona;
  label: string;
}[] = [
  { value: 'social', label: 'Social' },
  { value: 'privada', label: 'Privada' },
  { value: 'servicio', label: 'Servicio' },
];

export type EspacioSeleccion =
  | { kind: 'catalogo'; item: EspacioCatalogoItem }
  | { kind: 'personalizado'; tipo: string; zona: EspacioZona };

export type EspacioField = 'tipo' | 'zona' | 'cantidad' | 'area_deseada';
export type EspacioFieldErrors = Partial<Record<EspacioField, string>>;
const MAX_ESPACIO_AREA = 1_000_000;

export interface EspacioFormCandidate {
  selection: EspacioSeleccion;
  cantidad: string;
  areaDeseada: string;
  plantaPreferida: number;
}

export interface EspacioValidationResult {
  input: EspacioInput | null;
  errors: EspacioFieldErrors;
}

function parseArea(value: string): number | null {
  const normalized = value.trim().replace(',', '.');
  if (!/^\d+(?:\.\d+)?$/.test(normalized)) {
    return null;
  }
  const result = Number(normalized);
  return Number.isFinite(result) ? result : null;
}

export function minimumCustomArea(tipo: string): number {
  const normalized = tipo
    .toLocaleLowerCase('es')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  if (normalized.includes('dormitorio principal')) return 9;
  if (normalized.includes('dormitorio') || normalized.includes('habitacion') || normalized.includes('cuarto')) return 7.5;
  if (normalized.includes('bano completo')) return 3;
  if (normalized.includes('bano')) return 2;
  if (normalized.includes('cocina')) return 6;
  if (normalized.includes('sala')) return 12;
  return 2;
}

export function validateEspacioForm(candidate: EspacioFormCandidate): EspacioValidationResult {
  const errors: EspacioFieldErrors = {};
  const selection = candidate.selection;
  const custom = selection.kind === 'personalizado';
  const tipo = selection.kind === 'personalizado' ? selection.tipo.trim() : selection.item.tipo;
  const zona = selection.kind === 'personalizado' ? selection.zona : selection.item.zona;
  const areaMinima = selection.kind === 'personalizado'
    ? minimumCustomArea(tipo)
    : selection.item.area_minima;
  const cantidad = Number(candidate.cantidad);
  const areaDeseada = parseArea(candidate.areaDeseada);

  if (tipo.length < 2 || tipo.length > 80) {
    errors.tipo = 'Escribe un nombre de entre 2 y 80 caracteres.';
  }
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 10) {
    errors.cantidad = 'La cantidad debe ser un número entero entre 1 y 10.';
  }
  if (areaDeseada === null || areaDeseada < areaMinima) {
    errors.area_deseada = `El área deseada debe ser de al menos ${formatArea(areaMinima)} m².`;
  } else if (areaDeseada > MAX_ESPACIO_AREA) {
    errors.area_deseada = `El área deseada no puede superar ${formatArea(MAX_ESPACIO_AREA)} m².`;
  }

  if (Object.keys(errors).length > 0 || areaDeseada === null || !Number.isInteger(cantidad)) {
    return { input: null, errors };
  }

  return {
    input: {
      tipo,
      zona,
      cantidad,
      area_deseada: areaDeseada,
      es_personalizado: custom,
      planta_preferida: candidate.plantaPreferida,
    },
    errors,
  };
}

export function formatArea(value: number): string {
  return new Intl.NumberFormat('es-SV', { maximumFractionDigits: 2 }).format(value);
}
