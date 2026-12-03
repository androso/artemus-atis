import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ArtemusApiError, getResumen } from '../api/artemusClient';
import { ResumenFicha } from '../components/ResumenPanel';
import type { ResumenProyecto } from '../types/artemus';

const resumenCompleto: ResumenProyecto = {
  proyecto: {
    proyecto_id: 'p-1',
    usuario_id: 'owner-1',
    nombre: 'Casa Ana',
    descripcion: 'Casa familiar',
    estado: 'BORRADOR',
    fecha_creacion: '2026-12-02T18:00:00+00:00',
    propietario_nombre: 'Ana Propietaria',
  },
  terreno: {
    terreno_id: 't-1',
    proyecto_id: 'p-1',
    frente: 10,
    fondo: 20,
    area_total: 200,
    orientacion: 'NORTE',
    retiro: 1,
    fecha_actualizacion: '2026-12-02T18:05:00+00:00',
    area_construible_planta: 144,
  },
  espacios: [
    {
      espacio_id: 'e-1', proyecto_id: 'p-1', tipo: 'Sala', zona: 'social',
      cantidad: 1, area_deseada: 18, es_personalizado: false, planta_preferida: 1,
    },
    {
      espacio_id: 'e-2', proyecto_id: 'p-1', tipo: 'Dormitorio Principal', zona: 'privada',
      cantidad: 1, area_deseada: 16, es_personalizado: false, planta_preferida: 2,
    },
  ],
  preferencias: {
    estilo: 'Contemporáneo',
    numero_plantas: 2,
    estacionamientos: 1,
    ampliacion: true,
    distribucion_niveles: { 'e-1': 1, 'e-2': 2 },
  },
  totales: {
    total_espacios: 2,
    area_solicitada: 34,
    area_construible_planta: 144,
    area_construible_total: 288,
    porcentaje_ocupacion: 11.81,
  },
  alertas: [
    { nivel: 'warning', seccion: 'espacios', mensaje: 'Agrega al menos un baño.' },
  ],
  listo_para_generar: false,
  enlaces_edicion: { terreno: 'terreno', espacios: 'espacios', preferencias: 'preferencias' },
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('consulta de resumen US-10', () => {
  it('carga y valida los datos consolidados del proyecto', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ok: true, ...resumenCompleto }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getResumen('p-1')).resolves.toEqual(resumenCompleto);
    expect(fetchMock).toHaveBeenCalledWith('/api/proyectos/p-1/resumen', {
      method: 'GET', credentials: 'include',
    });
  });

  it('rechaza alertas con un nivel o sección inválidos', async () => {
    const invalid = {
      ok: true,
      ...resumenCompleto,
      alertas: [{ nivel: 'info', seccion: 'espacios', mensaje: 'Aviso.' }],
    };
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(invalid)));

    await expect(getResumen('p-1')).rejects.toBeInstanceOf(ArtemusApiError);
  });
});

describe('ficha de requisitos US-10', () => {
  it('consolida terreno, preferencias, tabla, alerta y acceso a generación', () => {
    const markup = renderToStaticMarkup(
      <ResumenFicha resumen={resumenCompleto} canEdit onNavigate={() => undefined} />,
    );

    expect(markup).toContain('Faltan requisitos');
    expect(markup).toContain('Terreno');
    expect(markup).toContain('Preferencias');
    expect(markup).toContain('Construible por planta');
    expect(markup).toContain('Contemporáneo');
    expect(markup).toContain('Dormitorio Principal');
    expect(markup).toContain('Área solicitada');
    expect(markup).toContain('Agrega al menos un baño.');
    expect(markup.match(/Editar<\/button>/g)).toHaveLength(3);
    expect(markup).toContain('Ir a Generación 2D');
  });

  it('muestra estado listo y botones de consulta para vistas no editables', () => {
    const markup = renderToStaticMarkup(
      <ResumenFicha resumen={{ ...resumenCompleto, alertas: [], listo_para_generar: true }} canEdit={false} onNavigate={() => undefined} />,
    );

    expect(markup).toContain('Listo para generar 2D');
    expect(markup.match(/Consultar<\/button>/g)).toHaveLength(3);
    expect(markup).not.toContain('Editar</button>');
  });
});
