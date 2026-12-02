import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Pencil, Plus, Save, Trash2, TriangleAlert, X } from 'lucide-react';
import {
  addEspacio,
  ArtemusApiError,
  deleteEspacio,
  listEspacios,
  updateEspacio,
} from '../api/artemusClient';
import type {
  EspacioCatalogoItem,
  EspacioRequerido,
  EspaciosResponse,
  EspacioZona,
} from '../types/artemus';
import {
  ESPACIO_ZONAS,
  formatArea,
  minimumCustomArea,
  validateEspacioForm,
  type EspacioField,
  type EspacioFieldErrors,
  type EspacioSeleccion,
} from '../espacios/validation';

interface EspaciosPanelProps {
  projectId: string;
  readOnly: boolean;
}

interface EditorDraft {
  selection: EspacioSeleccion;
  cantidad: string;
  areaDeseada: string;
}

type EditorState =
  | { kind: 'closed' }
  | ({ kind: 'create' } & EditorDraft)
  | ({ kind: 'edit'; espacioId: string; plantaPreferida: number } & EditorDraft);

type LoadState = 'loading' | 'ready' | 'failed';

const SPACE_FIELDS: readonly EspacioField[] = ['tipo', 'zona', 'cantidad', 'area_deseada'];

function getErrorMessage(error: unknown): string {
  if (error instanceof ArtemusApiError) {
    return error.message;
  }
  return 'No se pudo conectar con Artemus. Inténtalo de nuevo.';
}

function pickSpaceErrors(campos: Record<string, string>): EspacioFieldErrors {
  const errors: EspacioFieldErrors = {};
  for (const field of SPACE_FIELDS) {
    if (campos[field]) {
      errors[field] = campos[field];
    }
  }
  return errors;
}

function formatZone(zona: EspacioZona): string {
  return ESPACIO_ZONAS.find((item) => item.value === zona)?.label ?? zona;
}

function catalogSelection(item: EspacioCatalogoItem): EspacioSeleccion {
  return { kind: 'catalogo', item };
}

export function EspaciosSummary({ response }: { response: EspaciosResponse }) {
  return (
    <div className="espacios-status">
      <div className="espacios-summary" aria-live="polite">
        <div className="space-metric">
          <span>Solicitado (m²)</span>
          <strong>{formatArea(response.area_total_solicitada)}</strong>
        </div>
        <div className={response.sobreocupacion ? 'space-metric metric-over' : 'space-metric'}>
          <span>Construible (m²)</span>
          <strong>
            {response.area_maxima_construible === null
              ? 'Capacidad pendiente'
              : formatArea(response.area_maxima_construible)}
          </strong>
        </div>
      </div>
      {response.area_maxima_construible === null && (
        <p className="space-capacity-note">Registra el terreno para calcular el área máxima construible.</p>
      )}
      {response.sobreocupacion && (
        <p className="banner banner-warning space-overflow" role="alert">
          <TriangleAlert size={16} aria-hidden="true" />
          <span>
            {response.advertencia ?? 'El área solicitada supera la capacidad construible del proyecto.'}
            <strong> Exceso: {formatArea(response.exceso_m2)} m².</strong>
          </span>
        </p>
      )}
    </div>
  );
}

export default function EspaciosPanel({ projectId, readOnly }: EspaciosPanelProps) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [response, setResponse] = useState<EspaciosResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [editor, setEditor] = useState<EditorState>({ kind: 'closed' });
  const [fieldErrors, setFieldErrors] = useState<EspacioFieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    let isActive = true;
    setLoadState('loading');
    setLoadError(null);
    listEspacios(projectId)
      .then((result) => {
        if (!isActive) return;
        setResponse(result);
        setLoadState('ready');
      })
      .catch((error: unknown) => {
        if (!isActive) return;
        setLoadError(getErrorMessage(error));
        setLoadState('failed');
      });
    return () => {
      isActive = false;
    };
  }, [projectId, loadAttempt]);

  function clearFieldError(field: EspacioField) {
    setFieldErrors((previous) => {
      const next = { ...previous };
      delete next[field];
      return next;
    });
    setServerError(null);
    setSuccessMessage(null);
  }

  function beginCreate(item: EspacioCatalogoItem) {
    setEditor({
      kind: 'create',
      selection: catalogSelection(item),
      cantidad: '1',
      areaDeseada: String(item.area_sugerida),
    });
    setFieldErrors({});
    setServerError(null);
    setSuccessMessage(null);
  }

  function beginCustomCreate() {
    setEditor({
      kind: 'create',
      selection: { kind: 'personalizado', tipo: '', zona: 'social' },
      cantidad: '1',
      areaDeseada: '2',
    });
    setFieldErrors({});
    setServerError(null);
    setSuccessMessage(null);
  }

  function beginEdit(space: EspacioRequerido) {
    const catalogItem = space.es_personalizado
      ? undefined
      : response?.catalogo.find((item) => item.tipo === space.tipo);
    setEditor({
      kind: 'edit',
      espacioId: space.espacio_id,
      plantaPreferida: space.planta_preferida,
      selection: catalogItem
        ? catalogSelection(catalogItem)
        : { kind: 'personalizado', tipo: space.tipo, zona: space.zona },
      cantidad: String(space.cantidad),
      areaDeseada: String(space.area_deseada),
    });
    setFieldErrors({});
    setServerError(null);
    setSuccessMessage(null);
  }

  function closeEditor() {
    setEditor({ kind: 'closed' });
    setFieldErrors({});
    setServerError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editor.kind === 'closed') return;

    const result = validateEspacioForm({
      selection: editor.selection,
      cantidad: editor.cantidad,
      areaDeseada: editor.areaDeseada,
      plantaPreferida: editor.kind === 'edit' ? editor.plantaPreferida : 1,
    });
    setFieldErrors(result.errors);
    setServerError(null);
    setSuccessMessage(null);
    if (!result.input) return;

    setIsSaving(true);
    try {
      const next = editor.kind === 'edit'
        ? await updateEspacio(projectId, editor.espacioId, result.input)
        : await addEspacio(projectId, result.input);
      setResponse(next);
      setEditor({ kind: 'closed' });
      setFieldErrors({});
      setSuccessMessage(editor.kind === 'edit' ? 'Espacio actualizado.' : 'Espacio agregado.');
    } catch (error: unknown) {
      if (error instanceof ArtemusApiError) {
        setFieldErrors(pickSpaceErrors(error.campos));
      }
      setServerError(getErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  }

  async function handleDelete(space: EspacioRequerido) {
    if (!window.confirm(`¿Eliminar el espacio “${space.tipo}”? Esta acción no se puede deshacer.`)) {
      return;
    }
    setDeletingId(space.espacio_id);
    setServerError(null);
    setSuccessMessage(null);
    try {
      const next = await deleteEspacio(projectId, space.espacio_id);
      setResponse(next);
      if (editor.kind === 'edit' && editor.espacioId === space.espacio_id) {
        setEditor({ kind: 'closed' });
      }
      setSuccessMessage('Espacio eliminado.');
    } catch (error: unknown) {
      setServerError(getErrorMessage(error));
    } finally {
      setDeletingId(null);
    }
  }

  if (loadState === 'loading') {
    return <p className="loading-state">Cargando los espacios…</p>;
  }
  if (loadState === 'failed' || !response) {
    return (
      <div className="espacios-load-error">
        <p className="notice" role="alert">{loadError ?? 'No se pudieron cargar los espacios.'}</p>
        <button className="button button-quiet" type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
          Intentar de nuevo
        </button>
      </div>
    );
  }

  const isEditing = editor.kind === 'edit';
  const orderedZones = ESPACIO_ZONAS.map((zone) => ({
    ...zone,
    spaces: response.espacios.filter((space) => space.zona === zone.value),
  }));

  function fieldError(field: EspacioField) {
    const error = fieldErrors[field];
    return error ? <span className="field-error" id={`espacio-${field}-error`}>{error}</span> : null;
  }

  return (
    <section className="espacios-panel" aria-labelledby="espacios-heading">
      <header className="espacios-header">
        <div>
          <p className="eyebrow">Programa arquitectónico</p>
          <h2 id="espacios-heading">Espacios requeridos</h2>
          <p className="workspace-description">Define las habitaciones, cantidades y áreas que necesita tu vivienda.</p>
        </div>
        <EspaciosSummary response={response} />
      </header>
      {successMessage && (
        <p className="banner banner-success" role="status">
          <CheckCircle2 size={16} aria-hidden="true" /> {successMessage}
        </p>
      )}
      {serverError && <p className="auth-error espacios-server-error" role="alert">{serverError}</p>}

      {!readOnly && (
        <>
          <section className="catalog-section" aria-labelledby="catalog-heading">
            <div className="catalog-heading-row">
              <div>
                <h3 id="catalog-heading">Elige del catálogo</h3>
                <p>Selecciona una habitación para cargar el área sugerida.</p>
              </div>
              <button
                className="button button-outline"
                type="button"
                disabled={isSaving || isEditing}
                onClick={beginCustomCreate}
              >
                <Plus size={15} aria-hidden="true" /> Espacio personalizado
              </button>
            </div>
            <div className="catalog-zones">
              {ESPACIO_ZONAS.map((zone) => {
                const items = response.catalogo.filter((item) => item.zona === zone.value);
                return (
                  <section className={`catalog-zone zone-${zone.value}`} key={zone.value} aria-label={`Zona ${zone.label}`}>
                    <h4>{zone.label}</h4>
                    <div className="catalog-chips">
                      {items.map((item) => (
                        <button
                          className="catalog-chip"
                          key={item.tipo}
                          type="button"
                          disabled={isSaving || isEditing}
                          onClick={() => beginCreate(item)}
                          title={`Mínimo ${formatArea(item.area_minima)} m² · sugerida ${formatArea(item.area_sugerida)} m²`}
                        >
                          <span>{item.tipo}</span>
                          <small>{formatArea(item.area_sugerida)} m²</small>
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
            {isEditing && <p className="field-hint catalog-edit-hint">Termina o cancela la edición antes de elegir otro espacio.</p>}
          </section>

          {editor.kind !== 'closed' && (
            <form className="space-editor" onSubmit={(event) => void handleSubmit(event)} noValidate>
              <div className="space-editor-heading">
                <div>
                  <h3>{editor.kind === 'edit' ? 'Editar espacio' : 'Nuevo espacio'}</h3>
                  <p>El área mínima depende del tipo de habitación.</p>
                </div>
                <button className="button button-quiet" type="button" disabled={isSaving} onClick={closeEditor} aria-label="Cancelar edición">
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              <div className="space-form-grid">
                {editor.selection.kind === 'personalizado' ? (
                  <>
                    <label className="field" htmlFor="espacio-tipo">
                      <span>Nombre del espacio</span>
                      <input
                        id="espacio-tipo"
                        value={editor.selection.tipo}
                        maxLength={80}
                        aria-invalid={Boolean(fieldErrors.tipo)}
                        aria-describedby={fieldErrors.tipo ? 'espacio-tipo-error' : undefined}
                        onChange={(event) => {
                          const tipo = event.currentTarget.value;
                          setEditor((current) => current.kind === 'closed' || current.selection.kind !== 'personalizado'
                            ? current
                            : { ...current, selection: { ...current.selection, tipo } });
                          clearFieldError('tipo');
                        }}
                      />
                      {fieldError('tipo')}
                    </label>
                    <label className="field" htmlFor="espacio-zona">
                      <span>Zona</span>
                      <select
                        id="espacio-zona"
                        value={editor.selection.zona}
                        aria-invalid={Boolean(fieldErrors.zona)}
                        aria-describedby={fieldErrors.zona ? 'espacio-zona-error' : undefined}
                        onChange={(event) => {
                          const zona = ESPACIO_ZONAS.find((zone) => zone.value === event.currentTarget.value)?.value;
                          if (!zona) return;
                          setEditor((current) => current.kind === 'closed' || current.selection.kind !== 'personalizado'
                            ? current
                            : { ...current, selection: { ...current.selection, zona } });
                          clearFieldError('zona');
                        }}
                      >
                        {ESPACIO_ZONAS.map((zone) => <option key={zone.value} value={zone.value}>{zone.label}</option>)}
                      </select>
                      {fieldError('zona')}
                    </label>
                  </>
                ) : (
                  <div className="selected-catalog-space">
                    <span>Espacio del catálogo</span>
                    <strong>{editor.selection.item.tipo}</strong>
                    <small className={`zone-label zone-${editor.selection.item.zona}`}>
                      {formatZone(editor.selection.item.zona)} · mínimo {formatArea(editor.selection.item.area_minima)} m²
                    </small>
                  </div>
                )}

                <label className="field" htmlFor="espacio-cantidad">
                  <span>Cantidad</span>
                  <input
                    id="espacio-cantidad"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={10}
                    step={1}
                    value={editor.cantidad}
                    aria-invalid={Boolean(fieldErrors.cantidad)}
                    aria-describedby={fieldErrors.cantidad ? 'espacio-cantidad-error' : undefined}
                    onChange={(event) => {
                      const cantidad = event.currentTarget.value;
                      setEditor((current) => current.kind === 'closed' ? current : { ...current, cantidad });
                      clearFieldError('cantidad');
                    }}
                  />
                  {fieldError('cantidad')}
                </label>

                <label className="field" htmlFor="espacio-area">
                  <span>Área deseada por espacio (m²)</span>
                  <input
                    id="espacio-area"
                    type="text"
                    inputMode="decimal"
                    value={editor.areaDeseada}
                    aria-invalid={Boolean(fieldErrors.area_deseada)}
                    aria-describedby={fieldErrors.area_deseada ? 'espacio-area-error' : 'espacio-area-hint'}
                    onChange={(event) => {
                      const areaDeseada = event.currentTarget.value;
                      setEditor((current) => current.kind === 'closed' ? current : { ...current, areaDeseada });
                      clearFieldError('area_deseada');
                    }}
                  />
                  {fieldError('area_deseada') || (
                    <span className="field-hint" id="espacio-area-hint">
                      Mínimo {formatArea(editor.selection.kind === 'catalogo'
                        ? editor.selection.item.area_minima
                        : minimumCustomArea(editor.selection.tipo))} m².
                    </span>
                  )}
                </label>
              </div>

              <div className="space-editor-actions">
                <button className="button button-quiet" type="button" disabled={isSaving} onClick={closeEditor}>Cancelar</button>
                <button className="button button-primary" type="submit" disabled={isSaving}>
                  <Save size={15} aria-hidden="true" />
                  {isSaving ? 'Guardando…' : editor.kind === 'edit' ? 'Guardar cambios' : 'Agregar espacio'}
                </button>
              </div>
            </form>
          )}
        </>
      )}

      <section className="spaces-list-section" aria-labelledby="spaces-list-heading">
        <div className="spaces-list-heading">
          <div>
            <h3 id="spaces-list-heading">Programa de espacios</h3>
            <p>{response.espacios.length === 1 ? '1 espacio registrado' : `${response.espacios.length} espacios registrados`}</p>
          </div>
        </div>
        {response.espacios.length === 0 ? (
          <p className="empty-state">Todavía no se han agregado espacios a este proyecto.</p>
        ) : (
          <div className="spaces-table-wrap">
            <table className="spaces-table">
              <thead>
                <tr>
                  <th scope="col">Espacio</th>
                  <th scope="col">Zona</th>
                  <th scope="col">Cantidad</th>
                  <th scope="col">Área c/u</th>
                  <th scope="col">Subtotal</th>
                  {!readOnly && <th scope="col"><span className="sr-only">Acciones</span></th>}
                </tr>
              </thead>
              {orderedZones.map((zone) => zone.spaces.length > 0 && (
                <tbody key={zone.value}>
                  <tr className={`spaces-zone-divider zone-${zone.value}`}>
                    <th colSpan={readOnly ? 5 : 6} scope="rowgroup">Zona {zone.label}</th>
                  </tr>
                  {zone.spaces.map((space) => (
                    <tr key={space.espacio_id}>
                      <th className="space-name-cell" scope="row">
                        {space.tipo}
                        {space.es_personalizado && <small>Personalizado</small>}
                      </th>
                      <td><span className={`zone-badge zone-${space.zona}`}>{formatZone(space.zona)}</span></td>
                      <td>{space.cantidad}</td>
                      <td>{formatArea(space.area_deseada)} m²</td>
                      <td className="space-subtotal">{formatArea(space.cantidad * space.area_deseada)} m²</td>
                      {!readOnly && (
                        <td className="space-row-actions">
                          <button
                            className="button button-quiet"
                            type="button"
                            aria-label={`Editar ${space.tipo}`}
                            disabled={isSaving || deletingId !== null}
                            onClick={() => beginEdit(space)}
                          >
                            <Pencil size={15} aria-hidden="true" />
                          </button>
                          <button
                            className="button button-quiet button-danger"
                            type="button"
                            aria-label={`Eliminar ${space.tipo}`}
                            disabled={deletingId !== null || isSaving}
                            onClick={() => void handleDelete(space)}
                          >
                            <Trash2 size={15} aria-hidden="true" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              ))}
              <tfoot>
                <tr>
                  <th colSpan={readOnly ? 4 : 4} scope="row">Total solicitado</th>
                  <td className="space-subtotal">{formatArea(response.area_total_solicitada)} m²</td>
                  {!readOnly && <td />}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </section>
  );
}
