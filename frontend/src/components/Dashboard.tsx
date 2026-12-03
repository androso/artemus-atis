import { useEffect, useState } from 'react';
import { listNotificaciones, markNotificationRead } from '../api/artemusClient';
import type { NotificacionArtemus } from '../types/artemus';

export default function Dashboard() {
  const [items, setItems] = useState<NotificacionArtemus[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    async function refresh() {
      try { const n = await listNotificaciones(); if (active) { setItems(n); setError(''); } }
      catch (e) { if (active) setError(e instanceof Error ? e.message : 'No se pudieron cargar las notificaciones.'); }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  async function read(id: string) {
    setBusy(id); setError('');
    try { await markNotificationRead(id); setItems(old => old.map(n => n.notificacion_id === id ? { ...n, leida: true } : n)); }
    catch (e) { setError(e instanceof Error ? e.message : 'No se pudo marcar la notificación.'); }
    finally { setBusy(null); }
  }
  return <section aria-label="Notificaciones de revisión técnica (US-09)">
    <h2>Notificaciones de revisión técnica (US-09)</h2>
    {error && <p role="alert">{error}</p>}
    {items.filter(n => !n.leida).map(n => <article className="workspace-card" key={n.notificacion_id}>
      <p>{n.mensaje}</p><time dateTime={n.fecha_creacion}>{new Date(n.fecha_creacion).toLocaleString('es')}</time>
      <button className="button" disabled={busy !== null} onClick={() => void read(n.notificacion_id)}>Marcar leída</button>
    </article>)}
  </section>;
}
