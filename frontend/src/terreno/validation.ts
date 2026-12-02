import type { Orientacion, Terreno, TerrenoInput } from '../types/artemus';

/** Same default as TerrenoController on the server. The consistency margin comes from the API. */
export const RETIRO_DEFECTO = 1;

type Medida = 'frente' | 'fondo' | 'area_total';

/** Same realistic ranges as RANGOS in TerrenoController. */
export const RANGOS: Record<Medida, { min: number; max: number; unidad: string }> = {
  frente: { min: 1, max: 1_000, unidad: 'm' },
  fondo: { min: 1, max: 1_000, unidad: 'm' },
  area_total: { min: 1, max: 1_000_000, unidad: 'm²' },
};

export const ORIENTACIONES: ReadonlyArray<{ value: Orientacion; label: string }> = [
  { value: 'NORTE', label: 'Norte' },
  { value: 'SUR', label: 'Sur' },
  { value: 'ESTE', label: 'Este' },
  { value: 'OESTE', label: 'Oeste' },
];

/** The form keeps what the user typed; numbers are parsed on validation. */
export interface TerrenoFormValues {
  frente: string;
  fondo: string;
  area_total: string;
  orientacion: Orientacion | '';
  retiro: string;
}

export type TerrenoField = keyof TerrenoFormValues;
export type TerrenoFieldErrors = Partial<Record<TerrenoField, string>>;

export const EMPTY_TERRENO_FORM: TerrenoFormValues = {
  frente: '',
  fondo: '',
  area_total: '',
  orientacion: '',
  retiro: String(RETIRO_DEFECTO),
};

const LABELS: Record<Medida, string> = {
  frente: 'el frente',
  fondo: 'el fondo',
  area_total: 'el área total',
};

/** 1000000 → '1 000 000', as the server writes it. */
function formatInteger(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** Parse a measure typed with a dot or a comma as decimal separator. */
export function parseMeasure(value: string): number | null {
  const normalized = value.trim().replace(',', '.');
  if (normalized.length === 0) {
    return null;
  }
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

export function formatMeasure(value: number): string {
  return String(Math.round(value * 100) / 100);
}

export function terrenoToFormValues(terreno: Terreno): TerrenoFormValues {
  return {
    frente: formatMeasure(terreno.frente),
    fondo: formatMeasure(terreno.fondo),
    area_total: formatMeasure(terreno.area_total),
    orientacion: terreno.orientacion,
    retiro: formatMeasure(terreno.retiro),
  };
}

/** Area shown in the form while the user has not typed one: frente × fondo. */
export function suggestedArea(values: Pick<TerrenoFormValues, 'frente' | 'fondo'>): string {
  const frente = parseMeasure(values.frente);
  const fondo = parseMeasure(values.fondo);
  return frente !== null && fondo !== null && frente > 0 && fondo > 0 ? formatMeasure(frente * fondo) : '';
}

/**
 * Same estimate as TerrenoController.calcular_area_construible: the setback rectangle,
 * scaled down when the plot is smaller than frente × fondo, so it never exceeds area_total.
 */
export function calcularAreaConstruible(frente: number, fondo: number, areaTotal: number, retiro: number): number {
  const rectangulo = Math.max(0, (frente - 2 * retiro) * (fondo - 2 * retiro));
  return rectangulo * Math.min(1, areaTotal / (frente * fondo));
}

/**
 * Mirrors the server's rules (AC1 and AC3) so the user sees errors before sending.
 * Returns the parsed input only when there are no errors.
 */
export function validateTerrenoForm(values: TerrenoFormValues): {
  errors: TerrenoFieldErrors;
  input: TerrenoInput | null;
} {
  const errors: TerrenoFieldErrors = {};
  const measures: Partial<Record<Medida, number>> = {};

  for (const field of ['frente', 'fondo', 'area_total'] as const) {
    const number = parseMeasure(values[field]);
    const { min, max, unidad } = RANGOS[field];
    if (number === null) {
      errors[field] = `Escribe ${LABELS[field]} en números.`;
    } else if (number < min || number > max) {
      const label = `${LABELS[field].charAt(0).toUpperCase()}${LABELS[field].slice(1)}`;
      errors[field] = `${label} debe estar entre ${formatInteger(min)} y ${formatInteger(max)} ${unidad}.`;
    } else {
      measures[field] = number;
    }
  }

  const retiro = values.retiro.trim() === '' ? RETIRO_DEFECTO : parseMeasure(values.retiro);
  if (retiro === null) {
    errors.retiro = 'Escribe el retiro en números.';
  } else if (retiro < 0) {
    errors.retiro = 'El retiro no puede ser negativo.';
  } else if (measures.frente !== undefined && measures.fondo !== undefined) {
    const shortestSide = Math.min(measures.frente, measures.fondo);
    if (2 * retiro >= shortestSide) {
      errors.retiro = `El retiro deja el terreno sin área construible: debe ser menor que ${formatMeasure(shortestSide / 2)} m.`;
    }
  }

  if (values.orientacion === '') {
    errors.orientacion = 'Selecciona la orientación del frente.';
  }

  if (
    Object.keys(errors).length > 0 ||
    measures.frente === undefined ||
    measures.fondo === undefined ||
    measures.area_total === undefined ||
    retiro === null ||
    values.orientacion === ''
  ) {
    return { errors, input: null };
  }

  return {
    errors,
    input: {
      frente: measures.frente,
      fondo: measures.fondo,
      area_total: measures.area_total,
      orientacion: values.orientacion,
      retiro,
    },
  };
}

/** True when the area differs from frente × fondo by more than the server's margin (AC2). */
export function isAreaInconsistent(input: Pick<TerrenoInput, 'frente' | 'fondo' | 'area_total'>, margen: number): boolean {
  const expected = input.frente * input.fondo;
  return Math.abs(input.area_total - expected) / expected > margen;
}
