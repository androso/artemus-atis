import type { FichaAuditoria, RevisionTecnica, NotificacionArtemus } from '../types/artemus';
import type {
  ArtemusProject,
  ArtemusRole,
  ArtemusUser,
  AuthRedirect,
  AuthResponse,
  AuthSession,
  ComparacionVersiones,
  ConflictoEspacial,
  CreateProjectInput,
  EspacioCatalogoItem,
  EspacioEditado,
  EspacioInput,
  EspacioRequerido,
  EspaciosResponse,
  EspacioZona,
  GenerarPropuestaResult,
  GeometriaAmpliacion,
  GeometriaEspacio,
  GeometriaEstacionamiento,
  GeometriaLayout,
  GeometriaPuerta,
  GeometriaVentana,
  LoginInput,
  Orientacion,
  PreferenciasVivienda,
  PreferenciasViviendaInput,
  PreferenciasViviendaResponse,
  Propuesta,
  PropuestaResponse,
  RegistrationInput,
  ResumenAlerta,
  ResumenNivel,
  ResumenProyecto,
  ResumenSeccion,
  ResumenTotales,
  SaveTerrenoResult,
  Terreno,
  TerrenoConsulta,
  TerrenoInput,
  TipoConflicto,
  VersionLayout,
  ZonaGeometria,
} from '../types/artemus';

/** Field name → message, as sent by the API in `campos` on a validation error. */
export type ArtemusFieldErrors = Record<string, string>;

/**
 * `detalles` carries the extra data of a rule error: `pendientes` (missing
 * prerequisites, HTTP 400) or the overoccupation figures (HTTP 422).
 */
export class ArtemusApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly campos: ArtemusFieldErrors = {},
    readonly detalles: Record<string, unknown> = {},
  ) {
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
  const detalles = isRecord(value) && isRecord(value.detalles) ? value.detalles : {};
  return new ArtemusApiError(message, status, parseFieldErrors(value), detalles);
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

export async function requestJson(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, input?: unknown): Promise<unknown> {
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

function isResumenNivel(value: unknown): value is ResumenNivel {
  return value === 'warning' || value === 'error';
}

function isResumenSeccion(value: unknown): value is ResumenSeccion {
  return value === 'terreno' || value === 'espacios' || value === 'preferencias';
}

function parseResumenAlerta(value: unknown): ResumenAlerta {
  if (!isRecord(value)) {
    throw invalidResponse();
  }
  const { nivel, seccion, mensaje } = value;
  if (!isResumenNivel(nivel) || !isResumenSeccion(seccion) || typeof mensaje !== 'string' || mensaje.trim() === '') {
    throw invalidResponse();
  }
  return { nivel, seccion, mensaje };
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}

function parseResumenTotales(value: unknown): ResumenTotales {
  if (!isRecord(value)) {
    throw invalidResponse();
  }
  const {
    total_espacios,
    area_solicitada,
    area_construible_planta,
    area_construible_total,
    porcentaje_ocupacion,
  } = value;
  if (
    typeof total_espacios !== 'number' || !Number.isInteger(total_espacios) || total_espacios < 0 ||
    typeof area_solicitada !== 'number' || !Number.isFinite(area_solicitada) || area_solicitada < 0 ||
    !isNullableFiniteNumber(area_construible_planta) ||
    !isNullableFiniteNumber(area_construible_total) ||
    !isNullableFiniteNumber(porcentaje_ocupacion)
  ) {
    throw invalidResponse();
  }
  return {
    total_espacios,
    area_solicitada,
    area_construible_planta,
    area_construible_total,
    porcentaje_ocupacion,
  };
}

function parseResumenProyecto(value: unknown): ResumenProyecto {
  const body = okBody(value);
  const {
    proyecto,
    terreno,
    espacios,
    preferencias,
    totales,
    alertas,
    listo_para_generar,
    enlaces_edicion,
  } = body;
  if (
    !Array.isArray(espacios) || !Array.isArray(alertas) ||
    typeof listo_para_generar !== 'boolean' || !isRecord(enlaces_edicion) ||
    enlaces_edicion.terreno !== 'terreno' ||
    enlaces_edicion.espacios !== 'espacios' ||
    enlaces_edicion.preferencias !== 'preferencias'
  ) {
    throw invalidResponse();
  }
  return {
    proyecto: parseProject(proyecto),
    terreno: terreno === null ? null : parseTerreno(terreno),
    espacios: espacios.map(parseEspacio),
    preferencias: preferencias === null ? null : parsePreferencias(preferencias),
    totales: parseResumenTotales(totales),
    alertas: alertas.map(parseResumenAlerta),
    listo_para_generar,
    enlaces_edicion: { terreno: 'terreno', espacios: 'espacios', preferencias: 'preferencias' },
  };
}

export async function getResumen(proyectoId: string): Promise<ResumenProyecto> {
  return parseResumenProyecto(await requestJson('GET', `${projectPath(proyectoId)}/resumen`));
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

function isZonaGeometria(value: unknown): value is ZonaGeometria {
  return value === 'circulacion' || isEspacioZona(value);
}

function isOrientacionAbertura(value: unknown): value is 'horizontal' | 'vertical' {
  return value === 'horizontal' || value === 'vertical';
}

/** A positive-size rectangle on a valid floor. */
function hasRect(value: Record<string, unknown>): boolean {
  return (
    isPlanta(value.planta) && isFiniteNumber(value.x) && isFiniteNumber(value.y) &&
    isFiniteNumber(value.ancho) && value.ancho > 0 && isFiniteNumber(value.alto) && value.alto > 0
  );
}

function parseArray<T>(value: unknown, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value)) throw invalidResponse();
  return value.map(parse);
}

function parseGeometriaEspacio(value: unknown): GeometriaEspacio {
  if (!isRecord(value) || !hasRect(value)) throw invalidResponse();
  const { id, espacio_requerido_id, nombre, tipo, zona, area_solicitada, es_circulacion, area_obtenida } = value;
  if (
    !isNonEmptyString(id) || (espacio_requerido_id !== null && !isNonEmptyString(espacio_requerido_id)) ||
    !isNonEmptyString(nombre) || !isNonEmptyString(tipo) || !isZonaGeometria(zona) ||
    !isFiniteNumber(area_solicitada) || typeof es_circulacion !== 'boolean' || !isFiniteNumber(area_obtenida)
  ) {
    throw invalidResponse();
  }
  return {
    id, espacio_requerido_id, nombre, tipo, zona, planta: value.planta as number, area_solicitada, es_circulacion,
    x: value.x as number, y: value.y as number, ancho: value.ancho as number, alto: value.alto as number,
    area_obtenida,
  };
}

function parseAbertura(value: unknown): GeometriaVentana {
  if (!isRecord(value)) throw invalidResponse();
  const { planta, x, y, ancho, orientacion } = value;
  if (
    !isPlanta(planta) || !isFiniteNumber(x) || !isFiniteNumber(y) ||
    !isFiniteNumber(ancho) || ancho <= 0 || !isOrientacionAbertura(orientacion)
  ) {
    throw invalidResponse();
  }
  return { planta, x, y, ancho, orientacion };
}

function parsePuerta(value: unknown): GeometriaPuerta {
  const abertura = parseAbertura(value);
  const { principal, tipo = 'puerta' } = value as Record<string, unknown>;
  if (typeof principal !== 'boolean' || (tipo !== 'puerta' && tipo !== 'paso')) throw invalidResponse();
  return { ...abertura, principal, tipo };
}

function parseEstacionamiento(value: unknown): GeometriaEstacionamiento {
  if (!isRecord(value) || !hasRect(value)) throw invalidResponse();
  const { area_obtenida, etiqueta } = value;
  if (!isFiniteNumber(area_obtenida) || typeof etiqueta !== 'string') throw invalidResponse();
  return {
    planta: value.planta as number, x: value.x as number, y: value.y as number,
    ancho: value.ancho as number, alto: value.alto as number, area_obtenida, etiqueta,
  };
}

function parseAmpliacion(value: unknown): GeometriaAmpliacion | null {
  if (value === null) return null;
  if (!isRecord(value) || !hasRect(value)) throw invalidResponse();
  const { area, etiqueta } = value;
  if (!isFiniteNumber(area) || typeof etiqueta !== 'string') throw invalidResponse();
  return {
    planta: value.planta as number, x: value.x as number, y: value.y as number,
    ancho: value.ancho as number, alto: value.alto as number, area, etiqueta,
  };
}

function parseGeometria(value: unknown): GeometriaLayout {
  if (!isRecord(value) || !isRecord(value.terreno) || !isRecord(value.balance_areas)) throw invalidResponse();
  const terreno = value.terreno;
  const numeros = [
    'frente', 'fondo', 'retiro', 'area_total', 'area_construible_planta', 'area_construible_total',
    'origen_x', 'origen_y', 'ancho_construible', 'fondo_construible',
  ] as const;
  if (!numeros.every((campo) => isFiniteNumber(terreno[campo]))) throw invalidResponse();
  const balance = value.balance_areas;
  const totales = [
    'total_solicitada', 'total_obtenida', 'total_circulacion', 'total_construida', 'diferencia_total',
  ] as const;
  const {
    numero_plantas, variante, estilo, estacionamientos, ampliacion, factor_escala, advertencias,
  } = value;
  if (
    !isPlanta(numero_plantas) || !isFiniteNumber(variante) ||
    (estilo !== null && typeof estilo !== 'string') || !isFiniteNumber(estacionamientos) ||
    typeof ampliacion !== 'boolean' || !isFiniteNumber(factor_escala) || factor_escala <= 0 ||
    !Array.isArray(advertencias) || !advertencias.every((a) => typeof a === 'string') ||
    !totales.every((campo) => isFiniteNumber(balance[campo]))
  ) {
    throw invalidResponse();
  }
  const orientacion = terreno.orientacion;
  return {
    terreno: {
      frente: terreno.frente as number,
      fondo: terreno.fondo as number,
      retiro: terreno.retiro as number,
      orientacion: typeof orientacion === 'string' ? orientacion : null,
      area_total: terreno.area_total as number,
      area_construible_planta: terreno.area_construible_planta as number,
      area_construible_total: terreno.area_construible_total as number,
      origen_x: terreno.origen_x as number,
      origen_y: terreno.origen_y as number,
      ancho_construible: terreno.ancho_construible as number,
      fondo_construible: terreno.fondo_construible as number,
    },
    numero_plantas,
    variante,
    estilo,
    estacionamientos,
    ampliacion,
    zona_ampliacion: parseAmpliacion(value.zona_ampliacion ?? null),
    estacionamientos_geom: parseArray(value.estacionamientos_geom, parseEstacionamiento),
    espacios: parseArray(value.espacios, parseGeometriaEspacio),
    puertas: parseArray(value.puertas, parsePuerta),
    ventanas: parseArray(value.ventanas, parseAbertura),
    factor_escala,
    advertencias: advertencias as string[],
    balance_areas: {
      total_solicitada: balance.total_solicitada as number,
      total_obtenida: balance.total_obtenida as number,
      total_circulacion: balance.total_circulacion as number,
      total_construida: balance.total_construida as number,
      diferencia_total: balance.diferencia_total as number,
      detalle: parseArray(balance.detalle, (item) => {
        if (!isRecord(item)) throw invalidResponse();
        const { id, nombre, zona, planta, area_solicitada, area_obtenida, diferencia } = item;
        if (
          !isNonEmptyString(id) || !isNonEmptyString(nombre) || !isZonaGeometria(zona) || !isPlanta(planta) ||
          !isFiniteNumber(area_solicitada) || !isFiniteNumber(area_obtenida) || !isFiniteNumber(diferencia)
        ) {
          throw invalidResponse();
        }
        return { id, nombre, zona, planta, area_solicitada, area_obtenida, diferencia };
      }),
    },
    ...(value.editado_manualmente === true ? { editado_manualmente: true } : {}),
    ...(isNonEmptyString(value.version_origen) ? { version_origen: value.version_origen } : {}),
    ...(isNonEmptyString(value.restaurada_desde) ? { restaurada_desde: value.restaurada_desde } : {}),
  };
}

function parseVersion(value: unknown): VersionLayout {
  if (!isRecord(value)) throw invalidResponse();
  const {
    version_id, propuesta_id, numero, codigo_version, estado, es_activa, area_solicitada, area_obtenida,
    fecha_generacion,
  } = value;
  if (
    !isNonEmptyString(version_id) || !isNonEmptyString(propuesta_id) ||
    typeof numero !== 'number' || !Number.isInteger(numero) || numero < 1 ||
    !isNonEmptyString(codigo_version) ||
    (estado !== 'BORRADOR' && estado !== 'ACEPTADA' && estado !== 'OBSOLETA') ||
    typeof es_activa !== 'boolean' ||
    !isFiniteNumber(area_solicitada) || !isFiniteNumber(area_obtenida) || !isNonEmptyString(fecha_generacion)
  ) {
    throw invalidResponse();
  }
  return {
    version_id, propuesta_id, numero, codigo_version, estado, es_activa, area_solicitada, area_obtenida,
    geometria: parseGeometria(value.geometria), fecha_generacion,
  };
}

function parsePropuestaRegistro(value: unknown): Propuesta {
  if (!isRecord(value)) throw invalidResponse();
  const { propuesta_id, proyecto_id, estado, fecha_creacion } = value;
  if (
    !isNonEmptyString(propuesta_id) || !isNonEmptyString(proyecto_id) ||
    !isNonEmptyString(estado) || !isNonEmptyString(fecha_creacion)
  ) {
    throw invalidResponse();
  }
  return { propuesta_id, proyecto_id, estado, fecha_creacion };
}

function propuestaPath(proyectoId: string): string {
  return `${projectPath(proyectoId)}/propuesta`;
}

/** The proposal, its version history (newest first), the active version and what is pending. */
export async function getPropuesta(proyectoId: string): Promise<PropuestaResponse> {
  const body = okBody(await requestJson('GET', propuestaPath(proyectoId)));
  const { pendientes } = body;
  if (!Array.isArray(pendientes) || !pendientes.every((p) => typeof p === 'string')) {
    throw invalidResponse();
  }
  return {
    ok: true,
    propuesta: body.propuesta === null ? null : parsePropuestaRegistro(body.propuesta),
    versiones: parseArray(body.versiones, parseVersion),
    version_activa: body.version_activa === null ? null : parseVersion(body.version_activa),
    pendientes: pendientes as string[],
  };
}

export async function downloadArtemusExport(proyectoId: string, format: 'pdf' | 'dxf', versionId?: string): Promise<void> {
  const query = versionId === undefined ? '' : `?${new URLSearchParams({ version_id: versionId })}`;
  const response = await fetch(`${projectPath(proyectoId)}/exportar/${format}${query}`, { credentials: 'include' });
  if (!response.ok) throw responseError(await readJson(response), response.status);

  const disposition = response.headers.get('Content-Disposition') ?? '';
  const filename = /^attachment;\s*filename="([A-Za-z0-9_.-]+)"$/i.exec(disposition)?.[1];
  const expectedType = format === 'pdf' ? 'application/pdf' : 'application/dxf';
  if (!filename?.endsWith(`.${format}`) || response.headers.get('Content-Type') !== expectedType) {
    throw invalidResponse();
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/**
 * Generate the next version from the stored project data. Missing prerequisites
 * fail with HTTP 400 (`detalles.pendientes`); overoccupation with HTTP 422.
 */
export async function generatePropuesta(proyectoId: string): Promise<GenerarPropuestaResult> {
  return parseVersionResult(await requestJson('POST', `${propuestaPath(proyectoId)}/generar`));
}

function parseVersionResult(value: unknown): GenerarPropuestaResult {
  const body = okBody(value);
  if (typeof body.mensaje !== 'string') throw invalidResponse();
  return {
    ok: true,
    mensaje: body.mensaje,
    propuesta: parsePropuestaRegistro(body.propuesta),
    version: parseVersion(body.version),
    versiones: parseArray(body.versiones, parseVersion),
  };
}

// Editing, restoring and comparing versions (US-06)

function versionPath(proyectoId: string, versionId: string): string {
  return `${projectPath(proyectoId)}/versiones/${encodeURIComponent(versionId)}`;
}

export async function acceptVersionLayout(proyectoId: string, versionId: string, confirmado: boolean) {
  const body = okBody(await requestJson('POST', `${versionPath(proyectoId, versionId)}/aceptar`, { confirmado }));
  if (body.estado_proyecto !== 'ACEPTADA_PENDIENTE_REVISION') throw invalidResponse();
  return { ...parseVersionResult(body), estado_proyecto: body.estado_proyecto };
}

/** A new alternative layout (the next variant) as a new major version: v2.0, v3.0, … */
export async function regeneratePropuesta(proyectoId: string): Promise<GenerarPropuestaResult> {
  return parseVersionResult(await requestJson('POST', `${propuestaPath(proyectoId)}/regenerar`));
}

/**
 * Save manual moves and resizes of `versionId` as a new minor version (v1.1, …).
 * Collisions, rooms outside the plot and rooms without access fail with HTTP 422
 * and `detalles.conflictos` (read them with `conflictosDe`); nothing is stored.
 */
export async function editVersionLayout(
  proyectoId: string,
  versionId: string,
  espacios: EspacioEditado[],
): Promise<GenerarPropuestaResult> {
  return parseVersionResult(await requestJson('POST', `${versionPath(proyectoId, versionId)}/editar`, { espacios }));
}

/** Copy an earlier version as the new working draft, without touching the history. */
export async function restoreVersionLayout(proyectoId: string, versionId: string): Promise<GenerarPropuestaResult> {
  return parseVersionResult(await requestJson('POST', `${versionPath(proyectoId, versionId)}/restaurar`));
}

function parseNumeroONulo(value: unknown): number | null {
  if (value === null) return null;
  if (!isFiniteNumber(value)) throw invalidResponse();
  return value;
}

function parseResumenVersion(value: unknown): ComparacionVersiones['version_1'] {
  if (!isRecord(value)) throw invalidResponse();
  const { version_id, codigo_version, area_obtenida } = value;
  if (!isNonEmptyString(version_id) || !isNonEmptyString(codigo_version) || !isFiniteNumber(area_obtenida)) {
    throw invalidResponse();
  }
  return { version_id, codigo_version, area_obtenida };
}

/** Room-by-room differences from version `v1` to version `v2`. */
export async function compareVersions(proyectoId: string, v1: string, v2: string): Promise<ComparacionVersiones> {
  const query = new URLSearchParams({ v1, v2 });
  const body = okBody(await requestJson('GET', `${propuestaPath(proyectoId)}/comparar?${query.toString()}`));
  const comparacion = body.comparacion;
  if (!isRecord(comparacion)) throw invalidResponse();
  const { diferencia_area_total, recintos_modificados, resumen } = comparacion;
  if (!isFiniteNumber(diferencia_area_total) || !isFiniteNumber(recintos_modificados) || typeof resumen !== 'string') {
    throw invalidResponse();
  }
  return {
    version_1: parseResumenVersion(comparacion.version_1),
    version_2: parseResumenVersion(comparacion.version_2),
    diferencia_area_total,
    recintos_modificados,
    resumen,
    cambios: parseArray(comparacion.cambios, (item) => {
      if (!isRecord(item)) throw invalidResponse();
      const { id, nombre, planta, delta_area } = item;
      if (!isNonEmptyString(id) || !isNonEmptyString(nombre) || !isPlanta(planta) || !isFiniteNumber(delta_area)) {
        throw invalidResponse();
      }
      return {
        id, nombre, planta, delta_area,
        area_v1: parseNumeroONulo(item.area_v1),
        area_v2: parseNumeroONulo(item.area_v2),
        desplazamiento_m: parseNumeroONulo(item.desplazamiento_m),
      };
    }),
  };
}

const TIPOS_CONFLICTO: readonly TipoConflicto[] = [
  'SOLAPE', 'FUERA_DE_LIMITES', 'DIMENSION_INVALIDA', 'SIN_ACCESO', 'SIN_ENTRADA', 'CIRCULACION_FIJA',
];

/** The spatial conflicts of a rejected edit (HTTP 422 `detalles.conflictos`), or []. */
export function conflictosDe(error: unknown): ConflictoEspacial[] {
  if (!(error instanceof ArtemusApiError) || !Array.isArray(error.detalles.conflictos)) return [];
  return error.detalles.conflictos.flatMap((item: unknown): ConflictoEspacial[] => {
    if (!isRecord(item) || typeof item.mensaje !== 'string') return [];
    const tipo = TIPOS_CONFLICTO.find((t) => t === item.tipo);
    if (!tipo) return [];
    const conflicto: ConflictoEspacial = { tipo, mensaje: item.mensaje };
    for (const campo of ['espacio_id', 'otro_espacio_id', 'nombre', 'otro_nombre'] as const) {
      const valor = item[campo];
      if (typeof valor === 'string') conflicto[campo] = valor;
    }
    return [conflicto];
  });
}


function parseRevision(value: unknown): RevisionTecnica {
  if (!isRecord(value) || !['APROBADO', 'REQUIERE_AJUSTES'].includes(String(value.decision)) ||
      !['revision_id', 'version_id', 'arquitecto_id', 'arquitecto_nombre', 'comentarios_tecnicos', 'fecha_revision'].every(k => typeof value[k] === 'string')) throw invalidResponse();
  return value as unknown as RevisionTecnica;
}

export async function getFichaAuditoria(projectId: string): Promise<FichaAuditoria> {
  const b = okBody(await requestJson('GET', `${projectPath(projectId)}/auditoria`));
  if (b.terreno !== null && (!isRecord(b.terreno) || !isFiniteNumber(b.terreno.area_construible))) throw invalidResponse();
  return {
    proyecto: parseProject(b.proyecto),
    terreno: b.terreno === null ? null : { ...parseTerreno(b.terreno), area_construible: (b.terreno as Record<string, number>).area_construible },
    espacios: parseArray(b.espacios, parseEspacio),
    preferencias: b.preferencias === null ? null : parsePreferencias(b.preferencias),
    propuesta: b.propuesta === null ? null : parsePropuestaRegistro(b.propuesta),
    version_aceptada: b.version_aceptada === null ? null : parseVersion(b.version_aceptada),
    revisiones: parseArray(b.revisiones, parseRevision),
  };
}

export async function submitRevision(projectId: string, input: { decision: RevisionTecnica['decision']; comentarios_tecnicos: string; version_id: string }): Promise<RevisionTecnica> {
  return parseRevision(okBody(await requestJson('POST', `${projectPath(projectId)}/revision`, input)).revision);
}

export async function listNotificaciones(): Promise<NotificacionArtemus[]> {
  const b = okBody(await requestJson('GET', '/api/notificaciones'));
  return parseArray(b.notificaciones, value => {
    if (!isRecord(value) || typeof value.leida !== 'boolean' ||
      !['notificacion_id', 'usuario_id', 'proyecto_id', 'mensaje', 'fecha_creacion'].every(k => typeof value[k] === 'string')) throw invalidResponse();
    return value as unknown as NotificacionArtemus;
  });
}

export async function markNotificationRead(id: string): Promise<void> {
  okBody(await requestJson('POST', `/api/notificaciones/${encodeURIComponent(id)}/leer`, {}));
}
