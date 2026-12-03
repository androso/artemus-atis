import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ArtemusApiError,
  generarPropuesta,
  getPropuestas,
  getPropuestaVersion,
} from '../api/artemusClient';
import { PropuestaBalance, PropuestaPendientes } from '../components/PropuestaPanel';
import { formatArea } from '../espacios/validation';
import {
  crearTransformacion,
  elementosDePlanta,
  etiquetaRecinto,
  formatDiferencia,
  plantasDe,
} from '../propuesta/layout';
import type { PropuestaLayout } from '../types/artemus';

const resumen = {
  version_id: 'v-1',
  etiqueta: 'v1.0',
  version_mayor: 1,
  version_menor: 0,
  estado: 'BORRADOR',
  origen: 'GENERADA',
  fecha_generacion: '2026-12-02T20:00:00+00:00',
  area_solicitada: 34,
  area_obtenida: 33.5,
} as const;

const propuesta: PropuestaLayout = {
  ...resumen,
  proyecto_id: 'p-1',
  terreno: { frente: 10, fondo: 20, retiro: 1, ancho_construible: 8, fondo_construible: 18 },
  numero_plantas: 2,
  factor_escala: 1,
  area_circulacion: 12.4,
  advertencia: null,
  elementos: [
    {
      elemento_id: 'el-1', categoria: 'RECINTO', espacio_id: 'e-1', nombre: 'Sala', tipo: 'Sala',
      zona: 'social', planta: 1, x: 2.2, y: 1, ancho: 4, alto: 4.5, area_solicitada: 18, area_obtenida: 18,
    },
    {
      elemento_id: 'el-2', categoria: 'CIRCULACION', espacio_id: null, nombre: 'Pasillo', tipo: 'Pasillo',
      zona: null, planta: 1, x: 2.2, y: 5.5, ancho: 6.8, alto: 1.2, area_solicitada: null, area_obtenida: 8.16,
    },
    {
      elemento_id: 'el-3', categoria: 'RECINTO', espacio_id: 'e-2', nombre: 'Dormitorio Principal',
      tipo: 'Dormitorio Principal', zona: 'privada', planta: 2, x: 2.2, y: 1, ancho: 4, alto: 3.88,
      area_solicitada: 16, area_obtenida: 15.5,
    },
  ],
  balance: [
    { espacio_id: 'e-1', tipo: 'Sala', zona: 'social', cantidad: 1, area_solicitada: 18, area_obtenida: 18, diferencia: 0 },
    {
      espacio_id: 'e-2', tipo: 'Dormitorio Principal', zona: 'privada', cantidad: 1,
      area_solicitada: 16, area_obtenida: 15.5, diferencia: -0.5,
    },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('cliente de propuestas US-05', () => {
  it('consulta, genera y lee una versión con los endpoints del proyecto', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ ok: true, pendientes: {}, versiones: [resumen], propuesta }))
      .mockResolvedValueOnce(jsonResponse({ ok: true, propuesta, versiones: [resumen] }, 201))
      .mockResolvedValueOnce(jsonResponse({ ok: true, propuesta }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getPropuestas('p-1')).resolves.toMatchObject({ pendientes: {}, propuesta: { etiqueta: 'v1.0' } });
    await expect(generarPropuesta('p-1')).resolves.toMatchObject({ versiones: [{ version_id: 'v-1' }] });
    await expect(getPropuestaVersion('p-1', 'v/1')).resolves.toMatchObject({ version_id: 'v-1' });

    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/proyectos/p-1/propuestas', {
      method: 'GET', credentials: 'include',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/proyectos/p-1/propuestas', {
      method: 'POST', credentials: 'include',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(3, '/api/proyectos/p-1/propuestas/v%2F1', {
      method: 'GET', credentials: 'include',
    });
  });

  it('expone los pendientes que devuelve el servidor al bloquear la generación', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ok: false,
      error: 'Faltan datos para generar la propuesta.',
      campos: { bano: 'Agregue al menos un baño.' },
    }, 400)));

    const error = await generarPropuesta('p-1').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ArtemusApiError);
    expect((error as ArtemusApiError).campos).toEqual({ bano: 'Agregue al menos un baño.' });
  });

  it('rechaza una propuesta con geometría inválida', async () => {
    const invalida = {
      ...propuesta,
      elementos: [{ ...propuesta.elementos[0], ancho: 0 }],
    };
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ok: true, propuesta: invalida })));

    await expect(getPropuestaVersion('p-1', 'v-1')).rejects.toBeInstanceOf(ArtemusApiError);
  });
});

describe('geometría del lienzo US-05', () => {
  it('ajusta el terreno al lienzo y pone la calle abajo', () => {
    const t = crearTransformacion({ frente: 10, fondo: 20 }, 420, 10);

    expect(t.escala).toBe(40);
    expect(t.ancho).toBe(420);
    expect(t.alto).toBe(820);
    // A 1 m square at the street corner sits at the bottom-left of the plot.
    expect(t.rect(0, 0, 1, 1)).toEqual({ x: 10, y: 10 + 19 * 40, w: 40, h: 40 });
  });

  it('limita la escala por el alto máximo en terrenos profundos', () => {
    const t = crearTransformacion({ frente: 10, fondo: 100 }, 420, 10, 520);

    expect(t.escala).toBe(5);
    expect(t.alto).toBe(520);
  });

  it('separa los elementos por planta', () => {
    expect(plantasDe(propuesta)).toEqual([1, 2]);
    expect(elementosDePlanta(propuesta, 2).map((e) => e.nombre)).toEqual(['Dormitorio Principal']);
  });

  it('elige una etiqueta que quepa en el recinto', () => {
    const medir = (texto: string, tamano: number) => texto.length * tamano * 0.6;

    expect(etiquetaRecinto('Sala', 18, { w: 160, h: 120 }, medir)).toEqual({
      lineas: ['Sala', `${formatArea(18)} m²`], tamano: 12,
    });
    expect(etiquetaRecinto('Dormitorio Secundario 2', 12, { w: 100, h: 80 }, medir)?.lineas).toEqual([
      'Dormitorio', 'Secundario 2', `${formatArea(12)} m²`,
    ]);
    const recortada = etiquetaRecinto('Dormitorio Principal', 16, { w: 70, h: 44 }, medir);
    expect(recortada?.lineas[0]).toMatch(/…$/);
    expect(etiquetaRecinto('Baño', 5, { w: 60, h: 18 }, medir)?.lineas).toEqual([`${formatArea(5)} m²`]);
    expect(etiquetaRecinto('Baño', 5, { w: 12, h: 12 }, medir)).toBeNull();
  });

  it('formatea la diferencia con signo', () => {
    expect(formatDiferencia(1.5)).toBe(`+${formatArea(1.5)}`);
    expect(formatDiferencia(-2.25)).toBe(`−${formatArea(2.25)}`);
    expect(formatDiferencia(0.001)).toBe('0');
  });
});

describe('panel de propuesta US-05', () => {
  it('lista los pendientes y no muestra nada si no hay', () => {
    const markup = renderToStaticMarkup(
      <PropuestaPendientes pendientes={{ terreno: 'Registre el terreno del proyecto.' }} />,
    );

    expect(markup).toContain('Registre el terreno del proyecto.');
    expect(markup).toContain('role="alert"');
    expect(renderToStaticMarkup(<PropuestaPendientes pendientes={{}} />)).toBe('');
  });

  it('compara el área solicitada con la obtenida', () => {
    const markup = renderToStaticMarkup(<PropuestaBalance propuesta={propuesta} />);

    expect(markup).toContain('Dormitorio Principal');
    expect(markup).toContain(formatArea(15.5));
    expect(markup).toContain(`−${formatArea(0.5)}`);
    expect(markup).toContain('balance-negative');
    expect(markup).toContain(formatArea(propuesta.area_circulacion));
  });
});
