import { useState } from 'react';
import { CircleAlert, FolderOpen, GitCompareArrows, History, Lock, RotateCcw, Save, X } from 'lucide-react';
import { ArtemusApiError, compareVersions } from '../api/artemusClient';
import { formatArea } from '../espacios/validation';
import { formatMetros, origenVersion } from '../propuesta/edicion';
import { ETIQUETAS_ESTADO, formatDiferencia, formatFechaVersion } from '../propuesta/layout';
import type { ComparacionVersiones, ConflictoEspacial, GeometriaEspacio, VersionLayout } from '../types/artemus';
import { floorLabel } from '../utils/artemusToPlan';

/** US-06: editing bar, version history and version comparator of the Propuesta 2D tab. */

interface BarraEdicionProps {
  codigoBase: string;
  /** Rooms of the floor on screen, for the room selector. */
  recintos: GeometriaEspacio[];
  seleccionado: GeometriaEspacio | null;
  conflictos: ConflictoEspacial[];
  cambios: number;
  guardando: boolean;
  onSeleccionar: (id: string | null) => void;
  onMedida: (campo: 'x' | 'y' | 'ancho' | 'alto', valor: number) => void;
  onGuardar: () => void;
  onDescartar: () => void;
}

const CAMPOS_MEDIDA = [
  { campo: 'x', etiqueta: 'X (m)' },
  { campo: 'y', etiqueta: 'Y (m)' },
  { campo: 'ancho', etiqueta: 'Ancho (m)' },
  { campo: 'alto', etiqueta: 'Fondo (m)' },
] as const;

/**
 * The bar over the canvas while editing. It turns red and lists every conflict
 * while any room collides, leaves the plot or has no access, and saving stays
 * blocked until they are fixed.
 */
export function BarraEdicion({
  codigoBase,
  recintos,
  seleccionado,
  conflictos,
  cambios,
  guardando,
  onSeleccionar,
  onMedida,
  onGuardar,
  onDescartar,
}: BarraEdicionProps) {
  const bloqueado = conflictos.length > 0;
  return (
    <section
      className={bloqueado ? 'edicion-barra edicion-barra-error' : 'edicion-barra'}
      aria-labelledby="edicion-barra-heading"
    >
      <div className="edicion-barra-cabecera">
        <div>
          <h3 id="edicion-barra-heading">Editando a partir de {codigoBase}</h3>
          <p>
            Arrastre un recinto para moverlo o su esquina superior derecha para cambiar su tamaño. La circulación queda
            fija. Las puertas y ventanas se recalculan al guardar, y se crea una versión nueva sin tocar {codigoBase}.
          </p>
        </div>
        <div className="edicion-barra-acciones">
          <button className="button button-quiet" type="button" disabled={guardando} onClick={onDescartar}>
            <X size={14} aria-hidden="true" /> Descartar cambios
          </button>
          <button
            className="button button-primary"
            type="button"
            disabled={guardando || bloqueado || cambios === 0}
            onClick={onGuardar}
          >
            <Save size={14} aria-hidden="true" />
            {guardando ? 'Guardando…' : 'Guardar como nueva versión'}
          </button>
        </div>
      </div>

      <div className="edicion-medidas">
        <label className="field" htmlFor="edicion-recinto">
          <span>Recinto</span>
          <select
            id="edicion-recinto"
            value={seleccionado?.id ?? ''}
            onChange={(event) => onSeleccionar(event.currentTarget.value || null)}
          >
            <option value="">Seleccione un recinto…</option>
            {recintos.map((recinto) => (
              <option key={recinto.id} value={recinto.id}>{recinto.nombre}</option>
            ))}
          </select>
        </label>
        {seleccionado && CAMPOS_MEDIDA.map(({ campo, etiqueta }) => (
          <label key={campo} className="field edicion-medida" htmlFor={`edicion-${campo}`}>
            <span>{etiqueta}</span>
            <input
              id={`edicion-${campo}`}
              type="number"
              step="0.05"
              min={campo === 'ancho' || campo === 'alto' ? 0.3 : 0}
              value={seleccionado[campo]}
              onChange={(event) => {
                const valor = event.currentTarget.valueAsNumber;
                if (Number.isFinite(valor)) onMedida(campo, valor);
              }}
            />
          </label>
        ))}
        {seleccionado && (
          <p className="edicion-area" aria-live="polite">
            {formatMetros(seleccionado.ancho)} × {formatMetros(seleccionado.alto)} m ·{' '}
            <strong>{formatArea(seleccionado.area_obtenida)} m²</strong>
          </p>
        )}
      </div>

      {bloqueado ? (
        <div className="edicion-conflictos" role="alert">
          <p>
            <CircleAlert size={15} aria-hidden="true" />{' '}
            No se puede guardar: corrija los recintos marcados en rojo.
          </p>
          <ul>
            {conflictos.map((conflicto, indice) => <li key={`${conflicto.tipo}-${indice}`}>{conflicto.mensaje}</li>)}
          </ul>
        </div>
      ) : (
        <p className="edicion-estado" role="status">
          {cambios === 0
            ? 'Sin cambios todavía.'
            : `${cambios} ${cambios === 1 ? 'recinto modificado' : 'recintos modificados'}, sin conflictos visibles.`}
        </p>
      )}
    </section>
  );
}

interface HistorialVersionesProps {
  versiones: VersionLayout[];
  seleccionadaId: string | null;
  readOnly: boolean;
  ocupado: boolean;
  onAbrir: (versionId: string) => void;
  onRestaurar: (version: VersionLayout) => void;
  onAceptar?: (version: VersionLayout) => void;
}

/** Every version, newest first. Nothing here is ever rewritten or deleted. */
export function HistorialVersiones({
  versiones,
  seleccionadaId,
  readOnly,
  ocupado,
  onAbrir,
  onRestaurar,
  onAceptar,
}: HistorialVersionesProps) {
  return (
    <section className="spaces-list-section propuesta-historial" aria-labelledby="propuesta-historial-heading">
      <div className="spaces-list-heading">
        <div>
          <h3 id="propuesta-historial-heading">
            <History size={15} aria-hidden="true" /> Historial inmutable de versiones
          </h3>
          <p>
            Cada generación crea una versión mayor (v2.0) y cada edición o restauración una menor (v1.1). Ninguna se
            sobrescribe ni se borra.
          </p>
        </div>
      </div>
      <div className="spaces-table-wrap">
        <table className="spaces-table">
          <thead>
            <tr>
              <th scope="col">Versión</th>
              <th scope="col">Estado</th>
              <th scope="col">Origen</th>
              <th scope="col">Recintos</th>
              <th scope="col">Obtenido (m²)</th>
              <th scope="col">Fecha</th>
              <th scope="col"><span className="sr-only">Acciones</span></th>
            </tr>
          </thead>
          <tbody>
            {versiones.map((version) => {
              const recintos = version.geometria.espacios.filter((e) => !e.es_circulacion).length;
              const abierta = version.version_id === seleccionadaId;
              return (
                <tr key={version.version_id} className={abierta ? 'historial-abierta' : undefined}>
                  <th scope="row" className="space-name-cell">
                    {version.codigo_version}{version.es_activa ? ' · activa' : ''}
                  </th>
                  <td>
                    <span className={`version-chip version-${version.estado.toLowerCase()}`}>
                      {version.estado === 'ACEPTADA' && <Lock size={13} aria-hidden="true" />}
                      {ETIQUETAS_ESTADO[version.estado]}
                    </span>
                  </td>
                  <td>{origenVersion(version)}</td>
                  <td>{recintos}</td>
                  <td>{formatArea(version.area_obtenida)}</td>
                  <td>{formatFechaVersion(version.fecha_generacion)}</td>
                  <td className="historial-acciones">
                    <button
                      className="button button-quiet"
                      type="button"
                      disabled={ocupado || abierta}
                      aria-label={`Abrir ${version.codigo_version} en el plano 2D`}
                      onClick={() => onAbrir(version.version_id)}
                    >
                      <FolderOpen size={13} aria-hidden="true" /> Abrir 2D
                    </button>
                    {!readOnly && onAceptar && !versiones.some((v) => v.estado === 'ACEPTADA') && version.estado === 'BORRADOR' && (
                      <button
                        className="button button-quiet"
                        type="button"
                        disabled={ocupado}
                        aria-label={`Aceptar propuesta ${version.codigo_version}`}
                        onClick={() => onAceptar(version)}
                      >
                        <Lock size={13} aria-hidden="true" /> Aceptar propuesta
                      </button>
                    )}
                    {!readOnly && version.estado !== 'BORRADOR' && (
                      <button
                        className="button button-quiet"
                        type="button"
                        disabled={ocupado}
                        aria-label={`Restaurar ${version.codigo_version} como versión de trabajo`}
                        onClick={() => onRestaurar(version)}
                      >
                        <RotateCcw size={13} aria-hidden="true" /> Restaurar
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function formatAreaONula(valor: number | null): string {
  return valor === null ? '—' : formatArea(valor);
}

/** The room-by-room differences between two versions. */
export function TablaComparacion({ comparacion }: { comparacion: ComparacionVersiones }) {
  const { version_1: v1, version_2: v2 } = comparacion;
  const modificado = (cambio: ComparacionVersiones['cambios'][number]) =>
    cambio.area_v1 === null || cambio.area_v2 === null || Math.abs(cambio.delta_area) > 0.005
    || (cambio.desplazamiento_m ?? 0) > 0.005;
  return (
    <div className="comparador-resultado">
      <p className="comparador-resumen" role="status">{comparacion.resumen}</p>
      <div className="spaces-table-wrap">
        <table className="spaces-table">
          <thead>
            <tr>
              <th scope="col">Recinto</th>
              <th scope="col">Planta</th>
              <th scope="col">{v1.codigo_version} (m²)</th>
              <th scope="col">{v2.codigo_version} (m²)</th>
              <th scope="col">Diferencia (m²)</th>
              <th scope="col">Desplazamiento (m)</th>
            </tr>
          </thead>
          <tbody>
            {comparacion.cambios.map((cambio) => (
              <tr key={cambio.id} className={modificado(cambio) ? 'comparador-modificado' : undefined}>
                <th scope="row" className="space-name-cell">{cambio.nombre}</th>
                <td>{floorLabel(cambio.planta)}</td>
                <td>{formatAreaONula(cambio.area_v1)}</td>
                <td>{formatAreaONula(cambio.area_v2)}</td>
                <td className={cambio.delta_area < -0.005 ? 'balance-negative' : undefined}>
                  {formatDiferencia(cambio.delta_area)}
                </td>
                <td>{cambio.desplazamiento_m === null ? '—' : formatMetros(cambio.desplazamiento_m)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={2}>Total de recintos</th>
              <td className="space-subtotal">{formatArea(v1.area_obtenida)}</td>
              <td className="space-subtotal">{formatArea(v2.area_obtenida)}</td>
              <td className={comparacion.diferencia_area_total < -0.005 ? 'space-subtotal balance-negative' : 'space-subtotal'}>
                {formatDiferencia(comparacion.diferencia_area_total)}
              </td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

interface ComparadorVersionesProps {
  proyectoId: string;
  versiones: VersionLayout[];
}

/** Pick two versions (V1 and V2) and see what changed from one to the other. */
export function ComparadorVersiones({ proyectoId, versiones }: ComparadorVersionesProps) {
  const [v1, setV1] = useState(versiones.at(1)?.version_id ?? versiones[0]?.version_id ?? '');
  const [v2, setV2] = useState(versiones[0]?.version_id ?? '');
  const [comparacion, setComparacion] = useState<ComparacionVersiones | null>(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const existe = (id: string) => versiones.some((v) => v.version_id === id);

  async function handleComparar() {
    setCargando(true);
    setError(null);
    try {
      setComparacion(await compareVersions(proyectoId, v1, v2));
    } catch (caught: unknown) {
      setComparacion(null);
      setError(caught instanceof ArtemusApiError ? caught.message : 'No se pudieron comparar las versiones.');
    } finally {
      setCargando(false);
    }
  }

  const selector = (id: string, etiqueta: string, valor: string, onChange: (valor: string) => void) => (
    <label className="field" htmlFor={id}>
      <span>{etiqueta}</span>
      <select
        id={id}
        value={valor}
        onChange={(event) => {
          onChange(event.currentTarget.value);
          setComparacion(null);
        }}
      >
        {versiones.map((version) => (
          <option key={version.version_id} value={version.version_id}>
            {`${version.codigo_version} · ${ETIQUETAS_ESTADO[version.estado]}`}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <section className="spaces-list-section propuesta-comparador" aria-labelledby="propuesta-comparador-heading">
      <div className="spaces-list-heading">
        <div>
          <h3 id="propuesta-comparador-heading">
            <GitCompareArrows size={15} aria-hidden="true" /> Comparador de versiones
          </h3>
          <p>Área de cada recinto en las dos versiones y cuánto se movió de una a otra.</p>
        </div>
      </div>
      <div className="comparador-controles">
        {selector('comparador-v1', 'V1', v1, setV1)}
        {selector('comparador-v2', 'V2', v2, setV2)}
        <button
          className="button button-quiet"
          type="button"
          disabled={cargando || !existe(v1) || !existe(v2)}
          onClick={() => void handleComparar()}
        >
          {cargando ? 'Comparando…' : 'Comparar'}
        </button>
      </div>
      {error && <p className="auth-error" role="alert">{error}</p>}
      {comparacion && <TablaComparacion comparacion={comparacion} />}
    </section>
  );
}
