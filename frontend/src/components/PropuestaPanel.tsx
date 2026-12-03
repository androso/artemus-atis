import { useEffect, useState } from 'react';
import { CheckCircle2, CircleAlert, Download, LayoutGrid, TriangleAlert } from 'lucide-react';
import { ArtemusApiError, generatePropuesta, getPropuesta } from '../api/artemusClient';
import { formatArea } from '../espacios/validation';
import { ETIQUETAS_ESTADO, formatDiferencia, formatFechaVersion, plantasDe } from '../propuesta/layout';
import type { ArtemusProject, PropuestaResponse, VersionLayout, ZonaGeometria } from '../types/artemus';
import { artemusVersionToSpacePlan, floorLabel } from '../utils/artemusToPlan';
import LayoutCanvas from './LayoutCanvas';

interface PropuestaPanelProps {
  project: ArtemusProject;
  readOnly: boolean;
}

type LoadState = 'loading' | 'ready' | 'failed';

const ZONA_LABELS: Record<ZonaGeometria, string> = {
  social: 'Social',
  privada: 'Privada',
  servicio: 'Servicio',
  circulacion: 'Circulación',
};

function getErrorMessage(error: unknown): string {
  if (error instanceof ArtemusApiError) return error.message;
  return 'No se pudo cargar o generar la propuesta. Inténtalo de nuevo.';
}

function pendientesDe(error: unknown): string[] | null {
  if (!(error instanceof ArtemusApiError)) return null;
  const { pendientes } = error.detalles;
  return Array.isArray(pendientes) && pendientes.every((p) => typeof p === 'string') ? pendientes : null;
}

/** Checklist of what is still missing before a proposal can be generated. */
export function PropuestaPendientes({ pendientes }: { pendientes: string[] }) {
  if (pendientes.length === 0) return null;
  return (
    <section className="propuesta-pendientes" aria-labelledby="propuesta-pendientes-heading" role="alert">
      <h3 id="propuesta-pendientes-heading">
        <CircleAlert size={15} aria-hidden="true" /> Antes de generar la propuesta
      </h3>
      <ul>
        {pendientes.map((mensaje) => <li key={mensaje}>{mensaje}</li>)}
      </ul>
    </section>
  );
}

/** Requested vs obtained area for every room, the circulation and the totals. */
export function PropuestaBalance({ version }: { version: VersionLayout }) {
  const { balance_areas: balance, numero_plantas: numeroPlantas } = version.geometria;
  return (
    <section className="spaces-list-section propuesta-balance" aria-labelledby="propuesta-balance-heading">
      <div className="spaces-list-heading">
        <div>
          <h3 id="propuesta-balance-heading">Balance dimensional (Solicitado vs. Obtenido)</h3>
          <p>Área pedida en Espacios frente al área que obtuvo cada recinto en esta versión.</p>
        </div>
      </div>
      <div className="spaces-table-wrap">
        <table className="spaces-table">
          <thead>
            <tr>
              <th scope="col">Recinto</th>
              <th scope="col">Zona</th>
              {numeroPlantas > 1 && <th scope="col">Planta</th>}
              <th scope="col">Solicitada (m²)</th>
              <th scope="col">Obtenida (m²)</th>
              <th scope="col">Diferencia (m²)</th>
            </tr>
          </thead>
          <tbody>
            {balance.detalle.map((fila) => (
              <tr key={fila.id}>
                <th scope="row" className="space-name-cell">{fila.nombre}</th>
                <td><span className={`zone-badge zone-${fila.zona}`}>{ZONA_LABELS[fila.zona]}</span></td>
                {numeroPlantas > 1 && <td>{floorLabel(fila.planta)}</td>}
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
              <th scope="row" colSpan={numeroPlantas > 1 ? 3 : 2}>Total de recintos</th>
              <td className="space-subtotal">{formatArea(balance.total_solicitada)}</td>
              <td className="space-subtotal">{formatArea(balance.total_obtenida)}</td>
              <td className={balance.diferencia_total < -0.005 ? 'space-subtotal balance-negative' : 'space-subtotal'}>
                {formatDiferencia(balance.diferencia_total)}
              </td>
            </tr>
            <tr>
              <th scope="row" colSpan={numeroPlantas > 1 ? 4 : 3}>Circulaciones (pasillos, vestíbulos y escalera)</th>
              <td>{formatArea(balance.total_circulacion)}</td>
              <td />
            </tr>
            <tr>
              <th scope="row" colSpan={numeroPlantas > 1 ? 4 : 3}>Área construida total</th>
              <td className="space-subtotal">{formatArea(balance.total_construida)}</td>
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
  versiones: VersionLayout[];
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
        {versiones.map((version) => (
          <option key={version.version_id} value={version.version_id}>
            {`${version.codigo_version} · ${ETIQUETAS_ESTADO[version.estado]}${version.es_activa ? ' (activa)' : ''}`
              + ` · ${formatFechaVersion(version.fecha_generacion)}`}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Download the version as a SpacePlanner 2D plan (JSON), ready for the editor. */
function descargarPlanSpacePlanner(project: ArtemusProject, version: VersionLayout) {
  const plan = artemusVersionToSpacePlan(project, version);
  const blob = new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = `${project.nombre.replace(/[^\p{L}\p{N}]+/gu, '-')}-${version.codigo_version}.spaceplanner.json`;
  enlace.click();
  URL.revokeObjectURL(url);
}

export default function PropuestaPanel({ project, readOnly }: PropuestaPanelProps) {
  const projectId = project.proyecto_id;
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [consulta, setConsulta] = useState<PropuestaResponse | null>(null);
  const [seleccionadaId, setSeleccionadaId] = useState<string | null>(null);
  const [planta, setPlanta] = useState(1);
  const [isGenerating, setIsGenerating] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let isActive = true;
    setLoadState('loading');
    setServerError(null);
    getPropuesta(projectId)
      .then((result) => {
        if (!isActive) return;
        setConsulta(result);
        setSeleccionadaId(result.version_activa?.version_id ?? null);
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
      const result = await generatePropuesta(projectId);
      setConsulta({
        ok: true,
        propuesta: result.propuesta,
        versiones: result.versiones,
        version_activa: result.versiones.find((version) => version.es_activa) ?? result.version,
        pendientes: [],
      });
      setSeleccionadaId(result.version.version_id);
      setPlanta(1);
      setSuccessMessage(result.mensaje);
    } catch (error: unknown) {
      // The server re-checks the prerequisites: show what it reports as missing.
      const pendientes = pendientesDe(error);
      if (pendientes) setConsulta({ ...consulta, pendientes });
      setServerError(getErrorMessage(error));
    } finally {
      setIsGenerating(false);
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

  const hayPendientes = consulta.pendientes.length > 0;
  const version = consulta.versiones.find((v) => v.version_id === seleccionadaId) ?? consulta.version_activa;
  const geometria = version?.geometria;
  const plantas = geometria ? plantasDe(geometria) : [];

  return (
    <div className="propuesta-panel">
      <header className="espacios-header">
        <div>
          <p className="eyebrow">Propuesta conceptual</p>
          <h2>Distribución 2D</h2>
          <p className="workspace-description">
            Se genera a partir del terreno, los espacios y las preferencias guardados. Cada generación crea una versión
            nueva con otra distribución y deja las anteriores como historial.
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
            {isGenerating ? 'Generando…' : consulta.versiones.length > 0 ? 'Generar nueva versión' : 'Generar propuesta 2D'}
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

      {!version || !geometria ? (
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
              seleccionada={version.version_id}
              disabled={isGenerating}
              onChange={(versionId) => {
                setSeleccionadaId(versionId);
                setPlanta(1);
                setSuccessMessage(null);
              }}
            />
            <span className={`version-chip version-${version.estado.toLowerCase()}`} aria-live="polite">
              {version.codigo_version} · {ETIQUETAS_ESTADO[version.estado]}{version.es_activa ? ' · Activa' : ''}
            </span>
            <button
              className="button button-quiet"
              type="button"
              onClick={() => descargarPlanSpacePlanner(project, version)}
              title="Convierte la versión al formato de plano de SpacePlanner 2D"
            >
              <Download size={14} aria-hidden="true" /> Exportar a SpacePlanner 2D
            </button>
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
                    {floorLabel(numero)}
                  </button>
                ))}
              </div>
            )}
          </div>

          {geometria.advertencias.length > 0 && (
            <div className="banner banner-warning propuesta-advertencias" role="alert">
              <TriangleAlert size={16} aria-hidden="true" />
              <ul>
                {geometria.advertencias.map((advertencia) => <li key={advertencia}>{advertencia}</li>)}
              </ul>
            </div>
          )}

          <div className="espacios-summary propuesta-metrics" aria-live="polite">
            <div className="space-metric">
              <span>Solicitado (m²)</span>
              <strong>{formatArea(version.area_solicitada)}</strong>
            </div>
            <div className={geometria.factor_escala < 1 ? 'space-metric metric-over' : 'space-metric'}>
              <span>Obtenido (m²)</span>
              <strong>{formatArea(version.area_obtenida)}</strong>
            </div>
            <div className="space-metric">
              <span>Construible total (m²)</span>
              <strong>{formatArea(geometria.terreno.area_construible_total)}</strong>
            </div>
            <div className="space-metric">
              <span>Estacionamientos</span>
              <strong>{geometria.estacionamientos_geom.length}</strong>
            </div>
          </div>

          <figure className="layout-figure">
            <LayoutCanvas geometria={geometria} planta={planta} codigoVersion={version.codigo_version} />
            <figcaption className="layout-legend">
              <span><i className="legend-swatch zone-social" aria-hidden="true" /> Social</span>
              <span><i className="legend-swatch zone-servicio" aria-hidden="true" /> Servicio</span>
              <span><i className="legend-swatch zone-privada" aria-hidden="true" /> Privada</span>
              <span><i className="legend-swatch legend-circulacion" aria-hidden="true" /> Circulación</span>
              <span><i className="legend-swatch legend-puerta" aria-hidden="true" /> Puerta</span>
              <span><i className="legend-swatch legend-ventana" aria-hidden="true" /> Ventana</span>
              {geometria.estacionamientos_geom.length > 0 && (
                <span><i className="legend-swatch legend-estacionamiento" aria-hidden="true" /> Estacionamiento</span>
              )}
              {geometria.zona_ampliacion && (
                <span><i className="legend-swatch legend-ampliacion" aria-hidden="true" /> Ampliación futura</span>
              )}
              <span><i className="legend-swatch legend-retiro" aria-hidden="true" /> Retiro de linderos</span>
            </figcaption>
          </figure>

          <PropuestaBalance version={version} />
        </>
      )}
    </div>
  );
}
