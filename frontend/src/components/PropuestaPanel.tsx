import { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, LayoutGrid, TriangleAlert } from 'lucide-react';
import { ArtemusApiError, generarPropuesta, getPropuestas, getPropuestaVersion } from '../api/artemusClient';
import { formatArea } from '../espacios/validation';
import {
  ETIQUETAS_ESTADO,
  formatDiferencia,
  formatFechaVersion,
  plantasDe,
} from '../propuesta/layout';
import type { PropuestaLayout, PropuestasResponse, PropuestaVersionResumen } from '../types/artemus';
import LayoutCanvas from './LayoutCanvas';

interface PropuestaPanelProps {
  projectId: string;
  readOnly: boolean;
}

type LoadState = 'loading' | 'ready' | 'failed';

const ZONA_LABELS = { social: 'Social', privada: 'Privada', servicio: 'Servicio' } as const;

function getErrorMessage(error: unknown): string {
  if (error instanceof ArtemusApiError) return error.message;
  return 'No se pudo cargar o generar la propuesta. Inténtalo de nuevo.';
}

/** Checklist of what is still missing before a proposal can be generated. */
export function PropuestaPendientes({ pendientes }: { pendientes: Record<string, string> }) {
  const mensajes = Object.values(pendientes);
  if (mensajes.length === 0) return null;
  return (
    <section className="propuesta-pendientes" aria-labelledby="propuesta-pendientes-heading" role="alert">
      <h3 id="propuesta-pendientes-heading">
        <CircleAlert size={15} aria-hidden="true" /> Antes de generar la propuesta
      </h3>
      <ul>
        {mensajes.map((mensaje) => <li key={mensaje}>{mensaje}</li>)}
      </ul>
    </section>
  );
}

/** Requested vs obtained area, per space and in total. */
export function PropuestaBalance({ propuesta }: { propuesta: PropuestaLayout }) {
  const diferenciaTotal = propuesta.area_obtenida - propuesta.area_solicitada;
  return (
    <section className="spaces-list-section propuesta-balance" aria-labelledby="propuesta-balance-heading">
      <div className="spaces-list-heading">
        <div>
          <h3 id="propuesta-balance-heading">Balance de áreas</h3>
          <p>Área solicitada en Espacios frente al área obtenida en esta versión.</p>
        </div>
      </div>
      <div className="spaces-table-wrap">
        <table className="spaces-table">
          <thead>
            <tr>
              <th scope="col">Espacio</th>
              <th scope="col">Zona</th>
              <th scope="col">Cant.</th>
              <th scope="col">Solicitada (m²)</th>
              <th scope="col">Obtenida (m²)</th>
              <th scope="col">Diferencia (m²)</th>
            </tr>
          </thead>
          <tbody>
            {propuesta.balance.map((fila) => (
              <tr key={`${fila.espacio_id ?? 'sin-id'}-${fila.tipo}`}>
                <th scope="row" className="space-name-cell">{fila.tipo}</th>
                <td>
                  {fila.zona && <span className={`zone-badge zone-${fila.zona}`}>{ZONA_LABELS[fila.zona]}</span>}
                </td>
                <td>{fila.cantidad}</td>
                <td>{formatArea(fila.area_solicitada)}</td>
                <td>{formatArea(fila.area_obtenida)}</td>
                <td className={fila.diferencia < -0.005 ? 'balance-negative' : undefined}>
                  {formatDiferencia(fila.diferencia)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={3}>Total de recintos</th>
              <td className="space-subtotal">{formatArea(propuesta.area_solicitada)}</td>
              <td className="space-subtotal">{formatArea(propuesta.area_obtenida)}</td>
              <td className={diferenciaTotal < -0.005 ? 'space-subtotal balance-negative' : 'space-subtotal'}>
                {formatDiferencia(diferenciaTotal)}
              </td>
            </tr>
            <tr>
              <th scope="row" colSpan={4}>Circulaciones (pasillos, vestíbulo y escalera)</th>
              <td>{formatArea(propuesta.area_circulacion)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function VersionSelector({
  versiones,
  seleccionada,
  disabled,
  onChange,
}: {
  versiones: PropuestaVersionResumen[];
  seleccionada: string;
  disabled: boolean;
  onChange: (versionId: string) => void;
}) {
  return (
    <label className="field propuesta-version-select" htmlFor="propuesta-version">
      <span>Versión</span>
      <select
        id="propuesta-version"
        value={seleccionada}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        {[...versiones].reverse().map((version) => (
          <option key={version.version_id} value={version.version_id}>
            {`Layout ${version.etiqueta} · ${formatFechaVersion(version.fecha_generacion)}`}
          </option>
        ))}
      </select>
    </label>
  );
}

export default function PropuestaPanel({ projectId, readOnly }: PropuestaPanelProps) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [consulta, setConsulta] = useState<PropuestasResponse | null>(null);
  const [propuesta, setPropuesta] = useState<PropuestaLayout | null>(null);
  const [planta, setPlanta] = useState(1);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isLoadingVersion, setIsLoadingVersion] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let isActive = true;
    setLoadState('loading');
    setServerError(null);
    getPropuestas(projectId)
      .then((result) => {
        if (!isActive) return;
        setConsulta(result);
        setPropuesta(result.propuesta);
        setPlanta(1);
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

  async function handleGenerate() {
    if (!consulta) return;
    setIsGenerating(true);
    setServerError(null);
    setSuccessMessage(null);
    try {
      const result = await generarPropuesta(projectId);
      setConsulta({ pendientes: {}, versiones: result.versiones, propuesta: result.propuesta });
      setPropuesta(result.propuesta);
      setPlanta(1);
      setSuccessMessage(`Se generó la propuesta Layout ${result.propuesta.etiqueta}.`);
    } catch (error: unknown) {
      // The server re-checks the prerequisites: show what it reports as missing.
      if (error instanceof ArtemusApiError && Object.keys(error.campos).length > 0) {
        setConsulta({ ...consulta, pendientes: error.campos });
      }
      setServerError(getErrorMessage(error));
    } finally {
      setIsGenerating(false);
    }
  }

  async function handleSelectVersion(versionId: string) {
    if (versionId === propuesta?.version_id) return;
    setIsLoadingVersion(true);
    setServerError(null);
    setSuccessMessage(null);
    try {
      setPropuesta(await getPropuestaVersion(projectId, versionId));
      setPlanta(1);
    } catch (error: unknown) {
      setServerError(getErrorMessage(error));
    } finally {
      setIsLoadingVersion(false);
    }
  }

  if (loadState === 'loading') {
    return <p className="loading-state">Cargando la propuesta…</p>;
  }
  if (loadState === 'failed' || !consulta) {
    return (
      <div className="preferencias-load-error">
        <p className="notice" role="alert">{serverError ?? 'No se pudo cargar la propuesta.'}</p>
        <button className="button button-quiet" type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
          Intentar de nuevo
        </button>
      </div>
    );
  }

  const hayPendientes = Object.keys(consulta.pendientes).length > 0;
  const plantas = propuesta ? plantasDe(propuesta) : [];

  return (
    <div className="propuesta-panel">
      <header className="espacios-header">
        <div>
          <p className="eyebrow">Propuesta conceptual</p>
          <h2>Distribución 2D</h2>
          <p className="workspace-description">
            Se genera a partir del terreno, los espacios y las preferencias guardados. Cada generación crea una versión nueva sin borrar las anteriores.
          </p>
        </div>
        {!readOnly && (
          <button
            className="button button-primary"
            type="button"
            disabled={isGenerating || hayPendientes}
            onClick={() => void handleGenerate()}
          >
            <LayoutGrid size={15} aria-hidden="true" />
            {isGenerating ? 'Generando…' : consulta.versiones.length > 0 ? 'Generar nueva versión' : 'Generar propuesta'}
          </button>
        )}
      </header>

      {!readOnly && <PropuestaPendientes pendientes={consulta.pendientes} />}
      {successMessage && (
        <p className="banner banner-success" role="status">
          <CheckCircle2 size={16} aria-hidden="true" /> {successMessage}
        </p>
      )}
      {serverError && <p className="auth-error preferencias-server-error" role="alert">{serverError}</p>}

      {!propuesta ? (
        <p className="empty-state">
          {readOnly
            ? 'El propietario aún no ha generado una propuesta para este proyecto.'
            : 'Aún no hay propuestas. Completa los datos pendientes y genera la primera versión.'}
        </p>
      ) : (
        <>
          <div className="propuesta-toolbar">
            <VersionSelector
              versiones={consulta.versiones}
              seleccionada={propuesta.version_id}
              disabled={isLoadingVersion || isGenerating}
              onChange={(versionId) => void handleSelectVersion(versionId)}
            />
            <span className="version-chip" aria-live="polite">
              Layout {propuesta.etiqueta} · {ETIQUETAS_ESTADO[propuesta.estado]}
            </span>
            {plantas.length > 1 && (
              <div className="planta-tabs" role="group" aria-label="Planta">
                {plantas.map((numero) => (
                  <button
                    key={numero}
                    type="button"
                    className={numero === planta ? 'stage-tab active' : 'stage-tab'}
                    aria-pressed={numero === planta}
                    onClick={() => setPlanta(numero)}
                  >
                    Planta {numero}
                  </button>
                ))}
              </div>
            )}
          </div>

          {propuesta.advertencia && (
            <p className="banner banner-warning" role="alert">
              <TriangleAlert size={16} aria-hidden="true" /> <span>{propuesta.advertencia}</span>
            </p>
          )}

          <div className="espacios-summary propuesta-metrics" aria-live="polite">
            <div className="space-metric">
              <span>Solicitado (m²)</span>
              <strong>{formatArea(propuesta.area_solicitada)}</strong>
            </div>
            <div className={propuesta.factor_escala < 1 ? 'space-metric metric-over' : 'space-metric'}>
              <span>Obtenido (m²)</span>
              <strong>{formatArea(propuesta.area_obtenida)}</strong>
            </div>
          </div>

          <figure className="layout-figure">
            <LayoutCanvas propuesta={propuesta} planta={planta} />
            <figcaption className="layout-legend">
              <span><i className="legend-swatch zone-social" aria-hidden="true" /> Social</span>
              <span><i className="legend-swatch zone-servicio" aria-hidden="true" /> Servicio</span>
              <span><i className="legend-swatch zone-privada" aria-hidden="true" /> Privada</span>
              <span><i className="legend-swatch legend-circulacion" aria-hidden="true" /> Circulación</span>
              <span><i className="legend-swatch legend-retiro" aria-hidden="true" /> Retiro de linderos</span>
            </figcaption>
          </figure>

          <PropuestaBalance propuesta={propuesta} />
        </>
      )}
    </div>
  );
}
