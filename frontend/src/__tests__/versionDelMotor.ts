import type { VersionLayout } from '../types/artemus';

/**
 * A two-floor version exactly as the backend engine generated it (variant 1,
 * mirrored, one parking bay). Regenerate it with generar_geometria_2d if the
 * engine output changes.
 */
export const versionDelMotor: VersionLayout = {
  "version_id": "v-motor",
  "propuesta_id": "prop-motor",
  "numero": 2,
  "codigo_version": "v2.0",
  "estado": "BORRADOR",
  "es_activa": true,
  "area_solicitada": 96.0,
  "area_obtenida": 96.0,
  "geometria": {
    "terreno": {
      "frente": 10.0,
      "fondo": 20.0,
      "retiro": 1.0,
      "orientacion": "NORTE",
      "area_total": 200.0,
      "area_construible_planta": 144.0,
      "area_construible_total": 288.0,
      "origen_x": 1.0,
      "origen_y": 1.0,
      "ancho_construible": 8.0,
      "fondo_construible": 18.0
    },
    "numero_plantas": 2,
    "variante": 1,
    "estilo": "Moderno",
    "estacionamientos": 1,
    "ampliacion": true,
    "zona_ampliacion": {
      "planta": 1,
      "x": 1.0,
      "y": 14.55,
      "ancho": 8.0,
      "alto": 4.45,
      "area": 35.6,
      "etiqueta": "Reserva Ampliación Futura"
    },
    "estacionamientos_geom": [
      {
        "planta": 1,
        "x": 5.3,
        "y": 1.0,
        "ancho": 2.5,
        "alto": 5.0,
        "area_obtenida": 12.5,
        "etiqueta": "Estac. 1"
      }
    ],
    "espacios": [
      {
        "id": "r-e1-1",
        "espacio_requerido_id": "e1",
        "nombre": "Sala",
        "tipo": "Sala",
        "zona": "social",
        "planta": 1,
        "area_solicitada": 18.0,
        "es_circulacion": false,
        "x": 3.97,
        "y": 6.0,
        "ancho": 3.83,
        "alto": 4.71,
        "area_obtenida": 18.04
      },
      {
        "id": "r-e2-1",
        "espacio_requerido_id": "e2",
        "nombre": "Comedor",
        "tipo": "Comedor",
        "zona": "social",
        "planta": 1,
        "area_solicitada": 14.0,
        "es_circulacion": false,
        "x": 1.0,
        "y": 6.0,
        "ancho": 2.97,
        "alto": 4.71,
        "area_obtenida": 13.99
      },
      {
        "id": "pasillo-p1-1",
        "espacio_requerido_id": null,
        "nombre": "Pasillo",
        "tipo": "Pasillo",
        "zona": "circulacion",
        "planta": 1,
        "area_solicitada": 0.0,
        "es_circulacion": true,
        "x": 1.0,
        "y": 10.71,
        "ancho": 6.8,
        "alto": 1.2,
        "area_obtenida": 8.16
      },
      {
        "id": "r-e3-1",
        "espacio_requerido_id": "e3",
        "nombre": "Cocina",
        "tipo": "Cocina",
        "zona": "servicio",
        "planta": 1,
        "area_solicitada": 11.0,
        "es_circulacion": false,
        "x": 3.64,
        "y": 11.91,
        "ancho": 4.16,
        "alto": 2.64,
        "area_obtenida": 10.98
      },
      {
        "id": "r-e5-1",
        "espacio_requerido_id": "e5",
        "nombre": "Lavandería",
        "tipo": "Lavandería",
        "zona": "servicio",
        "planta": 1,
        "area_solicitada": 3.0,
        "es_circulacion": false,
        "x": 2.51,
        "y": 11.91,
        "ancho": 1.13,
        "alto": 2.64,
        "area_obtenida": 2.98
      },
      {
        "id": "escalera-p1",
        "espacio_requerido_id": null,
        "nombre": "Escalera",
        "tipo": "Escalera",
        "zona": "circulacion",
        "planta": 1,
        "area_solicitada": 0.0,
        "es_circulacion": true,
        "x": 7.8,
        "y": 1.0,
        "ancho": 1.2,
        "alto": 3.0,
        "area_obtenida": 3.6
      },
      {
        "id": "vestibulo-p1",
        "espacio_requerido_id": null,
        "nombre": "Vestíbulo",
        "tipo": "Vestíbulo",
        "zona": "circulacion",
        "planta": 1,
        "area_solicitada": 0.0,
        "es_circulacion": true,
        "x": 7.8,
        "y": 4.0,
        "ancho": 1.2,
        "alto": 10.55,
        "area_obtenida": 12.66
      },
      {
        "id": "r-e4-1",
        "espacio_requerido_id": "e4",
        "nombre": "Baño Completo 1",
        "tipo": "Baño Completo",
        "zona": "servicio",
        "planta": 2,
        "area_solicitada": 5.0,
        "es_circulacion": false,
        "x": 5.88,
        "y": 1.0,
        "ancho": 1.92,
        "alto": 2.6,
        "area_obtenida": 4.99
      },
      {
        "id": "r-e4-2",
        "espacio_requerido_id": "e4",
        "nombre": "Baño Completo 2",
        "tipo": "Baño Completo",
        "zona": "servicio",
        "planta": 2,
        "area_solicitada": 5.0,
        "es_circulacion": false,
        "x": 3.95,
        "y": 1.0,
        "ancho": 1.93,
        "alto": 2.6,
        "area_obtenida": 5.02
      },
      {
        "id": "pasillo-p2-1",
        "espacio_requerido_id": null,
        "nombre": "Pasillo",
        "tipo": "Pasillo",
        "zona": "circulacion",
        "planta": 2,
        "area_solicitada": 0.0,
        "es_circulacion": true,
        "x": 1.0,
        "y": 3.6,
        "ancho": 6.8,
        "alto": 1.2,
        "area_obtenida": 8.16
      },
      {
        "id": "r-e6-1",
        "espacio_requerido_id": "e6",
        "nombre": "Dormitorio Principal",
        "tipo": "Dormitorio Principal",
        "zona": "privada",
        "planta": 2,
        "area_solicitada": 16.0,
        "es_circulacion": false,
        "x": 3.8,
        "y": 4.8,
        "ancho": 4.0,
        "alto": 4.0,
        "area_obtenida": 16.0
      },
      {
        "id": "pasillo-p2-2",
        "espacio_requerido_id": null,
        "nombre": "Pasillo",
        "tipo": "Pasillo",
        "zona": "circulacion",
        "planta": 2,
        "area_solicitada": 0.0,
        "es_circulacion": true,
        "x": 1.0,
        "y": 8.8,
        "ancho": 6.8,
        "alto": 1.2,
        "area_obtenida": 8.16
      },
      {
        "id": "r-e7-1",
        "espacio_requerido_id": "e7",
        "nombre": "Dormitorio Secundario 1",
        "tipo": "Dormitorio Secundario",
        "zona": "privada",
        "planta": 2,
        "area_solicitada": 12.0,
        "es_circulacion": false,
        "x": 4.4,
        "y": 10.0,
        "ancho": 3.4,
        "alto": 3.53,
        "area_obtenida": 12.0
      },
      {
        "id": "r-e7-2",
        "espacio_requerido_id": "e7",
        "nombre": "Dormitorio Secundario 2",
        "tipo": "Dormitorio Secundario",
        "zona": "privada",
        "planta": 2,
        "area_solicitada": 12.0,
        "es_circulacion": false,
        "x": 1.0,
        "y": 10.0,
        "ancho": 3.4,
        "alto": 3.53,
        "area_obtenida": 12.0
      },
      {
        "id": "escalera-p2",
        "espacio_requerido_id": null,
        "nombre": "Escalera",
        "tipo": "Escalera",
        "zona": "circulacion",
        "planta": 2,
        "area_solicitada": 0.0,
        "es_circulacion": true,
        "x": 7.8,
        "y": 1.0,
        "ancho": 1.2,
        "alto": 3.0,
        "area_obtenida": 3.6
      },
      {
        "id": "vestibulo-p2",
        "espacio_requerido_id": null,
        "nombre": "Vestíbulo",
        "tipo": "Vestíbulo",
        "zona": "circulacion",
        "planta": 2,
        "area_solicitada": 0.0,
        "es_circulacion": true,
        "x": 7.8,
        "y": 4.0,
        "ancho": 1.2,
        "alto": 9.53,
        "area_obtenida": 11.44
      }
    ],
    "puertas": [
      {
        "planta": 1,
        "x": 7.8,
        "y": 10.81,
        "ancho": 1.0,
        "orientacion": "vertical",
        "principal": false,
        "tipo": "paso"
      },
      {
        "planta": 1,
        "x": 7.9,
        "y": 4.0,
        "ancho": 1.0,
        "orientacion": "horizontal",
        "principal": false,
        "tipo": "paso"
      },
      {
        "planta": 1,
        "x": 7.8,
        "y": 7.91,
        "ancho": 0.9,
        "orientacion": "vertical",
        "principal": false,
        "tipo": "puerta"
      },
      {
        "planta": 1,
        "x": 2.04,
        "y": 10.71,
        "ancho": 0.9,
        "orientacion": "horizontal",
        "principal": false,
        "tipo": "puerta"
      },
      {
        "planta": 1,
        "x": 5.27,
        "y": 11.91,
        "ancho": 0.9,
        "orientacion": "horizontal",
        "principal": false,
        "tipo": "puerta"
      },
      {
        "planta": 1,
        "x": 2.62,
        "y": 11.91,
        "ancho": 0.9,
        "orientacion": "horizontal",
        "principal": false,
        "tipo": "puerta"
      },
      {
        "planta": 1,
        "x": 7.8,
        "y": 4.1,
        "ancho": 1.0,
        "orientacion": "vertical",
        "principal": true,
        "tipo": "puerta"
      },
      {
        "planta": 2,
        "x": 7.8,
        "y": 4.1,
        "ancho": 0.6,
        "orientacion": "vertical",
        "principal": false,
        "tipo": "paso"
      },
      {
        "planta": 2,
        "x": 7.8,
        "y": 8.9,
        "ancho": 1.0,
        "orientacion": "vertical",
        "principal": false,
        "tipo": "paso"
      },
      {
        "planta": 2,
        "x": 7.9,
        "y": 4.0,
        "ancho": 1.0,
        "orientacion": "horizontal",
        "principal": false,
        "tipo": "paso"
      },
      {
        "planta": 2,
        "x": 6.39,
        "y": 3.6,
        "ancho": 0.9,
        "orientacion": "horizontal",
        "principal": false,
        "tipo": "puerta"
      },
      {
        "planta": 2,
        "x": 4.46,
        "y": 3.6,
        "ancho": 0.9,
        "orientacion": "horizontal",
        "principal": false,
        "tipo": "puerta"
      },
      {
        "planta": 2,
        "x": 7.8,
        "y": 6.35,
        "ancho": 0.9,
        "orientacion": "vertical",
        "principal": false,
        "tipo": "puerta"
      },
      {
        "planta": 2,
        "x": 7.8,
        "y": 11.32,
        "ancho": 0.9,
        "orientacion": "vertical",
        "principal": false,
        "tipo": "puerta"
      },
      {
        "planta": 2,
        "x": 2.25,
        "y": 10.0,
        "ancho": 0.9,
        "orientacion": "horizontal",
        "principal": false,
        "tipo": "puerta"
      }
    ],
    "ventanas": [
      {
        "planta": 1,
        "x": 5.14,
        "y": 6.0,
        "ancho": 1.5,
        "orientacion": "horizontal"
      },
      {
        "planta": 1,
        "x": 1.74,
        "y": 6.0,
        "ancho": 1.49,
        "orientacion": "horizontal"
      },
      {
        "planta": 1,
        "x": 1.0,
        "y": 7.61,
        "ancho": 1.5,
        "orientacion": "vertical"
      },
      {
        "planta": 1,
        "x": 4.97,
        "y": 14.55,
        "ancho": 1.5,
        "orientacion": "horizontal"
      },
      {
        "planta": 1,
        "x": 2.79,
        "y": 14.55,
        "ancho": 0.56,
        "orientacion": "horizontal"
      },
      {
        "planta": 1,
        "x": 2.51,
        "y": 12.57,
        "ancho": 1.32,
        "orientacion": "vertical"
      },
      {
        "planta": 2,
        "x": 6.54,
        "y": 1.0,
        "ancho": 0.6,
        "orientacion": "horizontal"
      },
      {
        "planta": 2,
        "x": 4.62,
        "y": 1.0,
        "ancho": 0.6,
        "orientacion": "horizontal"
      },
      {
        "planta": 2,
        "x": 3.95,
        "y": 2.0,
        "ancho": 0.6,
        "orientacion": "vertical"
      },
      {
        "planta": 2,
        "x": 3.8,
        "y": 6.05,
        "ancho": 1.5,
        "orientacion": "vertical"
      },
      {
        "planta": 2,
        "x": 5.35,
        "y": 13.53,
        "ancho": 1.5,
        "orientacion": "horizontal"
      },
      {
        "planta": 2,
        "x": 1.95,
        "y": 13.53,
        "ancho": 1.5,
        "orientacion": "horizontal"
      },
      {
        "planta": 2,
        "x": 1.0,
        "y": 11.02,
        "ancho": 1.5,
        "orientacion": "vertical"
      }
    ],
    "factor_escala": 1.0,
    "advertencias": [],
    "balance_areas": {
      "total_solicitada": 96.0,
      "total_obtenida": 96.0,
      "total_circulacion": 55.78,
      "total_construida": 151.78,
      "diferencia_total": 0.0,
      "detalle": [
        {
          "id": "r-e1-1",
          "nombre": "Sala",
          "zona": "social",
          "planta": 1,
          "area_solicitada": 18.0,
          "area_obtenida": 18.04,
          "diferencia": 0.04
        },
        {
          "id": "r-e2-1",
          "nombre": "Comedor",
          "zona": "social",
          "planta": 1,
          "area_solicitada": 14.0,
          "area_obtenida": 13.99,
          "diferencia": -0.01
        },
        {
          "id": "r-e3-1",
          "nombre": "Cocina",
          "zona": "servicio",
          "planta": 1,
          "area_solicitada": 11.0,
          "area_obtenida": 10.98,
          "diferencia": -0.02
        },
        {
          "id": "r-e5-1",
          "nombre": "Lavandería",
          "zona": "servicio",
          "planta": 1,
          "area_solicitada": 3.0,
          "area_obtenida": 2.98,
          "diferencia": -0.02
        },
        {
          "id": "r-e4-1",
          "nombre": "Baño Completo 1",
          "zona": "servicio",
          "planta": 2,
          "area_solicitada": 5.0,
          "area_obtenida": 4.99,
          "diferencia": -0.01
        },
        {
          "id": "r-e4-2",
          "nombre": "Baño Completo 2",
          "zona": "servicio",
          "planta": 2,
          "area_solicitada": 5.0,
          "area_obtenida": 5.02,
          "diferencia": 0.02
        },
        {
          "id": "r-e6-1",
          "nombre": "Dormitorio Principal",
          "zona": "privada",
          "planta": 2,
          "area_solicitada": 16.0,
          "area_obtenida": 16.0,
          "diferencia": 0.0
        },
        {
          "id": "r-e7-1",
          "nombre": "Dormitorio Secundario 1",
          "zona": "privada",
          "planta": 2,
          "area_solicitada": 12.0,
          "area_obtenida": 12.0,
          "diferencia": 0.0
        },
        {
          "id": "r-e7-2",
          "nombre": "Dormitorio Secundario 2",
          "zona": "privada",
          "planta": 2,
          "area_solicitada": 12.0,
          "area_obtenida": 12.0,
          "diferencia": 0.0
        }
      ]
    }
  },
  "fecha_generacion": "2026-12-02T20:00:00+00:00"
};
