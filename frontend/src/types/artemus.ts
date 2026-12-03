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

// Conceptual 2D proposal (US-05). Lengths are meters; y = 0 is the street.

export type ElementoCategoria = 'RECINTO' | 'CIRCULACION' | 'ESCALERA';
export type EstadoVersion = 'BORRADOR' | 'ACEPTADA' | 'OBSOLETA';
export type OrigenVersion = 'GENERADA' | 'EDITADA';

export interface PropuestaElemento {
  elemento_id: string;
  categoria: ElementoCategoria;
  espacio_id: string | null;
  nombre: string;
  tipo: string;
  zona: EspacioZona | null;
  planta: number;
  x: number;
  y: number;
  ancho: number;
  alto: number;
  area_solicitada: number | null;
  area_obtenida: number;
}

export interface PropuestaVersionResumen {
  version_id: string;
  etiqueta: string;
  version_mayor: number;
  version_menor: number;
  estado: EstadoVersion;
  origen: OrigenVersion;
  fecha_generacion: string;
  area_solicitada: number;
  area_obtenida: number;
}

/** Requested vs obtained area for one required space. */
export interface PropuestaBalanceItem {
  espacio_id: string | null;
  tipo: string;
  zona: EspacioZona | null;
  cantidad: number;
  area_solicitada: number;
  area_obtenida: number;
  diferencia: number;
}

/** The plot as it was when the version was generated. */
export interface PropuestaTerreno {
  frente: number;
  fondo: number;
  retiro: number;
  ancho_construible: number;
  fondo_construible: number;
}

export interface PropuestaLayout extends PropuestaVersionResumen {
  proyecto_id: string;
  terreno: PropuestaTerreno;
  numero_plantas: number;
  factor_escala: number;
  area_circulacion: number;
  advertencia: string | null;
  elementos: PropuestaElemento[];
  balance: PropuestaBalanceItem[];
}

/** GET /api/proyectos/<id>/propuestas: pending prerequisites, versions and the latest layout. */
export interface PropuestasResponse {
  pendientes: Record<string, string>;
  versiones: PropuestaVersionResumen[];
  propuesta: PropuestaLayout | null;
}

/** POST /api/proyectos/<id>/propuestas. */
export interface GenerarPropuestaResult {
  propuesta: PropuestaLayout;
  versiones: PropuestaVersionResumen[];
}
