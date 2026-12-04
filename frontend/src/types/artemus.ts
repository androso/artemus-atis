export type ArtemusRole = 'PROPIETARIO' | 'ARQUITECTO';

export interface ArtemusUser {
  id: string;
  nombre_completo: string;
  correo: string;
  rol: ArtemusRole;
  creado_en?: string;
}

export interface AuthResponse {
  ok: boolean;
  token: string;
  usuario: ArtemusUser;
  redireccion?: string;
}

export interface ArtemusProject {
  id: string;
  usuario_id: string;
  nombre: string;
  descripcion: string;
  estado: string;
  creado_en: string;
  actualizado_en: string;
  propietario_nombre?: string;
}

export interface Terreno {
  id?: string;
  proyecto_id?: string;
  frente: number;
  fondo: number;
  area_total: number;
  orientacion: 'NORTE' | 'SUR' | 'ESTE' | 'OESTE';
  retiro: number;
  area_construible_planta?: number;
}

export interface EspacioCatalogoItem {
  tipo: string;
  zona: 'social' | 'privada' | 'servicio';
  area_minima: number;
  area_sugerida: number;
}

export interface EspacioRequerido {
  id: string;
  proyecto_id: string;
  tipo: string;
  zona: 'social' | 'privada' | 'servicio';
  cantidad: number;
  area_deseada: number;
  planta_asignada?: number | null;
}

interface OcupacionEspacios {
  area_solicitada_total: number;
  area_construible_total: number | null;
  advertencias: string[];
}

export interface EspaciosResponse {
  ok: boolean;
  espacios: EspacioRequerido[];
  catalogo: EspacioCatalogoItem[];
  ocupacion: OcupacionEspacios;
}

export interface CambioEspacioResponse {
  ok: boolean;
  mensaje: string;
  ocupacion: OcupacionEspacios;
}

export interface Preferencias {
  id?: string;
  proyecto_id?: string;
  estilo: string;
  numero_plantas: number;
  estacionamientos: number;
  ampliacion: boolean;
  distribucion_niveles: Record<string, number>;
}

export interface ResumenAlerta {
  nivel: 'warning' | 'error' | 'info' | string;
  seccion: 'terreno' | 'espacios' | 'preferencias' | 'propuesta' | string;
  mensaje: string;
}

export interface ResumenProyecto {
  terreno: Terreno | null;
  espacios: {
    lista: EspacioRequerido[];
    total_unidades: number;
    area_solicitada_total: number;
  };
  preferencias: Preferencias | null;
  alertas: ResumenAlerta[];
  requisitos_completos: boolean;
}

export interface GeometriaEspacio {
  id: string;
  espacio_requerido_id?: string | null;
  nombre: string;
  tipo: string;
  zona: string;
  planta: number;
  area_solicitada: number;
  es_circulacion: boolean;
  x: number;
  y: number;
  ancho: number;
  alto: number;
  area_obtenida: number;
}

export interface GeometriaPuerta {
  planta: number;
  x: number;
  y: number;
  ancho: number;
  orientacion: 'horizontal' | 'vertical';
  principal?: boolean;
}

export interface GeometriaVentana {
  planta: number;
  x: number;
  y: number;
  ancho: number;
  orientacion: 'horizontal' | 'vertical';
}

export interface BalanceAreaItem {
  id: string;
  nombre: string;
  zona: string;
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

export interface GeometriaLayout {
  terreno: {
    frente: number;
    fondo: number;
    retiro: number;
    orientacion: string;
    area_total: number;
    area_construible_planta: number;
    area_construible_total: number;
  };
  numero_plantas: number;
  variante: number;
  estilo: string;
  estacionamientos: number;
  ampliacion: boolean;
  espacios: GeometriaEspacio[];
  puertas: GeometriaPuerta[];
  ventanas: GeometriaVentana[];
  balance_areas?: BalanceAreas;
}

export interface VersionLayout {
  id: string;
  propuesta_id: string;
  codigo_version?: string;
  numero?: string;
  estado: string;
  es_activa?: boolean;
  geometria: GeometriaLayout;
  creado_en: string;
}

export interface PropuestaResponse {
  ok: boolean;
  propuesta: {
    id: string;
    proyecto_id: string;
    estado: string;
    version_activa_id?: string | null;
  } | null;
  versiones: VersionLayout[];
}

export interface ComparacionVersiones {
  ok: boolean;
  comparacion: {
    v1: string;
    v2: string;
    diferencia_area_obtenida?: number;
    cambios?: Array<{
      nombre: string;
      planta?: number;
      area_v1?: number;
      area_v2?: number;
      delta_area?: number;
      desplazamiento_m?: number;
    }>;
    resumen?: string;
  };
}

export interface ExportacionRegistro {
  id: string;
  proyecto_id: string;
  version_id: string;
  formato: 'PDF' | 'DXF';
  nombre_archivo: string;
  fecha_exportacion: string;
}

export interface RevisionTecnica {
  id: string;
  version_id: string;
  arquitecto_id: string;
  arquitecto_nombre?: string;
  decision: 'APROBADO' | 'REQUIERE_AJUSTES';
  comentarios_tecnicos: string;
  fecha_revision: string;
}

export interface FichaAuditoria {
  ok: boolean;
  ficha: {
    proyecto: ArtemusProject;
    terreno: Terreno | null;
    espacios: EspacioRequerido[];
    preferencias: Preferencias | null;
    propuesta: { id: string; proyecto_id: string; estado: string } | null;
    version_aceptada: VersionLayout | null;
    revisiones: RevisionTecnica[];
  };
}

export interface NotificacionArtemus {
  id: string;
  usuario_id: string;
  proyecto_id: string;
  mensaje: string;
  leida: boolean | number;
  fecha_creacion: string;
}

export interface ConflictoEspacial {
  tipo: string;
  mensaje: string;
  espacio_id?: string;
  espacios?: string[];
  planta?: number;
}

