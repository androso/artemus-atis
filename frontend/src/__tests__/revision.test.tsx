import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { getFichaAuditoria, submitRevision, listNotificaciones, markNotificationRead } from '../api/artemusClient';
import ArtemusProjectPanel from '../components/ArtemusProjectPanel';
import { proyecto, version, propuestaRegistro } from './propuestaFixture';

// Isolate the stage's read-only contract from the terreno component's async fetch.
vi.mock('../components/TerrenoForm', () => ({
  default: ({ readOnly }: { readOnly: boolean }) => <div data-read-only={String(readOnly)} />,
}));

const revision = { revision_id: 'r1', version_id: version.version_id, arquitecto_id: 'a1', arquitecto_nombre: 'Arquitecta Ana', decision: 'APROBADO', comentarios_tecnicos: '', fecha_revision: '2026-12-03T12:00:00Z' };
const notification = { notificacion_id: 'n1', usuario_id: 'u1', proyecto_id: proyecto.proyecto_id, mensaje: 'Revisión aprobada', fecha_creacion: revision.fecha_revision, leida: false };
function respond(body: unknown, status = 200) {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}
afterEach(() => vi.unstubAllGlobals());

describe('US-09 API', () => {
  it('consulta y valida la ficha consolidada', async () => {
    const fetcher = respond({ ok: true, proyecto, terreno: null, espacios: [], preferencias: null, propuesta: propuestaRegistro, version_aceptada: { ...version, estado: 'ACEPTADA' }, revisiones: [revision] });
    const ficha = await getFichaAuditoria(proyecto.proyecto_id);
    expect(ficha.revisiones[0].arquitecto_nombre).toBe('Arquitecta Ana');
    expect(fetcher).toHaveBeenCalledWith(`/api/proyectos/${proyecto.proyecto_id}/auditoria`, { method: 'GET', credentials: 'include' });
  });
  it('envía el dictamen con cookies y la versión auditada', async () => {
    const fetcher = respond({ ok: true, revision });
    const input = { decision: 'APROBADO' as const, comentarios_tecnicos: '', version_id: version.version_id };
    expect((await submitRevision(proyecto.proyecto_id, input)).revision_id).toBe('r1');
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: 'POST', credentials: 'include', body: JSON.stringify(input) });
  });
  it('conserva errores de observaciones del servidor', async () => {
    respond({ ok: false, error: 'Observaciones insuficientes', campos: { comentarios_tecnicos: 'Mínimo 20 caracteres' } }, 400);
    await expect(submitRevision('p1', { decision: 'REQUIERE_AJUSTES', comentarios_tecnicos: 'corto', version_id: 'v1' })).rejects.toMatchObject({ status: 400, campos: { comentarios_tecnicos: 'Mínimo 20 caracteres' } });
  });
  it('lista notificaciones y marca únicamente el ID enviado', async () => {
    respond({ ok: true, notificaciones: [notification] });
    expect(await listNotificaciones()).toEqual([notification]);
    const fetcher = respond({ ok: true, leida: true });
    await markNotificationRead('n1');
    expect(fetcher).toHaveBeenCalledWith('/api/notificaciones/n1/leer', expect.objectContaining({ method: 'POST', credentials: 'include', body: '{}' }));
  });
  it('rechaza notificaciones y dictámenes malformados', async () => {
    respond({ ok: true, notificaciones: [{ ...notification, leida: 0 }] });
    await expect(listNotificaciones()).rejects.toMatchObject({ status: 502 });
    respond({ ok: true, revision: { ...revision, decision: 'OTRO' } });
    await expect(submitRevision('p1', { decision: 'APROBADO', comentarios_tecnicos: '', version_id: 'v1' })).rejects.toMatchObject({ status: 502 });
  });
  it.each(['ACEPTADA_PENDIENTE_REVISION', 'REQUIERE_AJUSTES', 'APROBADO'])('congela los requisitos para el propietario en estado %s', estado => {
    const html = renderToStaticMarkup(<ArtemusProjectPanel project={{ ...proyecto, estado }} readOnly={false} canExport onBack={() => {}} onAccepted={() => {}} />);
    expect(html).toContain('data-read-only="true"');
  });
  it('mantiene los requisitos editables antes de aceptar', () => {
    const html = renderToStaticMarkup(<ArtemusProjectPanel project={{ ...proyecto, estado: 'BORRADOR' }} readOnly={false} canExport onBack={() => {}} onAccepted={() => {}} />);
    expect(html).toContain('data-read-only="false"');
  });
  it('abre automáticamente la revisión para arquitectos incluso antes de aceptar', () => {
    const html = renderToStaticMarkup(<ArtemusProjectPanel project={{ ...proyecto, estado: 'BORRADOR' }} readOnly canExport onBack={() => {}} onAccepted={() => {}} />);
    expect(html).toContain('Ficha de auditoría técnica');
    expect(html).toContain('6. Revisión');
    expect(html).toMatch(/<button[^>]*aria-current="step"[^>]*>6\. Revisión<\/button>/);
    expect(html).not.toMatch(/<button[^>]*disabled[^>]*>6\. Revisión<\/button>/);
  });
});
