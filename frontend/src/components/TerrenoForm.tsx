import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Save, TriangleAlert } from 'lucide-react';
import { ArtemusApiError, getTerreno, saveTerreno } from '../api/artemusClient';
import type { ArtemusProject, Terreno } from '../types/artemus';
import {
  EMPTY_TERRENO_FORM,
  ORIENTACIONES,
  calcularAreaConstruible,
  formatMeasure,
  isAreaInconsistent,
  suggestedArea,
  terrenoToFormValues,
  validateTerrenoForm,
  type TerrenoField,
  type TerrenoFieldErrors,
  type TerrenoFormValues,
} from '../terreno/validation';

interface TerrenoFormProps {
  project: ArtemusProject;
  readOnly: boolean;
}

type LoadState = 'loading' | 'ready' | 'failed';

const TERRENO_FIELDS: readonly TerrenoField[] = ['frente', 'fondo', 'area_total', 'orientacion', 'retiro'];

function getErrorMessage(error: unknown): string {
  if (error instanceof ArtemusApiError) {
    return error.message;
  }
  return 'No se pudo conectar con Artemus. Inténtalo de nuevo.';
}

function pickTerrenoErrors(campos: Record<string, string>): TerrenoFieldErrors {
  const errors: TerrenoFieldErrors = {};
  for (const field of TERRENO_FIELDS) {
    if (campos[field]) {
      errors[field] = campos[field];
    }
  }
  return errors;
}

/** The area is "typed" when it differs from frente × fondo; otherwise it follows them. */
function areaWasTyped(values: TerrenoFormValues): boolean {
  return values.area_total !== '' && values.area_total !== suggestedArea(values);
}

export default function TerrenoForm({ project, readOnly }: TerrenoFormProps) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [saved, setSaved] = useState<Terreno | null>(null);
  // Set from the server on load, before the form renders: the warning uses the same margin as the save.
  const [margen, setMargen] = useState(0);
  const [values, setValues] = useState<TerrenoFormValues>(EMPTY_TERRENO_FORM);
  const [areaTyped, setAreaTyped] = useState(false);
  const [errors, setErrors] = useState<TerrenoFieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{ advertencia: string | null } | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    let isActive = true;
    setLoadState('loading');
    getTerreno(project.proyecto_id)
      .then(({ terreno, margen_consistencia }) => {
        if (!isActive) return;
        const initial = terreno ? terrenoToFormValues(terreno) : EMPTY_TERRENO_FORM;
        setSaved(terreno);
        setMargen(margen_consistencia);
        setValues(initial);
        setAreaTyped(areaWasTyped(initial));
        setLoadState('ready');
      })
      .catch((error: unknown) => {
        if (!isActive) return;
        setServerError(getErrorMessage(error));
        setLoadState('failed');
      });
    return () => {
      isActive = false;
    };
  }, [project.proyecto_id]);

  const formValues: TerrenoFormValues = areaTyped ? values : { ...values, area_total: suggestedArea(values) };
  const { input: preview } = validateTerrenoForm(formValues);

  function updateField<Field extends TerrenoField>(field: Field, value: TerrenoFormValues[Field]) {
    setValues((previous) => ({ ...previous, [field]: value }));
    if (field === 'area_total') {
      setAreaTyped(value !== '');
    }
    setErrors((previous) => {
      const next = { ...previous };
      delete next[field];
      return next;
    });
    setServerError(null);
    setOutcome(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { errors: formErrors, input } = validateTerrenoForm(formValues);
    setErrors(formErrors);
    setServerError(null);
    setOutcome(null);
    if (!input) {
      return;
    }

    setIsSaving(true);
    try {
      const result = await saveTerreno(project.proyecto_id, input);
      const next = terrenoToFormValues(result.terreno);
      setSaved(result.terreno);
      setValues(next);
      setAreaTyped(areaWasTyped(next));
      setOutcome({ advertencia: result.advertencia });
    } catch (error: unknown) {
      if (error instanceof ArtemusApiError) {
        setErrors(pickTerrenoErrors(error.campos));
      }
      setServerError(getErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  }

  if (loadState === 'loading') {
    return <p className="loading-state">Cargando el terreno…</p>;
  }
  if (loadState === 'failed') {
    return <p className="notice" role="alert">{serverError}</p>;
  }
  if (readOnly && !saved) {
    return <p className="empty-state">El propietario todavía no registra el terreno de este proyecto.</p>;
  }

  const buildableArea = preview
    ? calcularAreaConstruible(preview.frente, preview.fondo, preview.area_total, preview.retiro)
    : saved?.area_construible_planta ?? null;

  function fieldProps(field: Exclude<TerrenoField, 'orientacion'>) {
    return {
      id: `terreno-${field}`,
      name: field,
      inputMode: 'decimal' as const,
      'aria-invalid': Boolean(errors[field]),
      'aria-describedby': errors[field] ? `terreno-${field}-error` : undefined,
    };
  }

  function fieldError(field: TerrenoField) {
    return errors[field] && <span className="field-error" id={`terreno-${field}-error`}>{errors[field]}</span>;
  }

  return (
    <form className="terreno-form" onSubmit={(event) => void handleSubmit(event)} noValidate>
      <fieldset disabled={readOnly || isSaving}>
        <legend className="sr-only">Datos del terreno</legend>
        <div className="form-grid">
          <label className="field" htmlFor="terreno-frente">
            <span>Frente (m)</span>
            <input {...fieldProps('frente')} value={values.frente} onChange={(event) => updateField('frente', event.currentTarget.value)} />
            {fieldError('frente')}
          </label>

          <label className="field" htmlFor="terreno-fondo">
            <span>Fondo (m)</span>
            <input {...fieldProps('fondo')} value={values.fondo} onChange={(event) => updateField('fondo', event.currentTarget.value)} />
            {fieldError('fondo')}
          </label>

          <label className="field" htmlFor="terreno-area_total">
            <span>Área total (m²)</span>
            <input
              {...fieldProps('area_total')}
              value={formValues.area_total}
              onChange={(event) => updateField('area_total', event.currentTarget.value)}
            />
            {fieldError('area_total') || (
              !readOnly && <span className="field-hint">{areaTyped ? 'Valor escrito a mano.' : 'Se calcula con frente × fondo; puedes cambiarlo.'}</span>
            )}
          </label>

          <label className="field" htmlFor="terreno-orientacion">
            <span>Orientación del frente</span>
            <select
              id="terreno-orientacion"
              name="orientacion"
              value={values.orientacion}
              aria-invalid={Boolean(errors.orientacion)}
              aria-describedby={errors.orientacion ? 'terreno-orientacion-error' : undefined}
              onChange={(event) => {
                const value = event.currentTarget.value;
                const option = ORIENTACIONES.find((item) => item.value === value);
                updateField('orientacion', option ? option.value : '');
              }}
            >
              <option value="">Selecciona…</option>
              {ORIENTACIONES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
            {fieldError('orientacion')}
          </label>

          <label className="field" htmlFor="terreno-retiro">
            <span>Retiro perimetral (m)</span>
            <input {...fieldProps('retiro')} value={values.retiro} onChange={(event) => updateField('retiro', event.currentTarget.value)} />
            {fieldError('retiro') || <span className="field-hint">Distancia libre en cada lado del terreno.</span>}
          </label>

          <div className="metric-card" aria-live="polite">
            <span>Área construible por planta</span>
            <strong>{buildableArea === null ? '—' : `${formatMeasure(buildableArea)} m²`}</strong>
          </div>
        </div>
      </fieldset>

      {!readOnly && preview && isAreaInconsistent(preview, margen) && !outcome && (
        <p className="banner banner-warning">
          <TriangleAlert size={16} aria-hidden="true" />
          El área difiere más de {Math.round(margen * 100)}% de frente × fondo. Se guardará como terreno irregular.
        </p>
      )}
      {outcome && (
        <p className="banner banner-success" role="status">
          <CheckCircle2 size={16} aria-hidden="true" />
          Terreno guardado.
        </p>
      )}
      {outcome?.advertencia && (
        <p className="banner banner-warning" role="status">
          <TriangleAlert size={16} aria-hidden="true" />
          {outcome.advertencia}
        </p>
      )}
      {serverError && <p className="auth-error" role="alert">{serverError}</p>}

      {!readOnly && (
        <div className="form-actions">
          <button className="button button-primary" type="submit" disabled={isSaving}>
            <Save size={16} aria-hidden="true" />
            {isSaving ? 'Guardando…' : saved ? 'Actualizar terreno' : 'Guardar terreno'}
          </button>
        </div>
      )}
    </form>
  );
}
