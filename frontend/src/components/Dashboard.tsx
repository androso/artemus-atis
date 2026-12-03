import { useEffect, useRef, useState } from 'react';
import { listNotificaciones, markNotificationRead } from '../api/artemusClient';
import type { NotificacionArtemus } from '../types/artemus';

export default function Dashboard() {
  const [items, setItems] = useState<NotificacionArtemus[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const readRevision = useRef(0);
  useEffect(() => {
    let active = true;
    let refreshing = false;
    async function refresh() {
      if (refreshing) return;
      refreshing = true;
      const revision = readRevision.current;
      try {
        const n = await listNotificaciones();
        if (active && revision === readRevision.current) { setItems(n); setError(''); }
      } catch (e) {
        if (active && revision === readRevision.current) setError(e instanceof Error ? e.message : 'No se pudieron cargar las notificaciones.');
      } finally { refreshing = false; }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  async function read(id: string) {
    setBusy(id); setError('');
    try { await markNotificationRead(id); readRevision.current += 1; setItems(old => old.map(n => n.notificacion_id === id ? { ...n, leida: true } : n)); }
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
