import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, CircleAlert, Pencil, TriangleAlert } from 'lucide-react';
import { ArtemusApiError, getResumen } from '../api/artemusClient';
import type { ResumenProyecto, ResumenSeccion } from '../types/artemus';
import { ESPACIO_ZONAS, formatArea as formatEspacioArea } from '../espacios/validation';
import { formatMeasure } from '../terreno/validation';

export type ResumenStage = 'terreno' | 'espacios' | 'preferencias' | 'propuesta';

interface ResumenPanelProps {
  projectId: string;
  canEdit: boolean;
  onNavigate: (stage: ResumenStage) => void;
}

type LoadState = 'loading' | 'ready' | 'failed';

const SECTION_LABELS: Record<ResumenSeccion, string> = {
  terreno: 'Terreno',
  espacios: 'Programa de espacios',
  preferencias: 'Preferencias',
};

function getErrorMessage(error: unknown): string {
  if (error instanceof ArtemusApiError) {
    return error.message;
  }
  return 'No se pudo cargar el resumen del proyecto. Inténtalo de nuevo.';
}

function formatArea(value: number | null): string {
  return value === null ? 'Pendiente' : `${formatMeasure(value)} m²`;
}

function zoneLabel(zone: string): string {
  return ESPACIO_ZONAS.find((item) => item.value === zone)?.label ?? zone;
}

function EditButton({ canEdit, onClick }: { canEdit: boolean; onClick: () => void }) {
  return (
    <button className="button button-quiet resumen-action" type="button" onClick={onClick}>
      <Pencil size={14} aria-hidden="true" /> {canEdit ? 'Editar' : 'Consultar'}
    </button>
  );
}

export function ResumenFicha({
  resumen,
  canEdit,
  onNavigate,
}: {
  resumen: ResumenProyecto;
  canEdit: boolean;
  onNavigate: (stage: ResumenStage) => void;
}) {
  const espaciosPorZona = resumen.espacios.map((espacio) => ({
    ...espacio,
    labelZona: zoneLabel(espacio.zona),
  }));

  return (
    <div className="resumen-panel">
      <header className="resumen-header">
        <div>
          <p className="eyebrow">Ficha técnica</p>
          <h2>Resumen de requisitos</h2>
          <p className="workspace-description">Terreno, programa y preferencias de {resumen.proyecto.nombre}.</p>
        </div>
        <span className={resumen.listo_para_generar ? 'resumen-status status-ready' : 'resumen-status status-pending'} role="status">
          {resumen.listo_para_generar
            ? <><CheckCircle2 size={16} aria-hidden="true" /> Listo para generar 2D</>
            : <><TriangleAlert size={16} aria-hidden="true" /> Faltan requisitos</>}
        </span>
      </header>

      {resumen.alertas.length > 0 && (
        <section className="resumen-alertas" aria-labelledby="resumen-alertas-heading">
          <h3 id="resumen-alertas-heading">Pendientes y alertas</h3>
          <ul>
            {resumen.alertas.map((alerta, index) => (
              <li className={`resumen-alerta alerta-${alerta.nivel}`} key={`${alerta.seccion}-${index}`}>
                <CircleAlert size={16} aria-hidden="true" />
                <span>{alerta.mensaje}</span>
                <small>{SECTION_LABELS[alerta.seccion]}</small>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="resumen-cards">
        <section className="resumen-card" aria-labelledby="resumen-terreno-heading">
          <header>
            <div>
              <p className="eyebrow">1</p>
              <h3 id="resumen-terreno-heading">Terreno</h3>
            </div>
            <EditButton canEdit={canEdit} onClick={() => onNavigate(resumen.enlaces_edicion.terreno)} />
          </header>
          {resumen.terreno ? (
            <dl className="resumen-fields">
              <div><dt>Frente</dt><dd>{formatMeasure(resumen.terreno.frente)} m</dd></div>
              <div><dt>Fondo</dt><dd>{formatMeasure(resumen.terreno.fondo)} m</dd></div>
              <div><dt>Área total</dt><dd>{formatMeasure(resumen.terreno.area_total)} m²</dd></div>
              <div><dt>Orientación</dt><dd>{resumen.terreno.orientacion}</dd></div>
              <div><dt>Retiro</dt><dd>{formatMeasure(resumen.terreno.retiro)} m</dd></div>
              <div><dt>Construible por planta</dt><dd>{formatArea(resumen.totales.area_construible_planta)}</dd></div>
            </dl>
          ) : (
            <p className="resumen-empty">Todavía no hay un terreno registrado.</p>
          )}
        </section>

        <section className="resumen-card" aria-labelledby="resumen-preferencias-heading">
          <header>
            <div>
              <p className="eyebrow">2</p>
              <h3 id="resumen-preferencias-heading">Preferencias</h3>
            </div>
            <EditButton canEdit={canEdit} onClick={() => onNavigate(resumen.enlaces_edicion.preferencias)} />
          </header>
          {resumen.preferencias ? (
            <>
              <dl className="resumen-fields">
                <div><dt>Estilo</dt><dd>{resumen.preferencias.estilo}</dd></div>
                <div><dt>Plantas</dt><dd>{resumen.preferencias.numero_plantas}</dd></div>
                <div><dt>Estacionamientos</dt><dd>{resumen.preferencias.estacionamientos}</dd></div>
                <div><dt>Ampliación futura</dt><dd>{resumen.preferencias.ampliacion ? 'Sí' : 'No'}</dd></div>
              </dl>
              <div className="resumen-distribucion">
                <h4>Distribución por planta</h4>
                {resumen.espacios.length > 0 ? (
                  <ul>
                    {resumen.espacios.map((espacio) => (
                      <li key={espacio.espacio_id}>
                        <span>{espacio.tipo} × {espacio.cantidad}</span>
                        <strong>Planta {resumen.preferencias?.distribucion_niveles[espacio.espacio_id] ?? espacio.planta_preferida}</strong>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="resumen-empty">No hay espacios asignados a plantas.</p>
                )}
              </div>
            </>
          ) : (
            <p className="resumen-empty">Todavía no hay preferencias registradas.</p>
          )}
        </section>

        <section className="resumen-card resumen-programa" aria-labelledby="resumen-espacios-heading">
          <header>
            <div>
              <p className="eyebrow">3</p>
              <h3 id="resumen-espacios-heading">Programa de espacios</h3>
            </div>
            <EditButton canEdit={canEdit} onClick={() => onNavigate(resumen.enlaces_edicion.espacios)} />
          </header>
          <div className="resumen-metrics" aria-label="Totales del programa de espacios">
            <div><span>Recintos</span><strong>{resumen.totales.total_espacios}</strong></div>
            <div><span>Área solicitada</span><strong>{formatArea(resumen.totales.area_solicitada)}</strong></div>
            <div><span>Construible total</span><strong>{formatArea(resumen.totales.area_construible_total)}</strong></div>
            <div><span>Ocupación</span><strong>{resumen.totales.porcentaje_ocupacion === null
              ? 'Pendiente'
              : `${formatMeasure(resumen.totales.porcentaje_ocupacion)}%`}</strong></div>
          </div>
          {espaciosPorZona.length > 0 ? (
            <div className="resumen-table-wrap">
              <table className="resumen-table">
                <thead>
                  <tr>
                    <th scope="col">Espacio</th>
                    <th scope="col">Zona</th>
                    <th scope="col">Cantidad</th>
                    <th scope="col">Área c/u</th>
                    <th scope="col">Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {espaciosPorZona.map((espacio) => (
                    <tr key={espacio.espacio_id}>
                      <th scope="row">{espacio.tipo}</th>
                      <td><span className={`zone-badge zone-${espacio.zona}`}>{espacio.labelZona}</span></td>
                      <td>{espacio.cantidad}</td>
                      <td>{formatEspacioArea(espacio.area_deseada)} m²</td>
                      <td>{formatEspacioArea(espacio.cantidad * espacio.area_deseada)} m²</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th colSpan={2} scope="row">Total</th>
                    <td>{resumen.totales.total_espacios}</td>
                    <td>—</td>
                    <td>{formatEspacioArea(resumen.totales.area_solicitada)} m²</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <p className="resumen-empty">Todavía no se han agregado espacios.</p>
          )}
        </section>
      </div>

      <footer className="resumen-footer">
        <p>{resumen.listo_para_generar
          ? 'Los datos principales están completos. Puedes revisar la distribución conceptual.'
          : 'Completa los datos pendientes antes de generar una distribución.'}</p>
        <button className="button button-primary" type="button" onClick={() => onNavigate('propuesta')}>
          Ir a Generación 2D <ArrowRight size={15} aria-hidden="true" />
        </button>
      </footer>
    </div>
  );
}

export default function ResumenPanel({ projectId, canEdit, onNavigate }: ResumenPanelProps) {
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [resumen, setResumen] = useState<ResumenProyecto | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    let isActive = true;
    setLoadState('loading');
    setServerError(null);
    getResumen(projectId)
      .then((result) => {
        if (!isActive) return;
        setResumen(result);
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

  if (loadState === 'loading') {
    return <p className="loading-state">Cargando el resumen…</p>;
  }
  if (loadState === 'failed' || !resumen) {
    return (
      <div className="resumen-load-error">
        <p className="notice" role="alert">{serverError ?? 'No se pudo cargar el resumen del proyecto.'}</p>
        <button className="button button-quiet" type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
          Intentar de nuevo
        </button>
      </div>
    );
  }

  return <ResumenFicha resumen={resumen} canEdit={canEdit} onNavigate={onNavigate} />;
}
