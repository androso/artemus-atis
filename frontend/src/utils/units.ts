import type { UnitSystem } from '../types/plan';

const CM_PER_INCH = 2.54;
const CM_PER_FOOT = 30.48;
const CM2_PER_SQFT = 929.0304;

const EIGHTHS_FRAC: Record<number, string> = {
  1: '1/8',
  2: '1/4',
  3: '3/8',
  4: '1/2',
  5: '5/8',
  6: '3/4',
  7: '7/8',
};

export const UNIT_LABELS: Record<UnitSystem, { short: string; full: string }> = {
  'ft-in': { short: 'ft-in', full: 'Pies y pulgadas (ft-in)' },
  m: { short: 'm', full: 'Metros (m)' },
  cm: { short: 'cm', full: 'Centímetros (cm)' },
  mm: { short: 'mm', full: 'Milímetros (mm)' },
  ft: { short: 'ft', full: 'Pies decimales (ft)' },
  in: { short: 'in', full: 'Pulgadas (in)' },
};

export function isImperial(units: UnitSystem): boolean {
  return units === 'ft-in' || units === 'ft' || units === 'in';
}

export function formatLength(cm: number, units: UnitSystem): string {
  const safe = Number.isFinite(cm) ? Math.max(0, cm) : 0;
  switch (units) {
    case 'm':
      return `${(safe / 100).toFixed(2)} m`;
    case 'cm':
      return `${Math.round(safe)} cm`;
    case 'mm':
      return `${Math.round(safe * 10)} mm`;
    case 'ft':
      return `${(safe / CM_PER_FOOT).toFixed(2)} ft`;
    case 'in':
      return `${(safe / CM_PER_INCH).toFixed(1)}"`;
    case 'ft-in':
    default: {
      const totalInches = safe / CM_PER_INCH;
      const totalEighths = Math.round(totalInches * 8);
      const feet = Math.floor(totalEighths / 96);
      const remEighths = totalEighths % 96;
      const wholeInches = Math.floor(remEighths / 8);
      const frac = remEighths % 8;
      if (frac > 0) {
        if (wholeInches > 0) {
          return `${feet}' ${wholeInches} ${EIGHTHS_FRAC[frac]}"`;
        }
        return `${feet}' ${EIGHTHS_FRAC[frac]}"`;
      }
      return `${feet}' ${wholeInches}"`;
    }
  }
}

/** Short label for rulers (e.g. -14', 4m, 200cm) */
export function formatRulerTick(cm: number, units: UnitSystem): string {
  const sign = cm < -0.001 ? '-' : '';
  const abs = Math.abs(cm);
  if (isImperial(units)) {
    const feet = abs / CM_PER_FOOT;
    if (Math.abs(feet - Math.round(feet)) < 0.05) {
      return `${sign}${Math.round(feet)}'`;
    }
    return `${sign}${feet.toFixed(1)}'`;
  }
  if (units === 'mm') return `${sign}${Math.round(abs * 10)}`;
  if (units === 'cm') return `${sign}${Math.round(abs)}`;
  const meters = abs / 100;
  if (Math.abs(meters - Math.round(meters)) < 0.01) {
    return `${sign}${Math.round(meters)}m`;
  }
  return `${sign}${meters.toFixed(1)}m`;
}

export function formatArea(areaCm2: number, units: UnitSystem): string {
  const safe = Number.isFinite(areaCm2) ? Math.abs(areaCm2) : 0;
  if (isImperial(units)) {
    return `${(safe / CM2_PER_SQFT).toFixed(2)} ft²`;
  }
  return `${(safe / 10000).toFixed(2)} m²`;
}

function parseFraction(raw: string): number {
  const trimmed = raw.trim();
  const fracMatch = trimmed.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (fracMatch) {
    const num = Number(fracMatch[1]);
    const den = Number(fracMatch[2]);
    return den > 0 ? num / den : 0;
  }
  return Number(trimmed) || 0;
}

/**
 * Parse flexible user input into canonical centimeters.
 * Supports:
 *   - "14' 6\"", "14' 6 1/2\"", "12' 0\"", "12'"
 *   - "12 ft", "12.5ft", "36 in", "36\""
 *   - "4.2 m", "4,2m", "400 cm", "3500 mm"
 *   - Bare numbers interpreted in `defaultUnits` (feet for ft-in/ft, meters for m, etc.)
 */
export function parseLengthInput(raw: string, defaultUnits: UnitSystem): number | null {
  const normalized = raw
    .trim()
    .replace(/,/g, '.')
    .replace(/[′’]/g, "'")
    .replace(/[″“”]/g, '"')
    .toLowerCase();

  if (!normalized) return null;

  // Feet & inches format: 14' 6 1/2" or 14' 6" or 14'
  const ftInMatch = normalized.match(
    /^(\d+(?:\.\d+)?)\s*(?:'|ft)\s*(?:(\d+(?:\.\d+)?)(?:\s+(\d+\s*\/\s*\d+))?|(\d+\s*\/\s*\d+))?\s*(?:"|in)?$/
  );
  if (ftInMatch) {
    const feet = Number(ftInMatch[1]);
    let inches = 0;
    if (ftInMatch[2]) inches += Number(ftInMatch[2]);
    if (ftInMatch[3]) inches += parseFraction(ftInMatch[3]);
    if (ftInMatch[4]) inches += parseFraction(ftInMatch[4]);
    const cm = (feet * 12 + inches) * CM_PER_INCH;
    return Number.isFinite(cm) && cm > 0 ? cm : null;
  }

  // Inches only: 36" or 36 1/2" or 36 in
  const inMatch = normalized.match(
    /^(?:(\d+(?:\.\d+)?)(?:\s+(\d+\s*\/\s*\d+))?|(\d+\s*\/\s*\d+))\s*(?:"|in|pulg)$/
  );
  if (inMatch) {
    let inches = 0;
    if (inMatch[1]) inches += Number(inMatch[1]);
    if (inMatch[2]) inches += parseFraction(inMatch[2]);
    if (inMatch[3]) inches += parseFraction(inMatch[3]);
    const cm = inches * CM_PER_INCH;
    return Number.isFinite(cm) && cm > 0 ? cm : null;
  }

  // Explicit metric suffixes
  const metricMatch = normalized.match(/^(\d+(?:\.\d+)?)\s*(mm|cm|m)$/);
  if (metricMatch) {
    const val = Number(metricMatch[1]);
    const unit = metricMatch[2];
    if (!Number.isFinite(val) || val <= 0) return null;
    if (unit === 'mm') return val / 10;
    if (unit === 'cm') return val;
    return val * 100;
  }

  // Bare number -> interpret using current plan unit
  const num = Number(normalized);
  if (Number.isFinite(num) && num > 0) {
    switch (defaultUnits) {
      case 'ft-in':
      case 'ft':
        return num * CM_PER_FOOT;
      case 'in':
        return num * CM_PER_INCH;
      case 'm':
        return num * 100;
      case 'mm':
        return num / 10;
      case 'cm':
      default:
        return num;
    }
  }

  return null;
}

/** Choose a visually clean architectural grid step (cm) for the current zoom & unit system */
export function getAdaptiveGridStepCm(units: UnitSystem, pxPerCm: number): number {
  const candidates = isImperial(units)
    ? [7.62, 15.24, 30.48, 60.96, 121.92, 243.84] // 3", 6", 1', 2', 4', 8'
    : [10, 25, 50, 100, 200, 500];

  const targetPx = 56;
  let best = candidates[2];
  let bestDiff = Infinity;
  for (const step of candidates) {
    const diff = Math.abs(step * pxPerCm - targetPx);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = step;
    }
  }
  return best;
}

/** Snap step in cm when dragging/drawing */
export function getSnapStepCm(units: UnitSystem): number {
  return isImperial(units) ? 2.54 : 5; // 1 inch or 5 cm
}
