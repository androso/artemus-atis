import type {
  ArtemusProject,
  ArtemusRole,
  ArtemusUser,
  AuthRedirect,
  AuthResponse,
  AuthSession,
  CreateProjectInput,
  EspacioCatalogoItem,
  EspacioInput,
  EspacioRequerido,
  EspaciosResponse,
  EspacioZona,
  GenerarPropuestaResult,
  LoginInput,
  Orientacion,
  PreferenciasVivienda,
  PreferenciasViviendaInput,
  PreferenciasViviendaResponse,
  PropuestaBalanceItem,
  PropuestaElemento,
  PropuestaLayout,
  PropuestasResponse,
  PropuestaVersionResumen,
  RegistrationInput,
  SaveTerrenoResult,
  Terreno,
  TerrenoConsulta,
  TerrenoInput,
} from '../types/artemus';

/** Field name → message, as sent by the API in `campos` on a validation error. */
export type ArtemusFieldErrors = Record<string, string>;

export class ArtemusApiError extends Error {
  constructor(message: string, readonly status: number, readonly campos: ArtemusFieldErrors = {}) {
    super(message);
    this.name = 'ArtemusApiError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isArtemusRole(value: unknown): value is ArtemusRole {
  return value === 'PROPIETARIO' || value === 'ARQUITECTO';
}

function redirectForRole(role: ArtemusRole): AuthRedirect {
  switch (role) {
    case 'PROPIETARIO':
      return '/propietario';
    case 'ARQUITECTO':
      return '/arquitecto';
    default: {
      const exhaustive: never = role;
      return exhaustive;
    }
  }
}

function parseUser(value: unknown): ArtemusUser {
  if (!isRecord(value)) {
    throw new ArtemusApiError('La respuesta del servidor no contiene un usuario válido.', 502);
  }

  const { usuario_id, nombre_completo, correo, rol } = value;
  if (
    typeof usuario_id !== 'string' ||
    usuario_id.length === 0 ||
    typeof nombre_completo !== 'string' ||
    typeof correo !== 'string' ||
    !isArtemusRole(rol)
  ) {
    throw new ArtemusApiError('La respuesta del servidor no contiene un usuario válido.', 502);
  }

  return { usuario_id, nombre_completo, correo, rol };
}

function parseAuthResponse(value: unknown): AuthSession {
  if (!isRecord(value) || value.ok !== true) {
    throw new ArtemusApiError('La respuesta del servidor no es válida.', 502);
  }

  const usuario = parseUser(value.usuario);
  const redireccion = redirectForRole(usuario.rol);
  if (value.redireccion !== redireccion) {
    throw new ArtemusApiError('La respuesta del servidor no coincide con el rol del usuario.', 502);
  }

  const response: AuthResponse = { ok: true, usuario, redireccion };
  return { usuario: response.usuario, redireccion: response.redireccion };
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function parseFieldErrors(value: unknown): ArtemusFieldErrors {
  if (!isRecord(value) || !isRecord(value.campos)) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value.campos).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

function responseError(value: unknown, status: number): ArtemusApiError {
  const message = isRecord(value) && typeof value.error === 'string'
    ? value.error
    : `No se pudo completar la solicitud (HTTP ${status}).`;
  return new ArtemusApiError(message, status, parseFieldErrors(value));
}

async function postJson(path: string, input: unknown): Promise<unknown> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const body = await readJson(response);
  if (!response.ok) {
    throw responseError(body, response.status);
  }
  return body;
}

export async function loginArtemus(input: LoginInput): Promise<AuthSession> {
  return parseAuthResponse(await postJson('/api/auth/login', input));
}

export async function registerArtemus(input: RegistrationInput): Promise<AuthSession> {
  return parseAuthResponse(await postJson('/api/auth/register', input));
}

export async function getCurrentSession(): Promise<AuthSession | null> {
  const response = await fetch('/api/auth/me', { credentials: 'include' });
  const body = await readJson(response);
  if (response.status === 401) {
    return null;
  }
  if (!response.ok) {
    throw responseError(body, response.status);
  }
  return parseAuthResponse(body);
}

export async function logoutArtemus(): Promise<void> {
  const response = await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
  });
  if (!response.ok) {
    throw responseError(await readJson(response), response.status);
  }
}

// Projects and plots (US-02)

function invalidResponse(): ArtemusApiError {
  return new ArtemusApiError('La respuesta del servidor no es válida.', 502);
}

async function requestJson(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, input?: unknown): Promise<unknown> {
  const init: RequestInit = { method, credentials: 'include' };
  if (input !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(input);
  }
  const response = await fetch(path, init);
  const body = await readJson(response);
  if (!response.ok) {
    throw responseError(body, response.status);
  }
  return body;
}

function okBody(value: unknown): Record<string, unknown> {
  if (!isRecord(value) || value.ok !== true) {
    throw invalidResponse();
  }
  return value;
}

function isOrientacion(value: unknown): value is Orientacion {
  return value === 'NORTE' || value === 'SUR' || value === 'ESTE' || value === 'OESTE';
}

function parseProject(value: unknown): ArtemusProject {
  if (!isRecord(value)) {
    throw invalidResponse();
  }
  const { proyecto_id, usuario_id, nombre, descripcion, estado, fecha_creacion, propietario_nombre } = value;
  if (
    typeof proyecto_id !== 'string' ||
    proyecto_id.length === 0 ||
    typeof usuario_id !== 'string' ||
    typeof nombre !== 'string' ||
    typeof descripcion !== 'string' ||
    typeof estado !== 'string' ||
    typeof fecha_creacion !== 'string' ||
    typeof propietario_nombre !== 'string'
  ) {
    throw invalidResponse();
  }
  return { proyecto_id, usuario_id, nombre, descripcion, estado, fecha_creacion, propietario_nombre };
}

function parseTerreno(value: unknown): Terreno {
  if (!isRecord(value)) {
    throw invalidResponse();
  }
  const {
    terreno_id, proyecto_id, frente, fondo, area_total, orientacion, retiro, fecha_actualizacion,
    area_construible_planta,
  } = value;
  const numbers = [frente, fondo, area_total, retiro, area_construible_planta];
  if (
    typeof terreno_id !== 'string' ||
    typeof proyecto_id !== 'string' ||
    typeof fecha_actualizacion !== 'string' ||
    !isOrientacion(orientacion) ||
    !numbers.every((number) => typeof number === 'number' && Number.isFinite(number))
  ) {
    throw invalidResponse();
  }
  return {
    terreno_id,
    proyecto_id,
    frente: frente as number,
    fondo: fondo as number,
    area_total: area_total as number,
    orientacion,
    retiro: retiro as number,
    fecha_actualizacion,
    area_construible_planta: area_construible_planta as number,
  };
}

function projectPath(proyectoId: string): string {
  return `/api/proyectos/${encodeURIComponent(proyectoId)}`;
}

export async function listArtemusProjects(): Promise<ArtemusProject[]> {
  const body = okBody(await requestJson('GET', '/api/proyectos'));
  if (!Array.isArray(body.proyectos)) {
    throw invalidResponse();
  }
  return body.proyectos.map(parseProject);
}

export async function createArtemusProject(input: CreateProjectInput): Promise<ArtemusProject> {
  return parseProject(okBody(await postJson('/api/proyectos', input)).proyecto);
}

export async function deleteArtemusProject(proyectoId: string): Promise<void> {
  okBody(await requestJson('DELETE', projectPath(proyectoId)));
}

export async function getTerreno(proyectoId: string): Promise<TerrenoConsulta> {
  const body = okBody(await requestJson('GET', `${projectPath(proyectoId)}/terreno`));
  const { margen_consistencia } = body;
  if (typeof margen_consistencia !== 'number' || !(margen_consistencia >= 0 && margen_consistencia < 1)) {
    throw invalidResponse();
  }
  return {
    terreno: body.terreno === null ? null : parseTerreno(body.terreno),
    margen_consistencia,
  };
}

export async function saveTerreno(proyectoId: string, input: TerrenoInput): Promise<SaveTerrenoResult> {
  const body = okBody(await requestJson('PUT', `${projectPath(proyectoId)}/terreno`, input));
  const { advertencia } = body;
  if (advertencia !== null && typeof advertencia !== 'string') {
    throw invalidResponse();
  }
  return { terreno: parseTerreno(body.terreno), advertencia };
}

function isEspacioZona(value: unknown): value is EspacioZona {
  return value === 'social' || value === 'privada' || value === 'servicio';
}

function parseCatalogoItem(value: unknown): EspacioCatalogoItem {
  if (!isRecord(value)) {
    throw invalidResponse();
  }
  const { tipo, zona, area_minima, area_sugerida } = value;
  if (
    typeof tipo !== 'string' || tipo.trim() === '' || !isEspacioZona(zona) ||
    typeof area_minima !== 'number' || !Number.isFinite(area_minima) ||
    typeof area_sugerida !== 'number' || !Number.isFinite(area_sugerida)
  ) {
    throw invalidResponse();
  }
  return { tipo, zona, area_minima, area_sugerida };
}

function parseEspacio(value: unknown): EspacioRequerido {
  if (!isRecord(value)) {
    throw invalidResponse();
  }
  const {
    espacio_id, proyecto_id, tipo, zona, cantidad, area_deseada, es_personalizado, planta_preferida,
  } = value;
  if (
    typeof espacio_id !== 'string' || espacio_id.length === 0 ||
    typeof proyecto_id !== 'string' || proyecto_id.length === 0 ||
    typeof tipo !== 'string' || tipo.trim() === '' || !isEspacioZona(zona) ||
    typeof cantidad !== 'number' || !Number.isInteger(cantidad) || cantidad < 1 || cantidad > 10 ||
    typeof area_deseada !== 'number' || !Number.isFinite(area_deseada) ||
    typeof es_personalizado !== 'boolean' ||
    typeof planta_preferida !== 'number' || !Number.isInteger(planta_preferida) || planta_preferida < 1 || planta_preferida > 3
  ) {
    throw invalidResponse();
  }
  return {
    espacio_id,
    proyecto_id,
    tipo,
    zona,
    cantidad,
    area_deseada,
    es_personalizado,
    planta_preferida,
  };
}

function parseEspaciosResponse(value: unknown): EspaciosResponse {
  const body = okBody(value);
  const {
    espacios,
    catalogo,
    area_total_solicitada,
    area_maxima_construible,
    sobreocupacion,
    exceso_m2,
    advertencia,
  } = body;
  if (
    !Array.isArray(espacios) || !Array.isArray(catalogo) ||
    typeof area_total_solicitada !== 'number' || !Number.isFinite(area_total_solicitada) ||
    (area_maxima_construible !== null &&
      (typeof area_maxima_construible !== 'number' || !Number.isFinite(area_maxima_construible))) ||
    typeof sobreocupacion !== 'boolean' ||
    typeof exceso_m2 !== 'number' || !Number.isFinite(exceso_m2) ||
    (advertencia !== null && typeof advertencia !== 'string')
  ) {
    throw invalidResponse();
  }
  return {
    espacios: espacios.map(parseEspacio),
    catalogo: catalogo.map(parseCatalogoItem),
    area_total_solicitada,
    area_maxima_construible,
    sobreocupacion,
    exceso_m2,
    advertencia,
  };
}

function espaciosPath(proyectoId: string, espacioId?: string): string {
  const path = `${projectPath(proyectoId)}/espacios`;
  return espacioId ? `${path}/${encodeURIComponent(espacioId)}` : path;
}

export async function listEspacios(proyectoId: string): Promise<EspaciosResponse> {
  return parseEspaciosResponse(await requestJson('GET', espaciosPath(proyectoId)));
}

export async function addEspacio(proyectoId: string, input: EspacioInput): Promise<EspaciosResponse> {
  return parseEspaciosResponse(await requestJson('POST', espaciosPath(proyectoId), input));
}

export async function updateEspacio(
  proyectoId: string,
  espacioId: string,
  input: EspacioInput,
): Promise<EspaciosResponse> {
  return parseEspaciosResponse(await requestJson('PUT', espaciosPath(proyectoId, espacioId), input));
}

export async function deleteEspacio(proyectoId: string, espacioId: string): Promise<EspaciosResponse> {
  return parseEspaciosResponse(await requestJson('DELETE', espaciosPath(proyectoId, espacioId)));
}

function parsePreferencias(value: unknown): PreferenciasVivienda {
  if (!isRecord(value)) {
    throw invalidResponse();
  }
  const { estilo, numero_plantas, estacionamientos, ampliacion, distribucion_niveles } = value;
  if (
    typeof estilo !== 'string' || estilo.trim() === '' ||
    typeof numero_plantas !== 'number' || !Number.isInteger(numero_plantas) || numero_plantas < 1 || numero_plantas > 3 ||
    typeof estacionamientos !== 'number' || !Number.isInteger(estacionamientos) || estacionamientos < 0 || estacionamientos > 10 ||
    typeof ampliacion !== 'boolean' || !isRecord(distribucion_niveles)
  ) {
    throw invalidResponse();
  }

  const niveles: Record<string, number> = {};
  for (const [espacioId, planta] of Object.entries(distribucion_niveles)) {
    if (
      espacioId.trim() === '' || typeof planta !== 'number' || !Number.isInteger(planta) ||
      planta < 1 || planta > numero_plantas
    ) {
      throw invalidResponse();
    }
    niveles[espacioId] = planta;
  }

  return { estilo, numero_plantas, estacionamientos, ampliacion, distribucion_niveles: niveles };
}

function parsePreferenciasResponse(value: unknown): PreferenciasViviendaResponse {
  const body = okBody(value);
  if (!Array.isArray(body.estilos) || !Array.isArray(body.espacios)) {
    throw invalidResponse();
  }
  const estilos: string[] = [];
  for (const estilo of body.estilos) {
    if (typeof estilo !== 'string' || estilo.trim() === '') {
      throw invalidResponse();
    }
    estilos.push(estilo);
  }
  return {
    preferencias: body.preferencias === null ? null : parsePreferencias(body.preferencias),
    estilos,
    espacios: body.espacios.map(parseEspacio),
  };
}

export async function getPreferenciasVivienda(proyectoId: string): Promise<PreferenciasViviendaResponse> {
  return parsePreferenciasResponse(await requestJson('GET', `${projectPath(proyectoId)}/preferencias`));
}

export async function savePreferenciasVivienda(
  proyectoId: string,
  input: PreferenciasViviendaInput,
): Promise<PreferenciasViviendaResponse> {
  return parsePreferenciasResponse(await requestJson('PUT', `${projectPath(proyectoId)}/preferencias`, input));
}

// Conceptual 2D proposals (US-05)

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isPlanta(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 3;
}

function parseZonaOpcional(value: unknown): EspacioZona | null {
  if (value === null) return null;
  if (!isEspacioZona(value)) throw invalidResponse();
  return value;
}

function parseElemento(value: unknown): PropuestaElemento {
  if (!isRecord(value)) throw invalidResponse();
  const {
    elemento_id, categoria, espacio_id, nombre, tipo, zona, planta, x, y, ancho, alto,
    area_solicitada, area_obtenida,
  } = value;
  if (
    !isNonEmptyString(elemento_id) ||
    (categoria !== 'RECINTO' && categoria !== 'CIRCULACION' && categoria !== 'ESCALERA') ||
    (espacio_id !== null && !isNonEmptyString(espacio_id)) ||
    !isNonEmptyString(nombre) || !isNonEmptyString(tipo) || !isPlanta(planta) ||
    !isFiniteNumber(x) || !isFiniteNumber(y) ||
    !isFiniteNumber(ancho) || ancho <= 0 || !isFiniteNumber(alto) || alto <= 0 ||
    (area_solicitada !== null && !isFiniteNumber(area_solicitada)) ||
    !isFiniteNumber(area_obtenida)
  ) {
    throw invalidResponse();
  }
  return {
    elemento_id, categoria, espacio_id, nombre, tipo, zona: parseZonaOpcional(zona), planta,
    x, y, ancho, alto, area_solicitada, area_obtenida,
  };
}

function parseVersionResumen(value: unknown): PropuestaVersionResumen {
  if (!isRecord(value)) throw invalidResponse();
  const {
    version_id, etiqueta, version_mayor, version_menor, estado, origen, fecha_generacion,
    area_solicitada, area_obtenida,
  } = value;
  if (
    !isNonEmptyString(version_id) || !isNonEmptyString(etiqueta) ||
    typeof version_mayor !== 'number' || !Number.isInteger(version_mayor) || version_mayor < 1 ||
    typeof version_menor !== 'number' || !Number.isInteger(version_menor) || version_menor < 0 ||
    (estado !== 'BORRADOR' && estado !== 'ACEPTADA' && estado !== 'OBSOLETA') ||
    (origen !== 'GENERADA' && origen !== 'EDITADA') ||
    !isNonEmptyString(fecha_generacion) ||
    !isFiniteNumber(area_solicitada) || !isFiniteNumber(area_obtenida)
  ) {
    throw invalidResponse();
  }
  return {
    version_id, etiqueta, version_mayor, version_menor, estado, origen, fecha_generacion,
    area_solicitada, area_obtenida,
  };
}

function parseBalanceItem(value: unknown): PropuestaBalanceItem {
  if (!isRecord(value)) throw invalidResponse();
  const { espacio_id, tipo, zona, cantidad, area_solicitada, area_obtenida, diferencia } = value;
  if (
    (espacio_id !== null && !isNonEmptyString(espacio_id)) || !isNonEmptyString(tipo) ||
    typeof cantidad !== 'number' || !Number.isInteger(cantidad) || cantidad < 1 ||
    !isFiniteNumber(area_solicitada) || !isFiniteNumber(area_obtenida) || !isFiniteNumber(diferencia)
  ) {
    throw invalidResponse();
  }
  return {
    espacio_id, tipo, zona: parseZonaOpcional(zona), cantidad, area_solicitada, area_obtenida, diferencia,
  };
}

function parsePropuesta(value: unknown): PropuestaLayout {
  if (!isRecord(value)) throw invalidResponse();
  const resumen = parseVersionResumen(value);
  const {
    proyecto_id, terreno, numero_plantas, factor_escala, area_circulacion, advertencia, elementos, balance,
  } = value;
  if (
    !isNonEmptyString(proyecto_id) || !isRecord(terreno) || !isPlanta(numero_plantas) ||
    !isFiniteNumber(factor_escala) || factor_escala <= 0 || factor_escala > 1 ||
    !isFiniteNumber(area_circulacion) ||
    (advertencia !== null && typeof advertencia !== 'string') ||
    !Array.isArray(elementos) || !Array.isArray(balance)
  ) {
    throw invalidResponse();
  }
  const { frente, fondo, retiro, ancho_construible, fondo_construible } = terreno;
  if (
    !isFiniteNumber(frente) || frente <= 0 || !isFiniteNumber(fondo) || fondo <= 0 ||
    !isFiniteNumber(retiro) || retiro < 0 ||
    !isFiniteNumber(ancho_construible) || !isFiniteNumber(fondo_construible)
  ) {
    throw invalidResponse();
  }
  return {
    ...resumen,
    proyecto_id,
    terreno: { frente, fondo, retiro, ancho_construible, fondo_construible },
    numero_plantas,
    factor_escala,
    area_circulacion,
    advertencia,
    elementos: elementos.map(parseElemento),
    balance: balance.map(parseBalanceItem),
  };
}

function parseVersiones(value: unknown): PropuestaVersionResumen[] {
  if (!Array.isArray(value)) throw invalidResponse();
  return value.map(parseVersionResumen);
}

function propuestasPath(proyectoId: string, versionId?: string): string {
  const path = `${projectPath(proyectoId)}/propuestas`;
  return versionId ? `${path}/${encodeURIComponent(versionId)}` : path;
}

export async function getPropuestas(proyectoId: string): Promise<PropuestasResponse> {
  const body = okBody(await requestJson('GET', propuestasPath(proyectoId)));
  const { pendientes } = body;
  if (!isRecord(pendientes) || !Object.values(pendientes).every((mensaje) => typeof mensaje === 'string')) {
    throw invalidResponse();
  }
  return {
    pendientes: pendientes as Record<string, string>,
    versiones: parseVersiones(body.versiones),
    propuesta: body.propuesta === null ? null : parsePropuesta(body.propuesta),
  };
}

export async function generarPropuesta(proyectoId: string): Promise<GenerarPropuestaResult> {
  const body = okBody(await requestJson('POST', propuestasPath(proyectoId)));
  return { propuesta: parsePropuesta(body.propuesta), versiones: parseVersiones(body.versiones) };
}

export async function getPropuestaVersion(proyectoId: string, versionId: string): Promise<PropuestaLayout> {
  return parsePropuesta(okBody(await requestJson('GET', propuestasPath(proyectoId, versionId))).propuesta);
}
