import type { ArtemusProject, GeometriaEspacio, GeometriaLayout, VersionLayout } from '../types/artemus';

/** Shared US-05 test data: a two-floor layout as the API returns it. */

export const proyecto: ArtemusProject = {
  proyecto_id: 'p-1',
  usuario_id: 'u-1',
  nombre: 'Casa Ana',
  descripcion: '',
  estado: 'CON_PROPUESTA',
  fecha_creacion: '2026-12-01T10:00:00+00:00',
  propietario_nombre: 'Ana',
};

function espacio(
  id: string,
  nombre: string,
  zona: GeometriaEspacio['zona'],
  planta: number,
  x: number,
  y: number,
  ancho: number,
  alto: number,
  area_solicitada = ancho * alto,
): GeometriaEspacio {
  const es_circulacion = zona === 'circulacion';
  return {
    id,
    espacio_requerido_id: es_circulacion ? null : `e-${id}`,
    nombre,
    tipo: nombre,
    zona,
    planta,
    area_solicitada: es_circulacion ? 0 : area_solicitada,
    es_circulacion,
    x,
    y,
    ancho,
    alto,
    area_obtenida: ancho * alto,
  };
}

// Floor 1: Sala and Cocina side by side, a corridor along both; floor 2: a bedroom.
export const geometria: GeometriaLayout = {
  terreno: {
    frente: 10,
    fondo: 20,
    retiro: 1,
    orientacion: 'NORTE',
    area_total: 200,
    area_construible_planta: 144,
    area_construible_total: 288,
    origen_x: 1,
    origen_y: 1,
    ancho_construible: 8,
    fondo_construible: 18,
  },
  numero_plantas: 2,
  variante: 0,
  estilo: 'Moderno',
  estacionamientos: 1,
  ampliacion: true,
  zona_ampliacion: { planta: 1, x: 1, y: 12, ancho: 8, alto: 7, area: 56, etiqueta: 'Reserva Ampliación Futura' },
  estacionamientos_geom: [
    { planta: 1, x: 6.5, y: 7, ancho: 2.5, alto: 5, area_obtenida: 12.5, etiqueta: 'Estac. 1' },
  ],
  espacios: [
    espacio('r-sala-1', 'Sala', 'social', 1, 1, 1, 3, 4),
    espacio('r-cocina-1', 'Cocina', 'servicio', 1, 4, 1, 3, 4),
    espacio('pasillo-p1-1', 'Pasillo', 'circulacion', 1, 1, 5, 6, 1.2),
    espacio('r-dorm-1', 'Dormitorio Principal', 'privada', 2, 1, 1, 4, 3.88, 16),
  ],
  puertas: [
    { planta: 1, x: 1.5, y: 1, ancho: 1, orientacion: 'horizontal', principal: true, tipo: 'puerta' },
    { planta: 1, x: 2, y: 5, ancho: 0.9, orientacion: 'horizontal', principal: false, tipo: 'puerta' },
    { planta: 1, x: 4, y: 2, ancho: 0.9, orientacion: 'vertical', principal: false, tipo: 'puerta' },
  ],
  ventanas: [
    { planta: 1, x: 4.9, y: 1, ancho: 1.2, orientacion: 'horizontal' },
    { planta: 2, x: 1, y: 2, ancho: 1.2, orientacion: 'vertical' },
  ],
  factor_escala: 1,
  advertencias: [],
  balance_areas: {
    total_solicitada: 40,
    total_obtenida: 39.52,
    total_circulacion: 7.2,
    total_construida: 46.72,
    diferencia_total: -0.48,
    detalle: [
      { id: 'r-sala-1', nombre: 'Sala', zona: 'social', planta: 1, area_solicitada: 12, area_obtenida: 12, diferencia: 0 },
      { id: 'r-cocina-1', nombre: 'Cocina', zona: 'servicio', planta: 1, area_solicitada: 12, area_obtenida: 12, diferencia: 0 },
      {
        id: 'r-dorm-1', nombre: 'Dormitorio Principal', zona: 'privada', planta: 2,
        area_solicitada: 16, area_obtenida: 15.52, diferencia: -0.48,
      },
    ],
  },
};

export const version: VersionLayout = {
  version_id: 'v-2',
  propuesta_id: 'prop-1',
  numero: 2,
  codigo_version: 'v2.0',
  estado: 'BORRADOR',
  es_activa: true,
  area_solicitada: 40,
  area_obtenida: 39.52,
  geometria,
  fecha_generacion: '2026-12-02T20:00:00+00:00',
};

export const versionObsoleta: VersionLayout = {
  ...version,
  version_id: 'v-1',
  numero: 1,
  codigo_version: 'v1.0',
  estado: 'OBSOLETA',
  es_activa: false,
};

export const propuestaRegistro = {
  propuesta_id: 'prop-1',
  proyecto_id: 'p-1',
  estado: 'BORRADOR',
  fecha_creacion: '2026-12-01T20:00:00+00:00',
};
