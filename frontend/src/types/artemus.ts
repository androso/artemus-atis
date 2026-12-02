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
