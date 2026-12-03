import { useEffect, useState, type FormEvent } from 'react';
import { downloadArtemusExport, getFichaAuditoria, submitRevision } from '../api/artemusClient';
import type { ArtemusProject, FichaAuditoria, RevisionTecnica } from '../types/artemus';
import LayoutCanvas from './LayoutCanvas';
import { PropuestaBalance } from './PropuestaPanel';

export default function RevisionPanel({ project, isArchitect, onReviewed }: {
  project: ArtemusProject; isArchitect: boolean; onReviewed: (estado: string) => void;
}) {
  const [ficha, setFicha] = useState<FichaAuditoria | null>(null);
  const [error, setError] = useState('');
  const [decision, setDecision] = useState<RevisionTecnica['decision']>('APROBADO');
  const [comments, setComments] = useState('');
  const [busy, setBusy] = useState(false);
  const [inspect, setInspect] = useState(false);
  const [floor, setFloor] = useState(1);
  const [loadAttempt, setLoadAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    getFichaAuditoria(project.proyecto_id).then(f => { if (active) setFicha(f); })
      .catch((e: unknown) => { if (active) setError(e instanceof Error ? e.message : 'No se pudo cargar la ficha.'); });
    return () => { active = false; };
  }, [project.proyecto_id, project.estado, loadAttempt]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ficha?.version_aceptada || busy) return;
    if (decision === 'REQUIERE_AJUSTES' && comments.trim().length < 20) {
      setError('Ingrese al menos 20 caracteres en las observaciones técnicas.'); return;
    }
    setBusy(true); setError('');
    try {
      const revision = await submitRevision(project.proyecto_id, { decision, comentarios_tecnicos: comments, version_id: ficha.version_aceptada.version_id });
      setFicha(current => current && ({
        ...current,
        proyecto: { ...current.proyecto, estado: revision.decision },
        propuesta: current.propuesta && { ...current.propuesta, estado: revision.decision },
        revisiones: [revision, ...current.revisiones.filter(r => r.revision_id !== revision.revision_id)],
      }));
      setComments('');
      onReviewed(revision.decision);
      setLoadAttempt(attempt => attempt + 1);
    } catch (e) { setError(e instanceof Error ? e.message : 'No se pudo emitir el dictamen.'); }
    finally { setBusy(false); }
  }
  async function download(format: 'pdf' | 'dxf') {
    setBusy(true); setError('');
    try { await downloadArtemusExport(project.proyecto_id, format, ficha?.version_aceptada?.version_id); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo descargar.'); }
    finally { setBusy(false); }
  }
  return <section aria-label="Revisión técnica">
    <h2>Ficha de auditoría técnica</h2>
    {error && <p role="alert">{error}</p>}
    {!ficha ? (error ? <button type="button" className="button" onClick={() => setLoadAttempt(attempt => attempt + 1)}>Intentar de nuevo</button> : <p>Cargando ficha…</p>) : <>
      <p>{ficha.proyecto.nombre} · {ficha.proyecto.estado} — Propietario: {ficha.proyecto.propietario_nombre}</p>
      <p>{ficha.proyecto.descripcion}</p>
      <h3>Terreno</h3>
      {ficha.terreno ? <p>Frente: {ficha.terreno.frente} m · Fondo: {ficha.terreno.fondo} m · Área: {ficha.terreno.area_total} m² · Área construible: {ficha.terreno.area_construible} m² · Retiro: {ficha.terreno.retiro} m · Orientación: {ficha.terreno.orientacion}</p> : <p>Sin terreno registrado.</p>}
      <h3>Espacios requeridos</h3>
      <ul>{ficha.espacios.map(e => <li key={e.espacio_id}>{e.tipo}: {e.cantidad} · {e.area_deseada} m² · {e.zona} · Planta {e.planta_preferida}</li>)}</ul>
      <h3>Preferencias</h3>
      {ficha.preferencias ? <><p>{ficha.preferencias.estilo} · {ficha.preferencias.numero_plantas} plantas · {ficha.preferencias.estacionamientos} estacionamientos · Ampliación: {ficha.preferencias.ampliacion ? 'Sí' : 'No'}</p>
        <ul>{Object.entries(ficha.preferencias.distribucion_niveles).map(([id, nivel]) => <li key={id}>{ficha.espacios.find(e => e.espacio_id === id)?.tipo ?? id}: planta {nivel}</li>)}</ul></> : <p>Sin preferencias.</p>}
      <h3>Versión aceptada</h3>
      {ficha.version_aceptada ? <>
        <p>{ficha.version_aceptada.codigo_version} · {new Date(ficha.version_aceptada.fecha_generacion).toLocaleString('es')} · ACEPTADA</p>
        <button type="button" className="button" onClick={() => setInspect(!inspect)}>Inspeccionar plano en SpacePlanner 2D</button>
        {(['pdf', 'dxf'] as const).map(f => <button className="button" type="button" disabled={busy} key={f} onClick={() => void download(f)}>{f.toUpperCase()}</button>)}
        {inspect && <section aria-label="SpacePlanner 2D"><label>Planta <select value={floor} onChange={e => setFloor(Number(e.target.value))}>{Array.from({ length: ficha.version_aceptada.geometria.numero_plantas }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></label><LayoutCanvas geometria={ficha.version_aceptada.geometria} planta={floor} codigoVersion={ficha.version_aceptada.codigo_version} /></section>}
        <PropuestaBalance version={ficha.version_aceptada} />
        {isArchitect && <form onSubmit={e => void submit(e)}>
          <h3>Emitir dictamen técnico</h3>
          <label>Dictamen <select value={decision} disabled={busy} onChange={e => setDecision(e.target.value as RevisionTecnica['decision'])}><option value="APROBADO">Aprobado</option><option value="REQUIERE_AJUSTES">Requiere Ajustes</option></select></label>
          <label>Observaciones técnicas <textarea value={comments} disabled={busy} onChange={e => setComments(e.target.value)} aria-describedby="observaciones-ayuda" /></label>
          <p id="observaciones-ayuda">Para requerir ajustes, escriba al menos 20 caracteres sin contar espacios exteriores.</p>
          <button className="button" disabled={busy || (decision === 'REQUIERE_AJUSTES' && comments.trim().length < 20)}>Emitir dictamen</button>
        </form>}
      </> : <p>No hay una versión aceptada para dictaminar.</p>}
      <h3>Historial de dictámenes</h3>
      {ficha.revisiones.length === 0 && <p>Sin dictámenes registrados.</p>}
      {ficha.revisiones.map(r => <article key={r.revision_id}><h4>{r.decision}</h4><p>{r.arquitecto_nombre} · <time dateTime={r.fecha_revision}>{new Date(r.fecha_revision).toLocaleString('es')}</time></p><p style={{ whiteSpace: 'pre-wrap' }}>{r.comentarios_tecnicos || 'Sin observaciones.'}</p></article>)}
    </>}
  </section>;
}
