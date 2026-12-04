import type {
  ArtemusProject,
  ArtemusRole,
  ArtemusUser,
  AuthResponse,
  CambioEspacioResponse,
  ComparacionVersiones,
  EspaciosResponse,
  ExportacionRegistro,
  FichaAuditoria,
  GeometriaEspacio,
  NotificacionArtemus,
  Preferencias,
  PropuestaResponse,
  ResumenProyecto,
  RevisionTecnica,
  Terreno,
  VersionLayout,
} from '../types/artemus';

const TOKEN_STORAGE_KEY = 'artemus_jwt_token_v1';

export class ArtemusApiError extends Error {
  status: number;
  detalles?: Record<string, unknown>;

  constructor(message: string, status: number, detalles?: Record<string, unknown>) {
    super(message);
    this.name = 'ArtemusApiError';
    this.status = status;
    this.detalles = detalles;
  }
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {}
): Promise<T> {
  const { method = 'GET', body, auth = true } = options;
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (auth) {
    const token = getStoredToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
  }

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && auth) {
      setStoredToken(null);
    }
    throw new ArtemusApiError(
      data?.error || `Error de servidor (HTTP ${res.status})`,
      res.status,
      data?.detalles
    );
  }
  return data as T;
}

// === US-01: Autenticación ===

export async function loginArtemus(correo: string, contrasena: string): Promise<AuthResponse> {
  const resp = await request<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: { correo, contrasena },
    auth: false,
  });
  setStoredToken(resp.token);
  return resp;
}

export async function registerArtemus(input: {
  nombre_completo: string;
  correo: string;
  contrasena: string;
  rol: ArtemusRole;
}): Promise<AuthResponse> {
  const resp = await request<AuthResponse>('/api/auth/register', {
    method: 'POST',
    body: input,
    auth: false,
  });
  setStoredToken(resp.token);
  return resp;
}

export async function logoutArtemus(): Promise<void> {
  try {
    await request('/api/auth/logout', { method: 'POST' });
  } catch {
    // Ignore logout errors if already expired
  } finally {
    setStoredToken(null);
  }
}

export async function getCurrentUser(): Promise<ArtemusUser | null> {
  if (!getStoredToken()) return null;
  try {
    const resp = await request<{ ok: boolean; usuario: ArtemusUser }>('/api/auth/me');
    return resp.usuario;
  } catch {
    setStoredToken(null);
    return null;
  }
}

// === Proyectos ===

export async function listArtemusProjects(): Promise<ArtemusProject[]> {
  const resp = await request<{ ok: boolean; proyectos: ArtemusProject[] }>('/api/proyectos');
  return resp.proyectos ?? [];
}

export async function createArtemusProject(input: {
  nombre: string;
  descripcion?: string;
}): Promise<ArtemusProject> {
  const resp = await request<{ ok: boolean; proyecto: ArtemusProject }>('/api/proyectos', {
    method: 'POST',
    body: input,
  });
  return resp.proyecto;
}

export async function deleteArtemusProject(proyectoId: string): Promise<void> {
  await request(`/api/proyectos/${encodeURIComponent(proyectoId)}`, { method: 'DELETE' });
}

// === US-02: Terreno ===

export async function getTerreno(proyectoId: string): Promise<Terreno | null> {
  const resp = await request<{ ok: boolean; terreno: Terreno | null }>(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/terreno`
  );
  return resp.terreno ?? null;
}

export async function saveTerreno(
  proyectoId: string,
  input: Omit<Terreno, 'id' | 'proyecto_id' | 'area_construible_planta'>
): Promise<{ terreno: Terreno; advertencia?: string | null }> {
  return request<{ ok: boolean; terreno: Terreno; advertencia?: string | null }>(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/terreno`,
    { method: 'PUT', body: input }
  );
}

// === US-03: Espacios ===

export async function listEspacios(proyectoId: string): Promise<EspaciosResponse> {
  return request<EspaciosResponse>(`/api/proyectos/${encodeURIComponent(proyectoId)}/espacios`);
}

export async function addEspacio(
  proyectoId: string,
  input: { tipo: string; zona: string; cantidad: number; area_deseada: number }
): Promise<CambioEspacioResponse> {
  return request<CambioEspacioResponse>(`/api/proyectos/${encodeURIComponent(proyectoId)}/espacios`, {
    method: 'POST',
    body: input,
  });
}

export async function updateEspacio(
  proyectoId: string,
  espacioId: string,
  input: { tipo: string; zona: string; cantidad: number; area_deseada: number }
): Promise<CambioEspacioResponse> {
  return request<CambioEspacioResponse>(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/espacios/${encodeURIComponent(espacioId)}`,
    { method: 'PUT', body: input }
  );
}

export async function deleteEspacio(
  proyectoId: string,
  espacioId: string
): Promise<CambioEspacioResponse> {
  return request<CambioEspacioResponse>(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/espacios/${encodeURIComponent(espacioId)}`,
    { method: 'DELETE' }
  );
}

// === US-04: Preferencias ===

export async function getPreferencias(
  proyectoId: string
): Promise<{ preferencias: Preferencias | null; estilos: string[] }> {
  return request<{ ok: boolean; preferencias: Preferencias | null; estilos: string[] }>(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/preferencias`
  );
}

export async function savePreferencias(
  proyectoId: string,
  input: Omit<Preferencias, 'id' | 'proyecto_id'>
): Promise<{ preferencias: Preferencias }> {
  return request<{ ok: boolean; preferencias: Preferencias }>(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/preferencias`,
    { method: 'PUT', body: input }
  );
}

// === US-10: Resumen ===

export async function getResumen(proyectoId: string): Promise<ResumenProyecto> {
  const { resumen } = await request<{ ok: boolean; resumen: ResumenProyecto }>(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/resumen`
  );
  return resumen;
}

// === US-05: Propuesta y generación 2D ===

export async function getPropuesta(proyectoId: string): Promise<PropuestaResponse> {
  return request<PropuestaResponse>(`/api/proyectos/${encodeURIComponent(proyectoId)}/propuesta`);
}

export async function generatePropuesta(
  proyectoId: string
): Promise<{ ok: boolean; version: VersionLayout }> {
  return request<{ ok: boolean; version: VersionLayout }>(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/propuesta/generar`,
    { method: 'POST' }
  );
}

export async function regeneratePropuesta(
  proyectoId: string
): Promise<{ ok: boolean; version: VersionLayout }> {
  return request<{ ok: boolean; version: VersionLayout }>(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/propuesta/regenerar`,
    { method: 'POST' }
  );
}

// === US-06: Edición con colisiones, comparación y restauración ===

export async function editVersionLayout(
  proyectoId: string,
  versionId: string,
  espacios: GeometriaEspacio[]
): Promise<{ ok: boolean; mensaje: string; version: VersionLayout; versiones: VersionLayout[] }> {
  return request(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/versiones/${encodeURIComponent(versionId)}/editar`,
    { method: 'POST', body: { espacios } }
  );
}

export async function restoreVersionLayout(
  proyectoId: string,
  versionId: string
): Promise<{ ok: boolean; mensaje: string; version: VersionLayout; versiones: VersionLayout[] }> {
  return request(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/versiones/${encodeURIComponent(versionId)}/restaurar`,
    { method: 'POST' }
  );
}

export async function compareVersions(
  proyectoId: string,
  v1: string,
  v2: string
): Promise<ComparacionVersiones> {
  const qs = new URLSearchParams({ v1, v2 }).toString();
  return request<ComparacionVersiones>(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/propuesta/comparar?${qs}`
  );
}

// === US-07: Aceptación formal de propuesta ===

export async function acceptVersionLayout(
  proyectoId: string,
  versionId: string,
  confirmado: boolean
): Promise<{ ok: boolean; mensaje: string; version: VersionLayout }> {
  return request(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/versiones/${encodeURIComponent(versionId)}/aceptar`,
    { method: 'POST', body: { confirmado } }
  );
}

// === US-08: Exportación oficial PDF / DXF ===

export async function listExportaciones(proyectoId: string): Promise<ExportacionRegistro[]> {
  const resp = await request<{ ok: boolean; exportaciones: ExportacionRegistro[] }>(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/exportaciones`
  );
  return resp.exportaciones ?? [];
}

export async function downloadArtemusExport(
  proyectoId: string,
  format: 'pdf' | 'dxf',
  versionId?: string
): Promise<{ blob: Blob; filename: string }> {
  const token = getStoredToken();
  const qs = versionId ? `?version_id=${encodeURIComponent(versionId)}` : '';
  const headers: Record<string, string> = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(
    `/api/proyectos/${encodeURIComponent(proyectoId)}/exportar/${format}${qs}`,
    { headers }
  );
  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new ArtemusApiError(
      errData?.error || `No se pudo exportar en formato ${format.toUpperCase()}.`,
      res.status
    );
  }
  const disp = res.headers.get('Content-Disposition') || '';
  const match = disp.match(/filename="([^"]+)"/i);
  const filename = match ? match[1] : `artemus_export.${format}`;
  return { blob: await res.blob(), filename };
}

// === US-09: Auditoría técnica del arquitecto y notificaciones ===

export async function getFichaAuditoria(proyectoId: string): Promise<FichaAuditoria> {
  return request<FichaAuditoria>(`/api/proyectos/${encodeURIComponent(proyectoId)}/auditoria`);
}

export async function submitRevision(
  proyectoId: string,
  input: {
    decision: 'APROBADO' | 'REQUIERE_AJUSTES';
    comentarios_tecnicos: string;
    version_id?: string;
  }
): Promise<{ ok: boolean; mensaje: string; revision: RevisionTecnica }> {
  return request(`/api/proyectos/${encodeURIComponent(proyectoId)}/revision`, {
    method: 'POST',
    body: input,
  });
}

export async function listNotificaciones(): Promise<{
  notificaciones: NotificacionArtemus[];
  no_leidas: number;
}> {
  const resp = await request<{
    ok: boolean;
    notificaciones: NotificacionArtemus[];
    no_leidas: number;
  }>('/api/notificaciones');
  return {
    notificaciones: resp.notificaciones ?? [],
    no_leidas: resp.no_leidas ?? 0,
  };
}

export async function markNotificationRead(notificacionId: string): Promise<void> {
  await request(`/api/notificaciones/${encodeURIComponent(notificacionId)}/leer`, {
    method: 'POST',
  });
}

