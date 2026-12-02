import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ArtemusApiError,
  createArtemusProject,
  deleteArtemusProject,
  getTerreno,
  listArtemusProjects,
  registerArtemus,
  saveTerreno,
} from '../api/artemusClient';
import {
  EMPTY_TERRENO_FORM,
  calcularAreaConstruible,
  isAreaInconsistent,
  parseMeasure,
  suggestedArea,
  validateTerrenoForm,
  type TerrenoFormValues,
} from '../terreno/validation';

const proyecto = {
  proyecto_id: 'p-1',
  usuario_id: 'owner-1',
  nombre: 'Casa Ana',
  descripcion: '',
  estado: 'BORRADOR',
  fecha_creacion: '2026-12-02T18:00:00+00:00',
  propietario_nombre: 'Ana Propietaria',
};

const terreno = {
  terreno_id: 't-1',
  proyecto_id: 'p-1',
  frente: 10,
  fondo: 20,
  area_total: 200,
  orientacion: 'NORTE',
  retiro: 1,
  fecha_actualizacion: '2026-12-02T18:05:00+00:00',
  area_construible_planta: 144,
};

const valid: TerrenoFormValues = { frente: '10', fondo: '20', area_total: '200', orientacion: 'NORTE', retiro: '1' };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function stubFetch(response: Response) {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('validación del terreno', () => {
  it('rechaza medidas vacías, no numéricas o no positivas y exige orientación (CA1, CA3)', () => {
    const { errors, input } = validateTerrenoForm({ ...EMPTY_TERRENO_FORM, frente: '0', fondo: 'abc' });
    expect(input).toBeNull();
    expect(errors).toEqual({
      frente: 'El frente debe estar entre 1 y 1 000 m.',
      fondo: 'Escribe el fondo en números.',
      area_total: 'Escribe el área total en números.',
      orientacion: 'Selecciona la orientación del frente.',
    });
  });

  it('rechaza medidas fuera del rango realista con los mismos mensajes que el servidor', () => {
    const { errors, input } = validateTerrenoForm({ ...valid, frente: '1000,01', fondo: '0,5', area_total: '1000001' });
    expect(input).toBeNull();
    expect(errors).toEqual({
      frente: 'El frente debe estar entre 1 y 1 000 m.',
      fondo: 'El fondo debe estar entre 1 y 1 000 m.',
      area_total: 'El área total debe estar entre 1 y 1 000 000 m².',
    });
    expect(validateTerrenoForm({ ...valid, frente: '1e-200' }).errors.frente).toBeDefined();
    expect(validateTerrenoForm({ ...valid, frente: '1', fondo: '1', area_total: '1', retiro: '0' }).input).not.toBeNull();
    expect(validateTerrenoForm({ ...valid, frente: '1000', fondo: '1000', area_total: '1000000' }).input).not.toBeNull();
  });

  it('acepta coma decimal y usa 1 m de retiro si se deja vacío', () => {
    expect(parseMeasure(' 10,5 ')).toBe(10.5);
    expect(validateTerrenoForm({ ...valid, frente: '10,5', retiro: '' }).input).toEqual({
      frente: 10.5, fondo: 20, area_total: 200, orientacion: 'NORTE', retiro: 1,
    });
  });

  it('rechaza un retiro negativo o que deja el terreno sin área construible', () => {
    expect(validateTerrenoForm({ ...valid, retiro: '-1' }).errors).toEqual({ retiro: 'El retiro no puede ser negativo.' });
    expect(validateTerrenoForm({ ...valid, retiro: '5' }).errors.retiro).toContain('menor que 5 m');
  });

  it('sugiere frente × fondo como área y calcula el área construible', () => {
    expect(suggestedArea({ frente: '12.5', fondo: '20' })).toBe('250');
    expect(suggestedArea({ frente: '', fondo: '20' })).toBe('');
    expect(calcularAreaConstruible(10, 20, 200, 1)).toBe(144);
    expect(calcularAreaConstruible(3, 20, 60, 2)).toBe(0);
  });

  it('reduce el área construible de un terreno irregular para que no supere su área total', () => {
    expect(calcularAreaConstruible(10, 20, 100, 1)).toBe(72); // 144 × 100 / 200
    expect(calcularAreaConstruible(10, 20, 250, 1)).toBe(144); // un área mayor no agranda el rectángulo
  });

  it('marca como inconsistente un área que se aleja más del margen del servidor (CA2)', () => {
    expect(isAreaInconsistent({ frente: 10, fondo: 20, area_total: 225 }, 0.15)).toBe(false);
    expect(isAreaInconsistent({ frente: 10, fondo: 20, area_total: 250 }, 0.15)).toBe(true);
    expect(isAreaInconsistent({ frente: 10, fondo: 20, area_total: 250 }, 0.3)).toBe(false);
  });
});

describe('cliente de proyectos y terreno', () => {
  it('lista y crea proyectos con la sesión de la cookie', async () => {
    const fetchMock = stubFetch(jsonResponse({ ok: true, proyectos: [proyecto] }));
    await expect(listArtemusProjects()).resolves.toEqual([proyecto]);
    expect(fetchMock).toHaveBeenCalledWith('/api/proyectos', { method: 'GET', credentials: 'include' });

    const createMock = stubFetch(jsonResponse({ ok: true, proyecto }, 201));
    await expect(createArtemusProject({ nombre: 'Casa Ana', descripcion: '' })).resolves.toEqual(proyecto);
    expect(createMock).toHaveBeenCalledWith('/api/proyectos', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ nombre: 'Casa Ana', descripcion: '' }),
    }));
  });

  it('guarda el terreno con PUT y devuelve la advertencia del servidor', async () => {
    const fetchMock = stubFetch(jsonResponse({ ok: true, terreno, advertencia: 'Terreno irregular.' }));
    const input = { frente: 10, fondo: 20, area_total: 200, orientacion: 'NORTE' as const, retiro: 1 };
    await expect(saveTerreno('p-1', input)).resolves.toEqual({ terreno, advertencia: 'Terreno irregular.' });
    expect(fetchMock).toHaveBeenCalledWith('/api/proyectos/p-1/terreno', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  });

  it('devuelve null si el proyecto aún no tiene terreno y elimina con DELETE', async () => {
    stubFetch(jsonResponse({ ok: true, terreno: null, margen_consistencia: 0.15 }));
    await expect(getTerreno('p-1')).resolves.toEqual({ terreno: null, margen_consistencia: 0.15 });

    const fetchMock = stubFetch(jsonResponse({ ok: true, eliminado: true }));
    await expect(deleteArtemusProject('p/1')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith('/api/proyectos/p%2F1', { method: 'DELETE', credentials: 'include' });
  });

  it('rechaza una respuesta de terreno con forma inválida', async () => {
    stubFetch(jsonResponse({ ok: true, terreno: { ...terreno, orientacion: 'NORESTE' }, margen_consistencia: 0.15 }));
    await expect(getTerreno('p-1')).rejects.toThrow('La respuesta del servidor no es válida.');
  });

  it('toma el margen de consistencia del servidor y rechaza uno ausente o inválido', async () => {
    stubFetch(jsonResponse({ ok: true, terreno, margen_consistencia: 0.3 }));
    await expect(getTerreno('p-1')).resolves.toEqual({ terreno, margen_consistencia: 0.3 });

    for (const margen of [undefined, '0.15', 1.5, -0.1]) {
      stubFetch(jsonResponse({ ok: true, terreno, margen_consistencia: margen }));
      await expect(getTerreno('p-1')).rejects.toThrow('La respuesta del servidor no es válida.');
    }
  });

  it('expone los errores por campo del servidor (campos)', async () => {
    stubFetch(jsonResponse({
      ok: false,
      error: 'Revise los datos del terreno.',
      campos: { frente: 'El frente debe ser mayor que 0.', otro: 42 },
    }, 400));
    const input = { frente: 0, fondo: 20, area_total: 200, orientacion: 'SUR' as const, retiro: 1 };
    const error = await saveTerreno('p-1', input).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ArtemusApiError);
    expect((error as ArtemusApiError).status).toBe(400);
    expect((error as ArtemusApiError).campos).toEqual({ frente: 'El frente debe ser mayor que 0.' });
  });

  it('también conserva campos en el registro, por ejemplo el correo duplicado', async () => {
    stubFetch(jsonResponse({
      ok: false,
      error: 'Ese correo ya está registrado.',
      campos: { correo: 'Ese correo ya está registrado.' },
    }, 400));
    const error = await registerArtemus({
      nombre_completo: 'Ana', correo: 'ana@example.com', contrasena: 'Artemus2026!', rol: 'PROPIETARIO',
    }).catch((reason: unknown) => reason);
    expect((error as ArtemusApiError).campos).toEqual({ correo: 'Ese correo ya está registrado.' });
  });
});
