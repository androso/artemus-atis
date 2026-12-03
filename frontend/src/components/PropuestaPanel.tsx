import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, CircleAlert, Download, LayoutGrid, Lock, PencilRuler, TriangleAlert } from 'lucide-react';
import {
  acceptVersionLayout,
  ArtemusApiError,
  conflictosDe,
  downloadArtemusExport,
  editVersionLayout,
  generatePropuesta,
  getPropuesta,
  regeneratePropuesta,
  restoreVersionLayout,
} from '../api/artemusClient';
import { formatArea } from '../espacios/validation';
import { ajustarRecinto, cambiosDeEdicion, conflictosLocales, idsEnConflicto, origenVersion } from '../propuesta/edicion';
import { ETIQUETAS_ESTADO, formatDiferencia, formatFechaVersion, plantasDe } from '../propuesta/layout';
import type {
  ArtemusProject,
  ConflictoEspacial,
  GenerarPropuestaResult,
  GeometriaEspacio,
  GeometriaLayout,
  PropuestaResponse,
  VersionLayout,
  ZonaGeometria,
} from '../types/artemus';
import { artemusVersionToSpacePlan, floorLabel } from '../utils/artemusToPlan';
import LayoutCanvas from './LayoutCanvas';
import { BarraEdicion, ComparadorVersiones, HistorialVersiones } from './PropuestaVersiones';

interface PropuestaPanelProps {
  project: ArtemusProject;
  readOnly: boolean;
  canExport?: boolean;
  onAccepted?: (estado: string) => void;
}

type LoadState = 'loading' | 'ready' | 'failed';
type Accion = 'generar' | 'restaurar' | 'guardar' | 'aceptar';

/** A manual edit in progress (US-06): a working copy of the base version's spaces. */
interface EstadoEdicion {
  base: VersionLayout;
  espacios: GeometriaEspacio[];
  seleccionadoId: string | null;
  /** Conflicts the server reported on the last save; cleared by the next change. */
  conflictosServidor: ConflictoEspacial[];
}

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

export function BotonesExportacion({ project, version, canExport, ocupado, editando }: {
  project: ArtemusProject;
  version: VersionLayout;
  canExport: boolean;
  ocupado: boolean;
  editando: boolean;
}) {
  const [exportando, setExportando] = useState<'pdf' | 'dxf' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bloqueado = !canExport || version.estado !== 'ACEPTADA' || ocupado || exportando !== null;

  async function exportar(formato: 'pdf' | 'dxf') {
    if (bloqueado) return;
    setError(null);
    setExportando(formato);
    try {
      await downloadArtemusExport(project.proyecto_id, formato, version.version_id);
    } catch (error: unknown) {
      setError(error instanceof ArtemusApiError ? error.message : 'No se pudo descargar el archivo. Inténtalo de nuevo.');
    } finally {
      setExportando(null);
    }
  }

  return (
    <div role="group" aria-label="Exportar propuesta" aria-busy={exportando !== null}>
      <div className="propuesta-toolbar">
        <button
          className="button button-quiet"
          type="button"
          disabled={editando}
          onClick={() => descargarPlanSpacePlanner(project, version)}
          title="Convierte la versión al formato de plano de SpacePlanner 2D"
        >
          <Download size={14} aria-hidden="true" /> Exportar a SpacePlanner 2D
        </button>
        {(['pdf', 'dxf'] as const).map((formato) => (
          <button key={formato} className="button button-quiet" type="button" disabled={bloqueado}
            onClick={() => void exportar(formato)}>
            <Download size={14} aria-hidden="true" />
            {formato === 'pdf' ? 'Exportar PDF' : 'Exportar DXF (CAD 1:1)'}
          </button>
        ))}
      </div>
      {exportando && <p className="notice" role="status">Preparando {exportando.toUpperCase()}…</p>}
      {error && <p className="auth-error preferencias-server-error" role="alert">{error}</p>}
    </div>
  );
}

export default function PropuestaPanel({ project, readOnly, canExport = false, onAccepted }: PropuestaPanelProps) {
  const projectId = project.proyecto_id;
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [consulta, setConsulta] = useState<PropuestaResponse | null>(null);
  const [seleccionadaId, setSeleccionadaId] = useState<string | null>(null);
  const [planta, setPlanta] = useState(1);
  const [accion, setAccion] = useState<Accion | null>(null);
  const [edicion, setEdicion] = useState<EstadoEdicion | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [porAceptar, setPorAceptar] = useState<VersionLayout | null>(null);
  const dialogo = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (porAceptar) dialogo.current?.showModal();
  }, [porAceptar]);

  useEffect(() => {
    let isActive = true;
    setLoadState('loading');
    setServerError(null);
    setEdicion(null);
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

  const conflictos = useMemo(() => {
    if (!edicion) return [];
    return [...conflictosLocales(edicion.base.geometria, edicion.espacios), ...edicion.conflictosServidor];
  }, [edicion]);
  const enConflicto = useMemo(() => idsEnConflicto(conflictos), [conflictos]);

  /** Show the version a generate, regenerate, edit or restore just created. */
  function mostrarResultado(result: GenerarPropuestaResult, volverAPlanta1: boolean) {
    setConsulta({
      ok: true,
      propuesta: result.propuesta,
      versiones: result.versiones,
      version_activa: result.versiones.find((v) => v.es_activa) ?? result.version,
      pendientes: [],
    });
    setSeleccionadaId(result.version.version_id);
    if (volverAPlanta1) setPlanta(1);
    setSuccessMessage(result.mensaje);
  }

  async function handleGenerate() {
    if (!consulta) return;
    setAccion('generar');
    setServerError(null);
    setSuccessMessage(null);
    try {
      // The first proposal is generated; after that, each click is an alternative (US-06).
      const result = consulta.versiones.length > 0
        ? await regeneratePropuesta(projectId)
        : await generatePropuesta(projectId);
      mostrarResultado(result, true);
    } catch (error: unknown) {
      // The server re-checks the prerequisites: show what it reports as missing.
      const pendientes = pendientesDe(error);
      if (pendientes) setConsulta({ ...consulta, pendientes });
      setServerError(getErrorMessage(error));
    } finally {
      setAccion(null);
    }
  }

  async function handleRestaurar(origen: VersionLayout) {
    setAccion('restaurar');
    setServerError(null);
    setSuccessMessage(null);
    try {
      mostrarResultado(await restoreVersionLayout(projectId, origen.version_id), true);
    } catch (error: unknown) {
      setServerError(getErrorMessage(error));
    } finally {
      setAccion(null);
    }
  }

  async function confirmarAceptacion(version: VersionLayout) {
    dialogo.current?.close();
    setPorAceptar(null);
    setAccion('aceptar');
    setServerError(null);
    setSuccessMessage(null);
    try {
      const resultado = await acceptVersionLayout(projectId, version.version_id, true);
      mostrarResultado(resultado, true);
      onAccepted?.(resultado.estado_proyecto);
    } catch (error: unknown) {
      const conflictos = conflictosDe(error).map((conflicto) => conflicto.mensaje);
      setServerError([getErrorMessage(error), ...conflictos].join(' '));
    } finally {
      setAccion(null);
    }
  }

  function iniciarEdicion(base: VersionLayout) {
    setEdicion({ base, espacios: base.geometria.espacios.map((e) => ({ ...e })), seleccionadoId: null, conflictosServidor: [] });
    setServerError(null);
    setSuccessMessage(null);
  }

  function cambiarEspacio(espacio: GeometriaEspacio) {
    setEdicion((actual) => actual && {
      ...actual,
      espacios: actual.espacios.map((e) => (e.id === espacio.id ? espacio : e)),
      conflictosServidor: [],
    });
  }

  async function handleGuardarEdicion() {
    if (!edicion) return;
    setAccion('guardar');
    setServerError(null);
    try {
      const cambios = cambiosDeEdicion(edicion.base.geometria.espacios, edicion.espacios);
      mostrarResultado(await editVersionLayout(projectId, edicion.base.version_id, cambios), false);
      setEdicion(null);
    } catch (error: unknown) {
      const delServidor = conflictosDe(error);
      if (delServidor.length > 0) {
        // Collisions or rooms without access: mark them in red and keep editing.
        setEdicion((actual) => actual && { ...actual, conflictosServidor: delServidor });
      } else {
        setServerError(getErrorMessage(error));
      }
    } finally {
      setAccion(null);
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

  const ocupado = accion !== null || edicion !== null;
  const congelada = consulta.versiones.some(version => version.estado === 'ACEPTADA');
  const soloLectura = readOnly;
  const hayPendientes = consulta.pendientes.length > 0;
  const version = edicion?.base
    ?? consulta.versiones.find((v) => v.version_id === seleccionadaId)
    ?? consulta.version_activa;
  // While editing, the canvas shows the working copy. Its doors and windows are
  // recomputed by the server on save, so the stale ones are hidden meanwhile.
  const geometria: GeometriaLayout | undefined = edicion
    ? { ...edicion.base.geometria, espacios: edicion.espacios, puertas: [], ventanas: [], zona_ampliacion: null }
    : version?.geometria;
  const plantas = geometria ? plantasDe(geometria) : [];
  const seleccionado = edicion?.espacios.find((e) => e.id === edicion.seleccionadoId) ?? null;
  const editable = !soloLectura && version !== undefined && version !== null && version.estado !== 'ACEPTADA';
  const textoGenerar = accion === 'generar'
    ? 'Generando…'
    : consulta.versiones.length > 0 ? 'Regenerar alternativa' : 'Generar propuesta 2D';

  return (
    <div className="propuesta-panel">
      <header className="espacios-header">
        <div>
          <p className="eyebrow">Propuesta conceptual</p>
          <h2>Distribución 2D</h2>
          <p className="workspace-description">
            Se genera a partir del terreno, los espacios y las preferencias guardados. Regenerar crea otra alternativa;
            también puede editar la distribución a mano o restaurar una versión anterior. Cada cambio queda como una
            versión nueva en el historial.
          </p>
        </div>
        {!soloLectura && (
          <button
            className="button button-primary"
            type="button"
            disabled={ocupado || hayPendientes}
            onClick={() => void handleGenerate()}
          >
            <LayoutGrid size={15} aria-hidden="true" />
            {textoGenerar}
          </button>
        )}
      </header>

      {!soloLectura && <PropuestaPendientes pendientes={consulta.pendientes} />}
      {congelada && !readOnly && <p className="banner" role="status">La versión aceptada sigue activa después de la aceptación. Puede restaurarla como copia editable o generar alternativas sin modificarla.</p>}
      {porAceptar && (
        <dialog
          ref={dialogo}
          className="aceptacion-dialogo"
          aria-labelledby="aceptacion-titulo"
          aria-describedby="aceptacion-aviso"
          onClose={() => setPorAceptar(null)}
        >
          <h3 id="aceptacion-titulo">Aceptar propuesta {porAceptar.codigo_version}</h3>
          <p id="aceptacion-aviso">
            La distribución quedará congelada en modo de solo lectura y el proyecto pasará a revisión del arquitecto.
          </p>
          <form method="dialog" className="edicion-barra-acciones">
            <button className="button button-quiet" autoFocus>Cancelar</button>
            <button className="button button-primary" type="button" onClick={() => void confirmarAceptacion(porAceptar)}>
              Confirmar aceptación
            </button>
          </form>
        </dialog>
      )}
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
              disabled={ocupado}
              onChange={(versionId) => {
                setSeleccionadaId(versionId);
                setPlanta(1);
                setSuccessMessage(null);
              }}
            />
            <span className={`version-chip version-${version.estado.toLowerCase()}`} aria-live="polite">
              {version.estado === 'ACEPTADA' && <Lock size={13} aria-hidden="true" />}
              {version.codigo_version} · {ETIQUETAS_ESTADO[version.estado]}{version.es_activa ? ' · Activa' : ''}
              {' · '}{origenVersion(version)}
            </span>
            {version.estado === 'ACEPTADA' && <span className="version-chip">Solo lectura (congelada)</span>}
            {!soloLectura && !congelada && !edicion && version.estado === 'BORRADOR' && (
              <button className="button button-primary" type="button" disabled={ocupado} onClick={() => setPorAceptar(version)}>
                <Lock size={14} aria-hidden="true" /> Aceptar propuesta
              </button>
            )}
            {editable && !edicion && (
              <button
                className="button button-quiet"
                type="button"
                disabled={accion !== null}
                onClick={() => iniciarEdicion(version)}
                title="Mover y redimensionar recintos; se guarda como una versión nueva"
              >
                <PencilRuler size={14} aria-hidden="true" /> Editar distribución
              </button>
            )}
            <BotonesExportacion project={project} version={version} canExport={canExport}
              ocupado={ocupado} editando={edicion !== null} />
            {plantas.length > 1 && (
              <div className="planta-tabs" role="group" aria-label="Planta">
                {plantas.map((numero) => (
                  <button
                    key={numero}
                    type="button"
                    className={numero === planta ? 'stage-tab active' : 'stage-tab'}
                    aria-pressed={numero === planta}
                    onClick={() => {
                      setPlanta(numero);
                      setEdicion((actual) => actual && { ...actual, seleccionadoId: null });
                    }}
                  >
                    {floorLabel(numero)}
                  </button>
                ))}
              </div>
            )}
          </div>

          {edicion && (
            <BarraEdicion
              codigoBase={edicion.base.codigo_version}
              recintos={edicion.espacios.filter((e) => e.planta === planta && !e.es_circulacion)}
              seleccionado={seleccionado}
              conflictos={conflictos}
              cambios={cambiosDeEdicion(edicion.base.geometria.espacios, edicion.espacios).length}
              guardando={accion === 'guardar'}
              onSeleccionar={(id) => setEdicion((actual) => actual && { ...actual, seleccionadoId: id })}
              onMedida={(campo, valor) => {
                if (seleccionado) cambiarEspacio(ajustarRecinto(seleccionado, { [campo]: valor }));
              }}
              onGuardar={() => void handleGuardarEdicion()}
              onDescartar={() => setEdicion(null)}
            />
          )}

          {!edicion && geometria.advertencias.length > 0 && (
            <div className="banner banner-warning propuesta-advertencias" role="alert">
              <TriangleAlert size={16} aria-hidden="true" />
              <ul>
                {geometria.advertencias.map((advertencia) => <li key={advertencia}>{advertencia}</li>)}
              </ul>
            </div>
          )}

          {!edicion && (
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
          )}

          <figure className="layout-figure">
            <LayoutCanvas
              geometria={geometria}
              planta={planta}
              codigoVersion={version.codigo_version}
              edicion={edicion ? {
                seleccionadoId: edicion.seleccionadoId,
                enConflicto,
                onSeleccionar: (id) => setEdicion((actual) => actual && { ...actual, seleccionadoId: id }),
                onCambiar: cambiarEspacio,
              } : undefined}
            />
            <figcaption className="layout-legend">
              <span><i className="legend-swatch zone-social" aria-hidden="true" /> Social</span>
              <span><i className="legend-swatch zone-servicio" aria-hidden="true" /> Servicio</span>
              <span><i className="legend-swatch zone-privada" aria-hidden="true" /> Privada</span>
              <span><i className="legend-swatch legend-circulacion" aria-hidden="true" /> Circulación</span>
              {edicion ? (
                <span><i className="legend-swatch legend-conflicto" aria-hidden="true" /> Conflicto: no se puede guardar</span>
              ) : (
                <>
                  <span><i className="legend-swatch legend-puerta" aria-hidden="true" /> Puerta</span>
                  <span><i className="legend-swatch legend-ventana" aria-hidden="true" /> Ventana</span>
                </>
              )}
              {geometria.estacionamientos_geom.length > 0 && (
                <span><i className="legend-swatch legend-estacionamiento" aria-hidden="true" /> Estacionamiento</span>
              )}
              {geometria.zona_ampliacion && (
                <span><i className="legend-swatch legend-ampliacion" aria-hidden="true" /> Ampliación futura</span>
              )}
              <span><i className="legend-swatch legend-retiro" aria-hidden="true" /> Retiro de linderos</span>
            </figcaption>
          </figure>

          {!edicion && <PropuestaBalance version={version} />}

          <HistorialVersiones
            versiones={consulta.versiones}
            seleccionadaId={version.version_id}
            readOnly={soloLectura}
            ocupado={ocupado}
            onAbrir={(versionId) => {
              setSeleccionadaId(versionId);
              setPlanta(1);
              setSuccessMessage(null);
            }}
            onRestaurar={(origen) => void handleRestaurar(origen)}
            onAceptar={congelada ? undefined : setPorAceptar}
          />

          {consulta.versiones.length > 1 && (
            <ComparadorVersiones
              key={consulta.versiones.map((v) => v.version_id).join(',')}
              proyectoId={projectId}
              versiones={consulta.versiones}
            />
          )}
        </>
      )}
    </div>
  );
}
