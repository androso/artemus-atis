import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createPlan,
  deletePlan,
  duplicatePlan,
  getPlan,
  listPlanPermissions,
  listPlans,
  savePlan,
  savePlanPermission,
} from '../api/plansClient';
import { ArtemusApiError } from '../api/artemusClient';
import { MAX_PLAN_BACKUP_BYTES, PlanImportError, parseImportedPlan, parsePlanBackupText, parsePlanRecord, validatePlanBackupSize } from '../planos/importValidation';
import { DEFAULT_LAYERS, type Plan } from '../types/plan';
import type { PlanRecord } from '../api/plansClient';

const plan: Plan = {
  id: 'plan-1',
  name: 'Casa de Ana',
  planType: 'single',
  units: 'm',
  pinned: false,
  gridStepCm: 50,
  activeFloorId: 'floor-1',
  layers: { ...DEFAULT_LAYERS },
  floors: [
    {
      id: 'floor-1',
      name: 'Planta baja',
      elevationCm: 0,
      walls: [
        {
          id: 'wall-1',
          a: { x: 0, y: 0 },
          b: { x: 500, y: 0 },
          thicknessCm: 15,
          heightCm: 280,
          wallType: 'brick',
        },
      ],
      rooms: [
        {
          id: 'room-1',
          name: 'Sala',
          wallIds: ['wall-1'],
          polygon: [{ x: 0, y: 0 }, { x: 500, y: 0 }, { x: 500, y: 400 }, { x: 0, y: 400 }],
          areaCm2: 200_000,
          floorFinish: '#f5f0e6',
        },
      ],
      openings: [
        {
          id: 'door-1',
          kind: 'door',
          styleId: 'single-swing',
          wallId: 'wall-1',
          offsetCm: 250,
          widthCm: 90,
          heightCm: 210,
          sillHeightCm: 0,
          hinge: 'left',
          swing: 'inward',
          openAngle: 90,
        },
      ],
      furniture: [
        {
          id: 'furniture-1',
          catalogId: 'sofa-01',
          name: 'Sofá',
          category: 'Sala',
          x: 200,
          y: 250,
          rotation: 90,
          widthCm: 200,
          depthCm: 90,
          heightCm: 85,
          elevationCm: 0,
          finish: 'wood',
          label: 'Sofá principal',
          locked: false,
        },
      ],
      dimensions: [{ id: 'dimension-1', a: { x: 0, y: 0 }, b: { x: 500, y: 0 }, offsetCm: 25 }],
    },
  ],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-02T10:00:00.000Z',
};

const planRecord = {
  ...plan,
  access: 'owner',
  revision: 3,
} satisfies PlanRecord;

function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function stubFetch(response: Response) {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('plan backup validation', () => {
  it('parses an exported Plan and the JSON text form', () => {
    expect(parseImportedPlan(plan)).toEqual(plan);
    expect(parsePlanBackupText(JSON.stringify(plan))).toEqual(plan);
    expect(parsePlanRecord(planRecord)).toEqual(planRecord);
  });

  it('rejects invalid JSON and backups over the API size limit', () => {
    expect(() => parsePlanBackupText('{')).toThrow(PlanImportError);
    const oversized = `"${'x'.repeat(MAX_PLAN_BACKUP_BYTES)}"`;
    expect(() => parsePlanBackupText(oversized)).toThrow(/no puede superar/);
    expect(() => validatePlanBackupSize(MAX_PLAN_BACKUP_BYTES + 1)).toThrow(/no puede superar/);
  });

  it('rejects missing plan arrays, unknown units, and out-of-bounds values', () => {
    const missingFloors = { ...plan, floors: undefined };
    const unknownUnits = { ...plan, units: 'yards' };
    const tooFar = {
      ...plan,
      floors: [{ ...plan.floors[0], walls: [{ ...plan.floors[0].walls[0], a: { x: 1_000_001, y: 0 } }] }],
    };
    expect(() => parseImportedPlan(missingFloors)).toThrow(PlanImportError);
    expect(() => parseImportedPlan(unknownUnits)).toThrow(/unidad de medida desconocida/);
    expect(() => parseImportedPlan(tooFar)).toThrow(/floors\[0\].walls\[0\].a.x/);
  });

  it('rejects broken room/opening wall references and openings outside the wall', () => {
    const noWall = {
      ...plan,
      floors: [{ ...plan.floors[0], rooms: [{ ...plan.floors[0].rooms[0], wallIds: ['missing-wall'] }] }],
    };
    const openingNoWall = {
      ...plan,
      floors: [{ ...plan.floors[0], openings: [{ ...plan.floors[0].openings[0], wallId: 'missing-wall' }] }],
    };
    const openingTooWide = {
      ...plan,
      floors: [{ ...plan.floors[0], openings: [{ ...plan.floors[0].openings[0], offsetCm: 10 }] }],
    };
    expect(() => parseImportedPlan(noWall)).toThrow(/no existe en esta planta/);
    expect(() => parseImportedPlan(openingNoWall)).toThrow(/muro de la abertura no existe/);
    expect(() => parseImportedPlan(openingTooWide)).toThrow(/debe caber dentro de su muro/);
  });

  it('rejects identifiers reused between different geometry collections', () => {
    const duplicateId = {
      ...plan,
      floors: [{
        ...plan.floors[0],
        rooms: [{ ...plan.floors[0].rooms[0], id: 'wall-1' }],
      }],
    };
    expect(() => parseImportedPlan(duplicateId)).toThrow(/identificador ya se usa/);
  });

  it('rejects a missing active floor and invalid server access/revision', () => {
    expect(() => parseImportedPlan({ ...plan, activeFloorId: 'missing-floor' })).toThrow(/planta existente/);
    expect(() => parsePlanRecord({ ...plan, access: 'admin', revision: 1 })).toThrow(/access/);
    expect(() => parsePlanRecord({ ...plan, access: 'read', revision: 1.5 })).toThrow(/entero positivo/);
  });
});

describe('plans API client', () => {
  it('lists plans with the API query names and validates records', async () => {
    const fetchMock = stubFetch(jsonResponse({ ok: true, plans: [planRecord] }));
    await expect(listPlans({ search: 'Casa Ana', planType: 'project', sort: 'name' })).resolves.toEqual([planRecord]);
    expect(fetchMock).toHaveBeenCalledWith('/api/plans?search=Casa+Ana&type=project&sort=name', {
      method: 'GET',
      credentials: 'include',
    });
  });

  it('gets a plan and validates the route identifier', async () => {
    const fetchMock = stubFetch(jsonResponse({ ok: true, plan: planRecord }));
    await expect(getPlan('plan-1')).resolves.toEqual(planRecord);
    expect(fetchMock).toHaveBeenCalledWith('/api/plans/plan-1', {
      method: 'GET',
      credentials: 'include',
    });
    await expect(getPlan('plan/1')).rejects.toMatchObject({ status: 400 });
  });

  it('creates and saves with the supplied full Plan data', async () => {
    const fetchMock = stubFetch(jsonResponse({ ok: true, plan: planRecord }, 201));
    await expect(createPlan({ name: plan.name, planType: plan.planType, units: plan.units, data: plan })).resolves.toEqual(planRecord);
    expect(fetchMock).toHaveBeenCalledWith('/api/plans', expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      body: JSON.stringify({ name: plan.name, planType: plan.planType, units: plan.units, data: plan }),
    }));

    stubFetch(jsonResponse({ ok: true, plan: planRecord }));
    await expect(savePlan('plan-1', { revision: 2, pinned: true, data: plan })).resolves.toEqual(planRecord);
  });

  it('surfaces optimistic conflicts with backend status and details', async () => {
    stubFetch(jsonResponse({ ok: false, error: 'El plano tiene cambios más recientes.', detalles: { revision_actual: 4 } }, 409));
    await expect(savePlan('plan-1', { revision: 2 })).rejects.toMatchObject({
      name: 'ArtemusApiError',
      status: 409,
      message: 'El plano tiene cambios más recientes.',
      detalles: { revision_actual: 4 },
    });
  });

  it('duplicates and deletes plans using the expected methods', async () => {
    const duplicateFetch = stubFetch(jsonResponse({ ok: true, plan: { ...planRecord, id: 'plan-2' } }, 201));
    await expect(duplicatePlan('plan-1')).resolves.toMatchObject({ id: 'plan-2' });
    expect(duplicateFetch).toHaveBeenCalledWith('/api/plans/plan-1/duplicate', {
      method: 'POST',
      credentials: 'include',
    });

    const deleteFetch = stubFetch(jsonResponse({ ok: true }));
    await expect(deletePlan('plan-1')).resolves.toBeUndefined();
    expect(deleteFetch).toHaveBeenCalledWith('/api/plans/plan-1', {
      method: 'DELETE',
      credentials: 'include',
    });
  });

  it('lists and saves permissions, using null to revoke', async () => {
    const permissions = [{ email: 'edit@example.com', permission: 'edit' }];
    const listFetch = stubFetch(jsonResponse({ ok: true, permissions }));
    await expect(listPlanPermissions('plan-1')).resolves.toEqual(permissions);
    expect(listFetch).toHaveBeenCalledWith('/api/plans/plan-1/permissions', {
      method: 'GET',
      credentials: 'include',
    });

    const saveFetch = stubFetch(jsonResponse({ ok: true, permissions: [] }));
    await expect(savePlanPermission('plan-1', { email: 'edit@example.com', permission: null })).resolves.toEqual([]);
    expect(saveFetch).toHaveBeenCalledWith('/api/plans/plan-1/permissions', expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ email: 'edit@example.com', permission: null }),
    }));
  });

  it('rejects invalid response envelopes and keeps server errors in ArtemusApiError', async () => {
    stubFetch(jsonResponse({ ok: true, plans: [{ id: 'bad' }] }));
    await expect(listPlans()).rejects.toBeInstanceOf(ArtemusApiError);

    stubFetch(jsonResponse({ ok: false, error: 'No tienes permiso para modificar este plano.' }, 403));
    await expect(deletePlan('plan-1')).rejects.toMatchObject({
      status: 403,
      message: 'No tienes permiso para modificar este plano.',
    });
  });
});
