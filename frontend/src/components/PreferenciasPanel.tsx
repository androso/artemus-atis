import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Save } from 'lucide-react';
import { ArtemusApiError, getPreferenciasVivienda, savePreferenciasVivienda } from '../api/artemusClient';
import type { PreferenciasViviendaResponse } from '../types/artemus';
import {
  validatePreferenciasForm,
  type PreferenciasDraft,
  type PreferenciasErrors,
  type PreferenciasField,
} from '../preferencias/validation';

interface PreferenciasPanelProps {
  projectId: string;
  readOnly: boolean;
}

type LoadState = 'loading' | 'ready' | 'failed';

const PREFERENCE_FIELDS: readonly PreferenciasField[] = [
  'estilo', 'numero_plantas', 'estacionamientos', 'distribucion_niveles',
];

function getErrorMessage(error: unknown): string {
  if (error instanceof ArtemusApiError) {
    return error.message;
  }
  return 'No se pudieron cargar o guardar las preferencias. Inténtalo de nuevo.';
}

function initialDraft(response: PreferenciasViviendaResponse): PreferenciasDraft {
  const preferencias = response.preferencias;
  const distribucionNiveles: Record<string, string> = {};
  for (const espacio of response.espacios) {
    const planta = preferencias?.distribucion_niveles[espacio.espacio_id] ?? espacio.planta_preferida;
    distribucionNiveles[espacio.espacio_id] = String(planta);
  }
  return {
    estilo: preferencias?.estilo ?? '',
    numeroPlantas: String(preferencias?.numero_plantas ?? 1),
    estacionamientos: String(preferencias?.estacionamientos ?? 0),
    ampliacion: preferencias?.ampliacion ?? false,
    distribucionNiveles,
  };
}

function pickPreferenceErrors(campos: Record<string, string>): PreferenciasErrors {
  const errors: PreferenciasErrors = {};
  for (const field of PREFERENCE_FIELDS) {
    if (campos[field]) {
      errors[field] = campos[field];
    }
  }
  return errors;
}

export default function PreferenciasPanel({ projectId, readOnly }: PreferenciasPanelProps) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [response, setResponse] = useState<PreferenciasViviendaResponse | null>(null);
  const [draft, setDraft] = useState<PreferenciasDraft>({
    estilo: '', numeroPlantas: '1', estacionamientos: '0', ampliacion: false, distribucionNiveles: {},
  });
  const [errors, setErrors] = useState<PreferenciasErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let isActive = true;
    setLoadState('loading');
    setServerError(null);
    getPreferenciasVivienda(projectId)
      .then((result) => {
        if (!isActive) return;
        setResponse(result);
        setDraft(initialDraft(result));
        setErrors({});
        setSuccessMessage(null);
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
  }, [projectId, loadAttempt]);

  function clearError(field: PreferenciasField) {
    setErrors((previous) => {
      const next = { ...previous };
      delete next[field];
      if (field === 'numero_plantas') {
        for (const key of Object.keys(next)) {
          if (key.startsWith('distribucion_niveles.')) delete next[key];
        }
      }
      return next;
    });
    setServerError(null);
    setSuccessMessage(null);
  }

  function clearSpaceError(spaceId: string) {
    setErrors((previous) => {
      const next = { ...previous };
      delete next[`distribucion_niveles.${spaceId}`];
      delete next.distribucion_niveles;
      return next;
    });
    setServerError(null);
    setSuccessMessage(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!response) return;

    const result = validatePreferenciasForm({ draft, estilos: response.estilos, espacios: response.espacios });
    setErrors(result.errors);
    setServerError(null);
    setSuccessMessage(null);
    if (!result.input) return;

    setIsSaving(true);
    try {
      const next = await savePreferenciasVivienda(projectId, result.input);
      setResponse(next);
      setDraft(initialDraft(next));
      setErrors({});
      setSuccessMessage('Preferencias guardadas.');
    } catch (error: unknown) {
      if (error instanceof ArtemusApiError) {
        setErrors(pickPreferenceErrors(error.campos));
      }
      setServerError(getErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  }

  if (loadState === 'loading') {
    return <p className="loading-state">Cargando las preferencias…</p>;
  }
  if (loadState === 'failed' || !response) {
    return (
      <div className="preferencias-load-error">
        <p className="notice" role="alert">{serverError ?? 'No se pudieron cargar las preferencias.'}</p>
        <button className="button button-quiet" type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
          Intentar de nuevo
        </button>
      </div>
    );
  }

  const floorCount = Number(draft.numeroPlantas);

  function fieldError(field: PreferenciasField) {
    const error = errors[field];
    return error ? <span className="field-error" id={`preferencias-${field}-error`}>{error}</span> : null;
  }

  return (
    <form className="preferencias-panel" onSubmit={(event) => void handleSubmit(event)} noValidate>
      <header className="preferencias-header">
        <div>
          <p className="eyebrow">Configuración de vivienda</p>
          <h2 id="preferencias-heading">Preferencias de la vivienda</h2>
          <p className="workspace-description">Elige el estilo y organiza los espacios en las plantas de la casa.</p>
        </div>
      </header>
      {successMessage && (
        <p className="banner banner-success" role="status">
          <CheckCircle2 size={16} aria-hidden="true" /> {successMessage}
        </p>
      )}
      {serverError && <p className="auth-error preferencias-server-error" role="alert">{serverError}</p>}

      <fieldset className="preferencias-fields" disabled={readOnly || isSaving}>
        <legend className="sr-only">Preferencias de la vivienda</legend>
        <div className="form-grid">
          <label className="field" htmlFor="preferencias-estilo">
            <span>Estilo de vivienda</span>
            <select
              id="preferencias-estilo"
              value={draft.estilo}
              aria-invalid={Boolean(errors.estilo)}
              aria-describedby={errors.estilo ? 'preferencias-estilo-error' : undefined}
              onChange={(event) => {
                const estilo = event.currentTarget.value;
                setDraft((current) => ({ ...current, estilo }));
                clearError('estilo');
              }}
            >
              <option value="">Selecciona un estilo…</option>
              {response.estilos.map((estilo) => <option key={estilo} value={estilo}>{estilo}</option>)}
            </select>
            {fieldError('estilo')}
          </label>

          <label className="field" htmlFor="preferencias-plantas">
            <span>Número de plantas</span>
            <select
              id="preferencias-plantas"
              value={draft.numeroPlantas}
              aria-invalid={Boolean(errors.numero_plantas)}
              aria-describedby={errors.numero_plantas ? 'preferencias-numero_plantas-error' : 'preferencias-plantas-hint'}
              onChange={(event) => {
                const numeroPlantas = event.currentTarget.value;
                setDraft((current) => ({ ...current, numeroPlantas }));
                clearError('numero_plantas');
              }}
            >
              {[1, 2, 3].map((count) => <option key={count} value={count}>{count} {count === 1 ? 'planta' : 'plantas'}</option>)}
            </select>
            {fieldError('numero_plantas') || <span className="field-hint" id="preferencias-plantas-hint">Puedes elegir de 1 a 3 plantas.</span>}
          </label>

          <label className="field" htmlFor="preferencias-estacionamientos">
            <span>Estacionamientos</span>
            <input
              id="preferencias-estacionamientos"
              type="number"
              inputMode="numeric"
              min={0}
              max={10}
              step={1}
              value={draft.estacionamientos}
              aria-invalid={Boolean(errors.estacionamientos)}
              aria-describedby={errors.estacionamientos ? 'preferencias-estacionamientos-error' : undefined}
              onChange={(event) => {
                const estacionamientos = event.currentTarget.value;
                setDraft((current) => ({ ...current, estacionamientos }));
                clearError('estacionamientos');
              }}
            />
            {fieldError('estacionamientos') || <span className="field-hint">De 0 a 10 espacios.</span>}
          </label>

          <label className="field preferencias-checkbox" htmlFor="preferencias-ampliacion">
            <span>¿Deseas dejar espacio para una ampliación futura?</span>
            <input
              id="preferencias-ampliacion"
              type="checkbox"
              checked={draft.ampliacion}
              onChange={(event) => {
                const ampliacion = event.currentTarget.checked;
                setDraft((current) => ({ ...current, ampliacion }));
                setSuccessMessage(null);
              }}
            />
          </label>
        </div>

        <section className="distribution-section" aria-labelledby="distribucion-heading">
          <div className="spaces-list-heading">
            <div>
              <h3 id="distribucion-heading">Distribución por planta</h3>
              <p>Asigna cada espacio a una planta disponible.</p>
            </div>
          </div>
          {errors.distribucion_niveles && <p className="field-error" role="alert">{errors.distribucion_niveles}</p>}
          {response.espacios.length === 0 ? (
            <p className="empty-state distribution-empty">Aún no hay espacios para distribuir. Puedes guardar las preferencias ahora y asignar las plantas cuando agregues espacios.</p>
          ) : (
            <div className="distribution-list">
              {response.espacios.map((espacio) => {
                const assignedFloor = draft.distribucionNiveles[espacio.espacio_id] ?? String(espacio.planta_preferida);
                const numericFloor = Number(assignedFloor);
                const displayedFloor = Number.isInteger(floorCount) && numericFloor <= floorCount ? assignedFloor : '';
                const spaceError = errors[`distribucion_niveles.${espacio.espacio_id}`];
                const errorId = `distribucion-${espacio.espacio_id}-error`;
                return (
                  <label className="distribution-row" htmlFor={`distribucion-${espacio.espacio_id}`} key={espacio.espacio_id}>
                    <span className="distribution-space-name">{espacio.tipo}</span>
                    <select
                      id={`distribucion-${espacio.espacio_id}`}
                      value={displayedFloor}
                      aria-invalid={Boolean(spaceError)}
                      aria-describedby={spaceError ? errorId : undefined}
                      onChange={(event) => {
                        const value = event.currentTarget.value;
                        setDraft((current) => ({
                          ...current,
                          distribucionNiveles: { ...current.distribucionNiveles, [espacio.espacio_id]: value },
                        }));
                        clearSpaceError(espacio.espacio_id);
                      }}
                    >
                      <option value="">Selecciona planta…</option>
                      {Array.from({ length: Number.isInteger(floorCount) ? floorCount : 0 }, (_, index) => index + 1)
                        .map((floor) => <option key={floor} value={floor}>Planta {floor}</option>)}
                    </select>
                    {spaceError && <span className="field-error" id={errorId}>{spaceError}</span>}
                  </label>
                );
              })}
            </div>
          )}
        </section>
      </fieldset>

      {!readOnly && (
        <div className="form-actions">
          <button className="button button-primary" type="submit" disabled={isSaving || response.estilos.length === 0}>
            <Save size={15} aria-hidden="true" /> {isSaving ? 'Guardando…' : 'Guardar preferencias'}
          </button>
        </div>
      )}
    </form>
  );
}
