// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { getCurrentSession } from '../api/artemusClient';
import { getPlan, savePlan, type PlanRecord } from '../api/plansClient';
import { DEFAULT_LAYERS } from '../types/plan';

vi.mock('../api/artemusClient', async importOriginal => ({
  ...await importOriginal<typeof import('../api/artemusClient')>(),
  getCurrentSession: vi.fn(),
}));
vi.mock('../api/plansClient', () => ({ getPlan: vi.fn(), savePlan: vi.fn() }));
vi.mock('../components/PlanosDashboard', () => ({ default: () => <div>Listado de planos</div> }));
vi.mock('../components/ProjectsPanel', () => ({ default: () => null }));
vi.mock('../components/Dashboard', () => ({ default: () => null }));

const floor = (id: string, name: string, elevationCm: number) => ({
  id, name, elevationCm, walls: [], rooms: [], openings: [], furniture: [], dimensions: [],
});
const plan: PlanRecord = {
  id: 'plan-1', name: 'Casa de dos plantas', planType: 'project', units: 'm',
  pinned: false, gridStepCm: 50, activeFloorId: 'floor-1', layers: { ...DEFAULT_LAYERS },
  floors: [floor('floor-1', 'Planta baja', 0), floor('floor-2', 'Planta 2', 280)],
  createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z', access: 'edit', revision: 3,
};

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.resetAllMocks();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.mocked(getCurrentSession).mockResolvedValue({
    usuario: { usuario_id: 'collaborator', nombre_completo: 'Colaborador', correo: 'test@example.com', rol: 'PROPIETARIO' },
    redireccion: '/propietario',
  });
  vi.mocked(getPlan).mockResolvedValue(plan);
  window.history.replaceState(null, '', '/propietario?plan=plan-1');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount() {
  await act(async () => root.render(<App />));
  await act(async () => {});
}

async function select(id: string, value: string) {
  const el = container.querySelector<HTMLSelectElement>('#' + id)!;
  expect(el).not.toBeNull();
  await act(async () => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function back() {
  await act(async () => {
    window.history.replaceState(null, '', '/propietario');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
}

describe('US-11 navegación segura de planos compartidos', () => {
  it('permite consultar otras plantas sin guardar cambios con permiso de lectura', async () => {
    vi.mocked(getPlan).mockResolvedValue({ ...plan, access: 'read' });
    await mount();
    await select('plan-floor-select', 'floor-2');
    expect(container.querySelector<HTMLSelectElement>('#plan-floor-select')?.value).toBe('floor-2');
    expect(container.querySelector('[aria-label="Vista previa de Planta 2"]')).not.toBeNull();
    await back();
    expect(savePlan).not.toHaveBeenCalled();
  });

  it('guarda los cambios de un colaborador al navegar hacia atrás antes del autoguardado', async () => {
    vi.mocked(savePlan).mockImplementation(async (_id, payload) => ({ ...plan, ...payload.data, units: payload.units!, revision: 4 }));
    await mount();
    await select('plan-units-select', 'cm');
    await back();
    expect(savePlan).toHaveBeenCalledWith('plan-1', expect.objectContaining({ revision: 3, units: 'cm' }));
    expect(container.querySelector('[aria-label="Editor de plano"]')).toBeNull();
    expect(container.textContent).toContain('Listado de planos');
  });

  it('conserva los cambios en el editor si falla el guardado y se cancela la salida', async () => {
    vi.mocked(savePlan).mockRejectedValue(new Error('Sin conexión'));
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    await mount();
    await select('plan-units-select', 'mm');
    await back();
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('se perderán'));
    expect(window.location.search).toBe('?plan=plan-1');
    expect(container.querySelector<HTMLSelectElement>('#plan-units-select')?.value).toBe('mm');
  });
});

describe('CAD editor permissions and durable operations', () => {
  it('does not expose editing tools or activate shortcuts for readers', async () => {
    vi.mocked(getPlan).mockResolvedValue({ ...plan, access: 'read' });
    await mount();
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' })));
    expect(container.querySelector('[aria-label="Herramientas de diseño"]')).toBeNull();
    expect(savePlan).not.toHaveBeenCalled();
  });
});
