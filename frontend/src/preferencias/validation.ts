import type {
  EspacioRequerido,
  PreferenciasViviendaInput,
} from '../types/artemus';

export interface PreferenciasDraft {
  estilo: string;
  numeroPlantas: string;
  estacionamientos: string;
  ampliacion: boolean;
  distribucionNiveles: Record<string, string>;
}

export type PreferenciasField = 'estilo' | 'numero_plantas' | 'estacionamientos' | 'distribucion_niveles';
export type PreferenciasErrors = Partial<Record<PreferenciasField, string>> & Record<string, string | undefined>;

interface ValidatePreferenciasArgs {
  draft: PreferenciasDraft;
  estilos: readonly string[];
  espacios: readonly EspacioRequerido[];
}

interface ValidatePreferenciasResult {
  errors: PreferenciasErrors;
  input: PreferenciasViviendaInput | null;
}

function parseInteger(value: string): number | null {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : null;
}

export function validatePreferenciasForm({ draft, estilos, espacios }: ValidatePreferenciasArgs): ValidatePreferenciasResult {
  const errors: PreferenciasErrors = {};
  const numeroPlantas = parseInteger(draft.numeroPlantas);
  const estacionamientos = parseInteger(draft.estacionamientos);

  if (!estilos.includes(draft.estilo)) {
    errors.estilo = 'Selecciona un estilo disponible.';
  }
  if (numeroPlantas === null || numeroPlantas < 1 || numeroPlantas > 3) {
    errors.numero_plantas = 'El número de plantas debe ser de 1 a 3.';
  }
  if (estacionamientos === null || estacionamientos < 0 || estacionamientos > 10) {
    errors.estacionamientos = 'Los estacionamientos deben ser de 0 a 10.';
  }

  const distribucion: Record<string, number> = {};
  if (numeroPlantas !== null && numeroPlantas >= 1 && numeroPlantas <= 3) {
    for (const espacio of espacios) {
      const planta = parseInteger(draft.distribucionNiveles[espacio.espacio_id] ?? '');
      if (planta === null || planta < 1 || planta > numeroPlantas) {
        errors[`distribucion_niveles.${espacio.espacio_id}`] = 'Asigna este espacio a una planta disponible.';
      } else {
        distribucion[espacio.espacio_id] = planta;
      }
    }
  }

  if (Object.keys(errors).length > 0 || numeroPlantas === null || estacionamientos === null) {
    return { errors, input: null };
  }

  return {
    errors,
    input: {
      estilo: draft.estilo,
      numero_plantas: numeroPlantas,
      estacionamientos,
      ampliacion: draft.ampliacion,
      distribucion_niveles: distribucion,
    },
  };
}
