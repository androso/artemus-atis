import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ArtemusApiError, generatePropuesta, getPropuesta } from '../api/artemusClient';
import { PropuestaBalance, PropuestaPendientes } from '../components/PropuestaPanel';
import { formatArea } from '../espacios/validation';
import {
  crearTransformacion,
  espaciosDePlanta,
  etiquetaRecinto,
  formatDiferencia,
  plantasDe,
} from '../propuesta/layout';
import { geometria, propuestaRegistro, version, versionObsoleta } from './propuestaFixture';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('cliente de propuesta US-05', () => {
  it('consulta y genera con los endpoints del proyecto', async () => {
    const versiones = [version, versionObsoleta];
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({
        ok: true, propuesta: propuestaRegistro, versiones, version_activa: version, pendientes: [],
      }))
      .mockResolvedValueOnce(jsonResponse({
        ok: true, mensaje: 'Propuesta generada. Se creó la versión v2.0.', propuesta: propuestaRegistro, version, versiones,
      }, 201));
    vi.stubGlobal('fetch', fetchMock);

    const consulta = await getPropuesta('p-1');
    expect(consulta.version_activa?.codigo_version).toBe('v2.0');
    expect(consulta.versiones.map((v) => [v.codigo_version, v.estado, v.es_activa])).toEqual([
      ['v2.0', 'BORRADOR', true],
      ['v1.0', 'OBSOLETA', false],
    ]);
    expect(consulta.version_activa?.geometria).toEqual(geometria);
    await expect(generatePropuesta('p-1')).resolves.toMatchObject({ version: { version_id: 'v-2' } });

    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/proyectos/p-1/propuesta', {
      method: 'GET', credentials: 'include',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/proyectos/p-1/propuesta/generar', {
      method: 'POST', credentials: 'include',
    });
  });

  it('expone los pendientes y los datos de sobreocupación que devuelve el servidor', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({
        ok: false,
        error: 'Faltan requisitos obligatorios antes de generar la propuesta 2D.',
        detalles: { pendientes: ['Agregar al menos un baño.'] },
      }, 400))
      .mockResolvedValueOnce(jsonResponse({
        ok: false,
        error: 'Las áreas solicitadas superan el área construible.',
        detalles: { area_solicitada: 82, area_construible_total: 60, exceso_m2: 22 },
      }, 422)));

    const faltan = await generatePropuesta('p-1').catch((caught: unknown) => caught);
    const excede = await generatePropuesta('p-1').catch((caught: unknown) => caught);

    expect(faltan).toBeInstanceOf(ArtemusApiError);
    expect((faltan as ArtemusApiError).detalles).toEqual({ pendientes: ['Agregar al menos un baño.'] });
    expect((excede as ArtemusApiError).status).toBe(422);
    expect((excede as ArtemusApiError).detalles.exceso_m2).toBe(22);
  });

  it('rechaza una versión con geometría inválida', async () => {
    const invalida = {
      ...version,
      geometria: { ...geometria, espacios: [{ ...geometria.espacios[0], ancho: 0 }] },
    };
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ok: true, propuesta: propuestaRegistro, versiones: [invalida], version_activa: invalida, pendientes: [],
    })));

    await expect(getPropuesta('p-1')).rejects.toBeInstanceOf(ArtemusApiError);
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

  it('separa los espacios por planta y muestra todas las plantas', () => {
    expect(plantasDe(geometria)).toEqual([1, 2]);
    expect(plantasDe({ numero_plantas: 3 })).toEqual([1, 2, 3]);
    expect(espaciosDePlanta(geometria, 2).map((e) => e.nombre)).toEqual(['Dormitorio Principal']);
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
      <PropuestaPendientes pendientes={['Registrar el terreno del proyecto.']} />,
    );

    expect(markup).toContain('Registrar el terreno del proyecto.');
    expect(markup).toContain('role="alert"');
    expect(renderToStaticMarkup(<PropuestaPendientes pendientes={[]} />)).toBe('');
  });

  it('compara el área solicitada con la obtenida por recinto', () => {
    const markup = renderToStaticMarkup(<PropuestaBalance version={version} />);

    expect(markup).toContain('Balance dimensional (Solicitado vs. Obtenido)');
    expect(markup).toContain('Dormitorio Principal');
    expect(markup).toContain('Planta 2');
    expect(markup).toContain(formatArea(15.52));
    expect(markup).toContain(`−${formatArea(0.48)}`);
    expect(markup).toContain('balance-negative');
    expect(markup).toContain(formatArea(geometria.balance_areas.total_circulacion));
    expect(markup).toContain(formatArea(geometria.balance_areas.total_construida));
  });
});
