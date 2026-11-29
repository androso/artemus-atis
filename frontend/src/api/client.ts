import { DEFAULT_LAYERS, type ExportOptions, type Plan, type PlanType, type UnitSystem } from '../types/plan';
import { uid } from '../utils/geometry';

const LOCAL_STORAGE_KEY = 'spaceplanner_plans_v1';

function readLocalPlans(): Plan[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalPlans(plans: Plan[]): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(plans));
  } catch {
    // Ignore storage quota errors
  }
}

function upsertLocalPlan(plan: Plan): void {
  const existing = readLocalPlans();
  const idx = existing.findIndex((p) => p.id === plan.id);
  if (idx >= 0) {
    existing[idx] = plan;
  } else {
    existing.unshift(plan);
  }
  writeLocalPlans(existing);
}

function removeLocalPlan(id: string): void {
  writeLocalPlans(readLocalPlans().filter((p) => p.id !== id));
}

export async function listPlans(params?: {
  search?: string;
  type?: string;
  sort?: string;
}): Promise<Plan[]> {
  try {
    const qs = new URLSearchParams();
    if (params?.search) qs.set('search', params.search);
    if (params?.type && params.type !== 'all') qs.set('type', params.type);
    if (params?.sort) qs.set('sort', params.sort);
    const query = qs.toString() ? `?${qs.toString()}` : '';
    const res = await fetch(`/api/plans${query}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const plans: Plan[] = body.plans ?? [];
    if (!params?.search && (!params?.type || params.type === 'all')) {
      writeLocalPlans(plans);
    }
    return plans;
  } catch {
    let local = readLocalPlans();
    if (params?.search) {
      const q = params.search.toLowerCase();
      local = local.filter((p) => p.name.toLowerCase().includes(q));
    }
    if (params?.type && params.type !== 'all') {
      local = local.filter((p) => p.planType === params.type);
    }
    return local;
  }
}

export async function getPlan(planId: string): Promise<Plan | null> {
  try {
    const res = await fetch(`/api/plans/${encodeURIComponent(planId)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const plan: Plan = await res.json();
    upsertLocalPlan(plan);
    return plan;
  } catch {
    return readLocalPlans().find((p) => p.id === planId) ?? null;
  }
}

export async function createPlan(input: {
  name: string;
  planType: PlanType;
  units: UnitSystem;
  data?: Partial<Plan>;
}): Promise<Plan> {
  try {
    const res = await fetch('/api/plans', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const plan: Plan = await res.json();
    upsertLocalPlan(plan);
    return plan;
  } catch {
    const now = new Date().toISOString();
    const floorId = uid();
    const fallback: Plan = {
      id: uid(),
      name: input.name.trim() || 'Mi primer plano',
      planType: input.planType,
      units: input.units,
      pinned: false,
      gridStepCm: 50,
      activeFloorId: floorId,
      layers: { ...DEFAULT_LAYERS },
      floors: [
        {
          id: floorId,
          name: 'Planta baja',
          elevationCm: 0,
          walls: [],
          rooms: [],
          openings: [],
          furniture: [],
          dimensions: [],
        },
      ],
      createdAt: now,
      updatedAt: now,
    };
    upsertLocalPlan(fallback);
    return fallback;
  }
}

export async function savePlan(plan: Plan): Promise<Plan> {
  const updatedLocal = { ...plan, updatedAt: new Date().toISOString() };
  upsertLocalPlan(updatedLocal);
  try {
    const res = await fetch(`/api/plans/${encodeURIComponent(plan.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(plan),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const saved: Plan = await res.json();
    upsertLocalPlan(saved);
    return saved;
  } catch {
    return updatedLocal;
  }
}

export async function duplicatePlan(planId: string): Promise<Plan | null> {
  try {
    const res = await fetch(`/api/plans/${encodeURIComponent(planId)}/duplicate`, {
      method: 'POST',
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const copy: Plan = await res.json();
    upsertLocalPlan(copy);
    return copy;
  } catch {
    const src = readLocalPlans().find((p) => p.id === planId);
    if (!src) return null;
    const now = new Date().toISOString();
    const copy: Plan = {
      ...JSON.parse(JSON.stringify(src)),
      id: uid(),
      name: `${src.name} (copia)`,
      pinned: false,
      createdAt: now,
      updatedAt: now,
    };
    upsertLocalPlan(copy);
    return copy;
  }
}

export async function deletePlan(planId: string): Promise<boolean> {
  removeLocalPlan(planId);
  try {
    const res = await fetch(`/api/plans/${encodeURIComponent(planId)}`, {
      method: 'DELETE',
    });
    return res.ok;
  } catch {
    return true;
  }
}

export async function requestBackendPdf(
  plan: Plan,
  options: ExportOptions
): Promise<Blob | null> {
  try {
    const res = await fetch('/api/export/pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan, options }),
    });
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}
