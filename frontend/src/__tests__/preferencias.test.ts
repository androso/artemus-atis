import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArtemusApiError, getPreferenciasVivienda, savePreferenciasVivienda } from '../api/artemusClient';
import { validatePreferenciasForm, type PreferenciasDraft } from '../preferencias/validation';
import type { EspacioRequerido, PreferenciasViviendaInput } from '../types/artemus';

const styles = ['Moderno', 'Contemporáneo'];

const spaces: EspacioRequerido[] = [
  {
    espacio_id: 'space-1', proyecto_id: 'p-1', tipo: 'Sala', zona: 'social', cantidad: 1,
    area_deseada: 18, es_personalizado: false, planta_preferida: 3,
  },
  {
    espacio_id: 'space-2', proyecto_id: 'p-1', tipo: 'Dormitorio', zona: 'privada', cantidad: 1,
    area_deseada: 12, es_personalizado: false, planta_preferida: 2,
  },
];

const savedPreferences: PreferenciasViviendaInput = {
  estilo: 'Moderno',
  numero_plantas: 3,
  estacionamientos: 1,
  ampliacion: true,
  distribucion_niveles: { 'space-1': 3, 'space-2': 2 },
};

const preferencesResponse = {
  ok: true,
  preferencias: savedPreferences,
  estilos: styles,
  espacios: spaces,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function draft(overrides: Partial<PreferenciasDraft> = {}): PreferenciasDraft {
  return {
    estilo: 'Moderno',
    numeroPlantas: '3',
    estacionamientos: '1',
    ampliacion: true,
    distribucionNiveles: { 'space-1': '3', 'space-2': '2' },
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('preferencias de vivienda US-04', () => {
  it('requiere reasignar explícitamente cada espacio que quede fuera al reducir plantas, incluso a una planta', () => {
    const reducedToTwo = validatePreferenciasForm({
      draft: draft({ numeroPlantas: '2' }), estilos: styles, espacios: spaces,
    });
    const reducedToOne = validatePreferenciasForm({
      draft: draft({
        numeroPlantas: '1',
        distribucionNiveles: { 'space-1': '1', 'space-2': '2' },
      }),
      estilos: styles,
      espacios: spaces,
    });

    expect(reducedToTwo.input).toBeNull();
    expect(reducedToTwo.errors['distribucion_niveles.space-1']).toContain('Asigna');
    expect(reducedToOne.input).toBeNull();
    expect(reducedToOne.errors['distribucion_niveles.space-2']).toContain('Asigna');
  });

  it('creates a complete distribution only when every existing space has a valid plant assignment', () => {
    const result = validatePreferenciasForm({
      draft: draft({
        numeroPlantas: '2',
        distribucionNiveles: { 'space-1': '1', 'space-2': '2', removed: '1' },
      }),
      estilos: styles,
      espacios: spaces,
    });

    expect(result.errors).toEqual({});
    expect(result.input).toEqual({
      estilo: 'Moderno',
      numero_plantas: 2,
      estacionamientos: 1,
      ampliacion: true,
      distribucion_niveles: { 'space-1': 1, 'space-2': 2 },
    });
  });

  it('allows saving preferences before any spaces have been added', () => {
    const result = validatePreferenciasForm({ draft: draft(), estilos: styles, espacios: [] });

    expect(result.errors).toEqual({});
    expect(result.input).toEqual({
      estilo: 'Moderno',
      numero_plantas: 3,
      estacionamientos: 1,
      ampliacion: true,
      distribucion_niveles: {},
    });
  });

  it('enforces style, plant, and parking requirements', () => {
    const result = validatePreferenciasForm({
      draft: draft({ estilo: '', numeroPlantas: '4', estacionamientos: '11' }),
      estilos: styles,
      espacios: [],
    });

    expect(result.input).toBeNull();
    expect(result.errors.estilo).toBeDefined();
    expect(result.errors.numero_plantas).toBeDefined();
    expect(result.errors.estacionamientos).toBeDefined();
  });
});

describe('cliente de preferencias US-04', () => {
  it('loads the saved values and spaces from the project preferences endpoint', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(preferencesResponse));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getPreferenciasVivienda('p-1')).resolves.toMatchObject({
      preferencias: savedPreferences,
      estilos: styles,
      espacios: spaces,
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/proyectos/p-1/preferencias', {
      method: 'GET', credentials: 'include',
    });
  });

  it('saves every preference and the complete floor distribution with PUT', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(preferencesResponse));
    vi.stubGlobal('fetch', fetchMock);

    await savePreferenciasVivienda('p-1', savedPreferences);

    expect(fetchMock).toHaveBeenCalledWith('/api/proyectos/p-1/preferencias', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(savedPreferences),
    });
  });

  it('rejects a response whose distribution points above the configured floor count', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({
      ...preferencesResponse,
      preferencias: { ...savedPreferences, numero_plantas: 2 },
    })));

    await expect(getPreferenciasVivienda('p-1')).rejects.toBeInstanceOf(ArtemusApiError);
  });
});
