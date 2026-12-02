import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  addEspacio,
  ArtemusApiError,
  deleteEspacio,
  listEspacios,
  updateEspacio,
} from '../api/artemusClient';
import { EspaciosSummary } from '../components/EspaciosPanel';
import {
  formatArea,
  validateEspacioForm,
  type EspacioSeleccion,
} from '../espacios/validation';
import type { EspacioInput, EspaciosResponse } from '../types/artemus';

const catalogSelection: EspacioSeleccion = {
  kind: 'catalogo',
  item: { tipo: 'Dormitorio Principal', zona: 'privada', area_minima: 9, area_sugerida: 16 },
};

function candidate(selection: EspacioSeleccion, areaDeseada: string, cantidad = '1') {
  return { selection, cantidad, areaDeseada, plantaPreferida: 1 };
}

const responseBase: EspaciosResponse = {
  espacios: [],
  catalogo: [],
  area_total_solicitada: 42.75,
  area_maxima_construible: null,
  sobreocupacion: false,
  exceso_m2: 0,
  advertencia: null,
};

const apiSpace = {
  espacio_id: 'space-1',
  proyecto_id: 'p-1',
  tipo: 'Dormitorio Principal',
  zona: 'privada',
  cantidad: 1,
  area_deseada: 16,
  es_personalizado: false,
  planta_preferida: 1,
};

const apiSpacesResponse = {
  ok: true,
  ...responseBase,
  espacios: [apiSpace],
};

const spaceInput: EspacioInput = {
  tipo: 'Rincón de lectura',
  zona: 'social',
  cantidad: 1,
  area_deseada: 3,
  es_personalizado: true,
  planta_preferida: 1,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('validación de espacios US-03', () => {
  it('aplica el área mínima oficial del catálogo', () => {
    const result = validateEspacioForm(candidate(catalogSelection, '8.99'));

    expect(result.input).toBeNull();
    expect(result.errors.area_deseada).toContain('9');
  });

  it('aplica heurísticas de área mínima a nombres personalizados', () => {
    const bedroom = validateEspacioForm(candidate({
      kind: 'personalizado',
      tipo: 'Dormitorio principal',
      zona: 'privada',
    }, '8.9'));
    const fullBathroom = validateEspacioForm(candidate({
      kind: 'personalizado',
      tipo: 'Baño completo',
      zona: 'servicio',
    }, '2.9'));

    expect(bedroom.errors.area_deseada).toContain('9');
    expect(fullBathroom.errors.area_deseada).toContain('3');
  });

  it('acepta coma decimal y rechaza cantidad fuera de rango o área mayor al límite', () => {
    const custom: EspacioSeleccion = { kind: 'personalizado', tipo: 'Rincón de lectura', zona: 'social' };
    const valid = validateEspacioForm(candidate(custom, '2,5', '2'));
    const invalidQuantity = validateEspacioForm(candidate(custom, '2,5', '11'));
    const invalidArea = validateEspacioForm(candidate(custom, '1000000.01'));

    expect(valid.input?.area_deseada).toBe(2.5);
    expect(valid.input?.es_personalizado).toBe(true);
    expect(invalidQuantity.errors.cantidad).toContain('1 y 10');
    expect(invalidArea.errors.area_deseada).toContain(formatArea(1_000_000));
  });
});

describe('cliente de espacios US-03', () => {
  it('consulta, agrega, actualiza y elimina usando los endpoints del proyecto', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(jsonResponse(apiSpacesResponse)));
    vi.stubGlobal('fetch', fetchMock);

    await expect(listEspacios('p-1')).resolves.toMatchObject({ espacios: [apiSpace] });
    await expect(addEspacio('p-1', spaceInput)).resolves.toMatchObject({ espacios: [apiSpace] });
    await expect(updateEspacio('p-1', 'space-1', spaceInput)).resolves.toMatchObject({ espacios: [apiSpace] });
    await expect(deleteEspacio('p-1', 'space/2')).resolves.toMatchObject({ espacios: [apiSpace] });

    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/proyectos/p-1/espacios', {
      method: 'GET', credentials: 'include',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/proyectos/p-1/espacios', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(spaceInput),
    });
    expect(fetchMock).toHaveBeenNthCalledWith(3, '/api/proyectos/p-1/espacios/space-1', {
      method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(spaceInput),
    });
    expect(fetchMock).toHaveBeenNthCalledWith(4, '/api/proyectos/p-1/espacios/space%2F2', {
      method: 'DELETE', credentials: 'include',
    });
  });

  it('rejects an invalid space response at the API boundary', async () => {
    const invalidResponse = {
      ...apiSpacesResponse,
      espacios: [{ ...apiSpace, zona: 'exterior' }],
    };
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(invalidResponse)));

    await expect(listEspacios('p-1')).rejects.toBeInstanceOf(ArtemusApiError);
  });
});

describe('resumen de capacidad US-03', () => {
  it('muestra capacidad pendiente si no hay terreno y el total solicitado', () => {
    const markup = renderToStaticMarkup(<EspaciosSummary response={responseBase} />);

    expect(markup).toContain('Capacidad pendiente');
    expect(markup).toContain(formatArea(responseBase.area_total_solicitada));
    expect(markup).toContain('Registra el terreno');
  });

  it('muestra área construible y exceso cuando hay sobreocupación', () => {
    const markup = renderToStaticMarkup(<EspaciosSummary response={{
      ...responseBase,
      area_maxima_construible: 120,
      sobreocupacion: true,
      exceso_m2: 12.5,
      advertencia: 'La solicitud excede la capacidad del terreno.',
    }} />);

    expect(markup).toContain(formatArea(120));
    expect(markup).toContain('La solicitud excede la capacidad del terreno.');
    expect(markup).toContain(`Exceso: ${formatArea(12.5)} m².`);
    expect(markup).toContain('role="alert"');
  });
});
