export type ArtemusRole = 'PROPIETARIO' | 'ARQUITECTO';

export type AuthRedirect = '/propietario' | '/arquitecto';

export interface ArtemusUser {
  usuario_id: string;
  nombre_completo: string;
  correo: string;
  rol: ArtemusRole;
}

export interface AuthResponse {
  ok: true;
  usuario: ArtemusUser;
  redireccion: AuthRedirect;
}

export type AuthSession = Pick<AuthResponse, 'usuario' | 'redireccion'>;

export interface LoginInput {
  correo: string;
  contrasena: string;
}

export interface RegistrationInput extends LoginInput {
  nombre_completo: string;
  rol: ArtemusRole;
}

export interface ArtemusProject {
  proyecto_id: string;
  usuario_id: string;
  nombre: string;
  descripcion: string;
  estado: string;
  fecha_creacion: string;
  propietario_nombre: string;
}

export interface CreateProjectInput {
  nombre: string;
  descripcion: string;
}

export type Orientacion = 'NORTE' | 'SUR' | 'ESTE' | 'OESTE';

export interface TerrenoInput {
  frente: number;
  fondo: number;
  area_total: number;
  orientacion: Orientacion;
  retiro: number;
}

export interface Terreno extends TerrenoInput {
  terreno_id: string;
  proyecto_id: string;
  fecha_actualizacion: string;
  area_construible_planta: number;
}

/** GET /api/proyectos/<id>/terreno: the plot (or null) and the margin the server warns with. */
export interface TerrenoConsulta {
  terreno: Terreno | null;
  margen_consistencia: number;
}

export interface SaveTerrenoResult {
  terreno: Terreno;
  advertencia: string | null;
}

export type EspacioZona = 'social' | 'privada' | 'servicio';

export interface EspacioCatalogoItem {
  tipo: string;
  zona: EspacioZona;
  area_minima: number;
  area_sugerida: number;
}

export interface EspacioRequerido {
  espacio_id: string;
  proyecto_id: string;
  tipo: string;
  zona: EspacioZona;
  cantidad: number;
  area_deseada: number;
  es_personalizado: boolean;
  planta_preferida: number;
}

export interface EspaciosResponse {
  espacios: EspacioRequerido[];
  catalogo: EspacioCatalogoItem[];
  area_total_solicitada: number;
  area_maxima_construible: number | null;
  sobreocupacion: boolean;
  exceso_m2: number;
  advertencia: string | null;
}

export interface EspacioInput {
  tipo: string;
  zona: EspacioZona;
  cantidad: number;
  area_deseada: number;
  es_personalizado: boolean;
  planta_preferida: number;
}

export interface PreferenciasVivienda {
  estilo: string;
  numero_plantas: number;
  estacionamientos: number;
  ampliacion: boolean;
  distribucion_niveles: Record<string, number>;
}

export type PreferenciasViviendaInput = PreferenciasVivienda;

/** GET/PUT /api/proyectos/<id>/preferencias. */
export interface PreferenciasViviendaResponse {
  preferencias: PreferenciasVivienda | null;
  estilos: string[];
  espacios: EspacioRequerido[];
}

export type ResumenNivel = 'warning' | 'error';
export type ResumenSeccion = 'terreno' | 'espacios' | 'preferencias';

export interface ResumenAlerta {
  nivel: ResumenNivel;
  seccion: ResumenSeccion;
  mensaje: string;
}

export interface ResumenTotales {
  total_espacios: number;
  area_solicitada: number;
  area_construible_planta: number | null;
  area_construible_total: number | null;
  porcentaje_ocupacion: number | null;
}

export interface ResumenProyecto {
  proyecto: ArtemusProject;
  terreno: Terreno | null;
  espacios: EspacioRequerido[];
  preferencias: PreferenciasVivienda | null;
  totales: ResumenTotales;
  alertas: ResumenAlerta[];
  listo_para_generar: boolean;
  enlaces_edicion: {
    terreno: 'terreno';
    espacios: 'espacios';
    preferencias: 'preferencias';
  };
}

// Conceptual 2D proposal (US-05). Lengths are meters; y = 0 is the street.

export type EstadoVersion = 'BORRADOR' | 'ACEPTADA' | 'OBSOLETA';
export type ZonaGeometria = EspacioZona | 'circulacion';
export type OrientacionAbertura = 'horizontal' | 'vertical';

/** A room or a circulation piece (Pasillo, Vestíbulo, Escalera) placed on one floor. */
export interface GeometriaEspacio {
  id: string;
  espacio_requerido_id: string | null;
  nombre: string;
  tipo: string;
  zona: ZonaGeometria;
  planta: number;
  area_solicitada: number;
  es_circulacion: boolean;
  x: number;
  y: number;
  ancho: number;
  alto: number;
  area_obtenida: number;
}

/**
 * An opening on a shared wall; (x, y) is where it starts along that wall.
 * `puerta` is a door with a leaf; `paso` is an open passage between two
 * circulation pieces (hall, corridor, stairs).
 */
export interface GeometriaPuerta {
  planta: number;
  x: number;
  y: number;
  ancho: number;
  orientacion: OrientacionAbertura;
  principal: boolean;
  tipo: 'puerta' | 'paso';
}

/** A window on an outer wall; (x, y) is where it starts along that wall. */
export interface GeometriaVentana {
  planta: number;
  x: number;
  y: number;
  ancho: number;
  orientacion: OrientacionAbertura;
}

export interface GeometriaEstacionamiento {
  planta: number;
  x: number;
  y: number;
  ancho: number;
  alto: number;
  area_obtenida: number;
  etiqueta: string;
}

export interface GeometriaAmpliacion {
  planta: number;
  x: number;
  y: number;
  ancho: number;
  alto: number;
  area: number;
  etiqueta: string;
}

export interface BalanceAreaItem {
  id: string;
  nombre: string;
  zona: ZonaGeometria;
  planta: number;
  area_solicitada: number;
  area_obtenida: number;
  diferencia: number;
}

export interface BalanceAreas {
  total_solicitada: number;
  total_obtenida: number;
  total_circulacion: number;
  total_construida: number;
  diferencia_total: number;
  detalle: BalanceAreaItem[];
}

/** The plot as it was when the version was generated. */
export interface GeometriaTerreno {
  frente: number;
  fondo: number;
  retiro: number;
  orientacion: string | null;
  area_total: number;
  area_construible_planta: number;
  area_construible_total: number;
  origen_x: number;
  origen_y: number;
  ancho_construible: number;
  fondo_construible: number;
}

export interface GeometriaLayout {
  terreno: GeometriaTerreno;
  numero_plantas: number;
  variante: number;
  estilo: string | null;
  estacionamientos: number;
  ampliacion: boolean;
  zona_ampliacion: GeometriaAmpliacion | null;
  estacionamientos_geom: GeometriaEstacionamiento[];
  espacios: GeometriaEspacio[];
  puertas: GeometriaPuerta[];
  ventanas: GeometriaVentana[];
  factor_escala: number;
  advertencias: string[];
  balance_areas: BalanceAreas;
  /** US-06: saved from a manual edit of `version_origen` (e.g. "v1.0"). */
  editado_manualmente?: boolean;
  version_origen?: string;
  /** US-06: a copy of this earlier version, restored as the working draft. */
  restaurada_desde?: string;
}

/** A room moved or resized by hand (US-06): what `editVersionLayout` sends. */
export interface EspacioEditado {
  id: string;
  planta: number;
  x: number;
  y: number;
  ancho: number;
  alto: number;
}

export type TipoConflicto =
  | 'SOLAPE'
  | 'FUERA_DE_LIMITES'
  | 'DIMENSION_INVALIDA'
  | 'SIN_ACCESO'
  | 'SIN_ENTRADA'
  | 'CIRCULACION_FIJA';

/** Why an edited layout cannot be saved; `espacio_id` is the room to mark in red. */
export interface ConflictoEspacial {
  tipo: TipoConflicto;
  mensaje: string;
  espacio_id?: string;
  otro_espacio_id?: string;
  nombre?: string;
  otro_nombre?: string;
}

/** One room in a comparison; areas are null when the room is not in that version. */
export interface CambioRecinto {
  id: string;
  nombre: string;
  planta: number;
  area_v1: number | null;
  area_v2: number | null;
  delta_area: number;
  desplazamiento_m: number | null;
}

/** GET /api/proyectos/<id>/propuesta/comparar?v1=…&v2=… */
export interface ComparacionVersiones {
  version_1: { version_id: string; codigo_version: string; area_obtenida: number };
  version_2: { version_id: string; codigo_version: string; area_obtenida: number };
  diferencia_area_total: number;
  cambios: CambioRecinto[];
  recintos_modificados: number;
  resumen: string;
}

/** One immutable version of the proposal. Only `estado` ever changes. */
export interface VersionLayout {
  version_id: string;
  propuesta_id: string;
  numero: number;
  codigo_version: string;
  estado: EstadoVersion;
  es_activa: boolean;
  area_solicitada: number;
  area_obtenida: number;
  geometria: GeometriaLayout;
  fecha_generacion: string;
}

export interface Propuesta {
  propuesta_id: string;
  proyecto_id: string;
  estado: string;
  fecha_creacion: string;
}

/** GET /api/proyectos/<id>/propuesta. */
export interface PropuestaResponse {
  ok: boolean;
  propuesta: Propuesta | null;
  versiones: VersionLayout[];
  version_activa: VersionLayout | null;
  pendientes: string[];
}

/** POST …/propuesta/generar and …/regenerar, and POST …/versiones/<vid>/editar and …/restaurar. */
export interface GenerarPropuestaResult {
  ok: boolean;
  mensaje: string;
  propuesta: Propuesta;
  version: VersionLayout;
  versiones: VersionLayout[];
}


export interface RevisionTecnica {
  revision_id: string;
  version_id: string;
  arquitecto_id: string;
  arquitecto_nombre: string;
  decision: 'APROBADO' | 'REQUIERE_AJUSTES';
  comentarios_tecnicos: string;
  fecha_revision: string;
}

export interface FichaAuditoria {
  proyecto: ArtemusProject;
  terreno: (Terreno & { area_construible: number }) | null;
  espacios: EspacioRequerido[];
  preferencias: PreferenciasVivienda | null;
  propuesta: Propuesta | null;
  version_aceptada: VersionLayout | null;
  revisiones: RevisionTecnica[];
}

export interface NotificacionArtemus {
  notificacion_id: string;
  usuario_id: string;
  proyecto_id: string;
  mensaje: string;
  fecha_creacion: string;
  leida: boolean;
}
