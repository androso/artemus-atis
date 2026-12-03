import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getPlan, savePlan, type PlanRecord } from '../api/plansClient';
import { parsePlanRecord } from '../planos/importValidation';
import type { Floor, Plan, Point, UnitSystem, Wall, WallType } from '../types/plan';

export type PlanSaveStatus = 'loading' | 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';
type LoadState = 'loading' | 'ready' | 'failed';

interface OwnedDraft {
  accountId: string;
  planId: string;
  revision: number;
  plan: PlanRecord;
}

interface UsePlanStoreArgs {
  planId: string;
  accountId: string;
}

const MAX_HISTORY = 60;
const WALL_DEFAULTS: { thicknessCm: number; heightCm: number; wallType: WallType } = {
  thicknessCm: 15,
  heightCm: 280,
  wallType: 'concrete',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function draftStorageKey(accountId: string, planId: string): string {
  return `spaceplanner:owned-draft:v1:${encodeURIComponent(accountId)}:${encodeURIComponent(planId)}`;
}

function toPlan(record: PlanRecord): Plan {
  const { access: _access, revision: _revision, ...plan } = record;
  return plan;
}

function readOwnedDraft(accountId: string, planId: string): OwnedDraft | null {
  try {
    const raw = window.localStorage.getItem(draftStorageKey(accountId, planId));
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    const revision = isRecord(value) ? value.revision : null;
    if (
      !isRecord(value) || value.accountId !== accountId || value.planId !== planId ||
      typeof revision !== 'number' || !Number.isInteger(revision)
    ) {
      return null;
    }
    const plan = parsePlanRecord(value.plan);
    if (plan.id !== planId || plan.access !== 'owner' || plan.revision !== revision) return null;
    return { accountId, planId, revision, plan };
  } catch {
    return null;
  }
}

function writeOwnedDraft(accountId: string, record: PlanRecord, revision = record.revision): void {
  if (record.access !== 'owner') return;
  try {
    const draft: OwnedDraft = {
      accountId,
      planId: record.id,
      revision,
      plan: { ...record, revision },
    };
    window.localStorage.setItem(draftStorageKey(accountId, record.id), JSON.stringify(draft));
  } catch {
    // The in-memory draft remains usable if browser storage is unavailable.
  }
}

function removeOwnedDraft(accountId: string, planId: string): void {
  try {
    window.localStorage.removeItem(draftStorageKey(accountId, planId));
  } catch {
    // Ignore storage failures; the server copy is still authoritative.
  }
}

function isRevisionConflict(error: unknown): boolean {
  return isRecord(error) && error.status === 409;
}

function isNetworkFailure(error: unknown): boolean {
  return error instanceof TypeError;
}

function canScheduleAnotherSave(status: PlanSaveStatus): boolean {
  return status === 'dirty' || status === 'saving';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'No se pudieron guardar los cambios. El borrador local se conservó.';
}

function updatePayload(record: PlanRecord) {
  const { name, units } = record;
  return { revision: record.revision, name, units, data: toPlan(record) };
}

function newId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `plan-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function wallFloor(plan: Plan): Floor | null {
  return plan.floors.find((floor) => floor.id === plan.activeFloorId) ?? plan.floors[0] ?? null;
}

export function usePlanStore({ planId, accountId }: UsePlanStoreArgs) {
  const [record, setRecord] = useState<PlanRecord | null>(null);
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [saveStatus, setSaveStatus] = useState<PlanSaveStatus>('loading');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const recordRef = useRef<PlanRecord | null>(null);
  const statusRef = useRef<PlanSaveStatus>('loading');
  const historyRef = useRef<{ past: Plan[]; future: Plan[] }>({ past: [], future: [] });
  const sequenceRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const savingRef = useRef(false);
  const queuedRef = useRef(false);
  const saveWaitersRef = useRef<Array<() => void>>([]);
  const epochRef = useRef(0);
  const conflictBaseRevisionRef = useRef<number | null>(null);
  const remoteConflictRef = useRef<PlanRecord | null>(null);
  const flushRef = useRef<() => Promise<void>>(async () => {});

  const publishRecord = useCallback((next: PlanRecord | null) => {
    recordRef.current = next;
    setRecord(next);
  }, []);

  const publishStatus = useCallback((status: PlanSaveStatus, error: string | null = null) => {
    statusRef.current = status;
    setSaveStatus(status);
    setSaveError(error);
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const scheduleSave = useCallback((delayMs = 600) => {
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void flushRef.current();
    }, delayMs);
  }, [clearTimer]);

  const clearHistory = useCallback(() => {
    historyRef.current = { past: [], future: [] };
  }, []);

  const writeCurrentDraft = useCallback((next: PlanRecord) => {
    if (next.access === 'owner') {
      writeOwnedDraft(accountId, next, conflictBaseRevisionRef.current ?? next.revision);
    }
  }, [accountId]);

  const flush = useCallback(async () => {
    const current = recordRef.current;
    if (!current || current.access === 'read' || statusRef.current === 'conflict') return;
    if (savingRef.current) {
      queuedRef.current = true;
      await new Promise<void>((resolve) => saveWaitersRef.current.push(resolve));
      return;
    }

    const requestEpoch = epochRef.current;
    const requestSequence = sequenceRef.current;
    const snapshot = current;
    savingRef.current = true;
    publishStatus('saving');
    try {
      const saved = await savePlan(snapshot.id, updatePayload(snapshot));
      if (epochRef.current !== requestEpoch || recordRef.current?.id !== snapshot.id) return;
      const latest = recordRef.current;
      if (!latest) return;
      const hasNewerEdits = sequenceRef.current !== requestSequence;
      const next: PlanRecord = hasNewerEdits
        ? { ...saved, ...toPlan(latest), revision: saved.revision, access: saved.access }
        : saved;
      publishRecord(next);
      conflictBaseRevisionRef.current = null;
      remoteConflictRef.current = null;
      if (hasNewerEdits) {
        writeCurrentDraft(next);
        publishStatus('dirty');
        scheduleSave(600);
      } else {
        removeOwnedDraft(accountId, next.id);
        publishStatus('saved');
      }
    } catch (error: unknown) {
      if (epochRef.current !== requestEpoch || recordRef.current?.id !== snapshot.id) return;
      if (isRevisionConflict(error)) {
        conflictBaseRevisionRef.current = snapshot.revision;
        publishStatus('conflict', 'El plano cambió en el servidor. Recarga la versión actual o guarda tu borrador sobre esos cambios.');
      } else {
        publishStatus('error', errorMessage(error));
      }
      const latest = recordRef.current;
      if (latest?.access === 'owner') writeCurrentDraft(latest);
    } finally {
      savingRef.current = false;
      for (const resolve of saveWaitersRef.current.splice(0)) resolve();
      if (queuedRef.current) {
        queuedRef.current = false;
        if (canScheduleAnotherSave(statusRef.current)) scheduleSave(600);
      }
    }
  }, [accountId, publishRecord, publishStatus, scheduleSave, writeCurrentDraft]);

  flushRef.current = flush;

  const applyPlan = useCallback((nextPlan: Plan, recordHistory: boolean) => {
    const current = recordRef.current;
    if (!current || current.access === 'read') return;
    const nextPlanWithTimestamp: Plan = { ...nextPlan, updatedAt: new Date().toISOString() };
    if (recordHistory) {
      const history = historyRef.current;
      history.past = [...history.past.slice(-(MAX_HISTORY - 1)), toPlan(current)];
      history.future = [];
    }
    sequenceRef.current += 1;
    const next: PlanRecord = { ...current, ...nextPlanWithTimestamp };
    publishRecord(next);
    writeCurrentDraft(next);
    if (statusRef.current === 'conflict') return;
    publishStatus('dirty');
    scheduleSave(600);
  }, [publishRecord, publishStatus, scheduleSave, writeCurrentDraft]);

  useEffect(() => {
    let isActive = true;
    const requestEpoch = ++epochRef.current;
    clearTimer();
    savingRef.current = false;
    queuedRef.current = false;
    remoteConflictRef.current = null;
    conflictBaseRevisionRef.current = null;
    clearHistory();
    publishRecord(null);
    publishStatus('loading');
    setLoadError(null);
    setLoadState('loading');

    const localDraft = readOwnedDraft(accountId, planId);
    getPlan(planId)
      .then((serverRecord) => {
        if (!isActive || epochRef.current !== requestEpoch) return;
        if (serverRecord.access === 'owner' && localDraft) {
          const restored: PlanRecord = { ...serverRecord, ...localDraft.plan, access: 'owner' };
          publishRecord(restored);
          if (localDraft.revision === serverRecord.revision) {
            conflictBaseRevisionRef.current = null;
            setLoadState('ready');
            publishStatus('dirty');
            writeCurrentDraft(restored);
            scheduleSave(600);
            return;
          }
          conflictBaseRevisionRef.current = localDraft.revision;
          remoteConflictRef.current = serverRecord;
          setLoadState('ready');
          publishStatus('conflict', 'Este borrador se guardó frente a otra revisión del servidor. Elige qué versión conservar.');
          return;
        }
        clearHistory();
        publishRecord(serverRecord);
        setLoadState('ready');
        publishStatus('saved');
      })
      .catch((error: unknown) => {
        if (!isActive || epochRef.current !== requestEpoch) return;
        if (localDraft && isNetworkFailure(error)) {
          const fallback: PlanRecord = { ...localDraft.plan, access: 'owner', revision: localDraft.revision };
          publishRecord(fallback);
          setLoadState('ready');
          publishStatus('error', `No se pudo conectar con el servidor. El borrador local se conservó. ${errorMessage(error)}`);
          setLoadError(null);
          return;
        }
        setLoadError(errorMessage(error));
        setLoadState('failed');
        publishStatus('error', errorMessage(error));
      });

    return () => {
      isActive = false;
      clearTimer();
      epochRef.current += 1;
    };
  }, [accountId, planId]);

  useEffect(() => {
    const preserveDraft = () => {
      const current = recordRef.current;
      if (current?.access === 'owner' && statusRef.current !== 'saved') {
        writeCurrentDraft(current);
      }
    };
    window.addEventListener('pagehide', preserveDraft);
    return () => window.removeEventListener('pagehide', preserveDraft);
  }, [accountId, writeCurrentDraft]);

  const activeFloor = useMemo(() => record ? wallFloor(record) : null, [record]);
  const canWrite = record !== null && record.access !== 'read';
  const canUndo = historyRef.current.past.length > 0;
  const canRedo = historyRef.current.future.length > 0;

  const mutate = useCallback((updater: (plan: Plan) => Plan, recordHistory = true) => {
    const current = recordRef.current;
    if (!current || current.access === 'read') return;
    applyPlan(updater(toPlan(current)), recordHistory);
  }, [applyPlan]);

  const renamePlan = useCallback((name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    mutate((plan) => plan.name === trimmed ? plan : { ...plan, name: trimmed });
  }, [mutate]);

  const setUnits = useCallback((units: UnitSystem) => {
    mutate((plan) => plan.units === units ? plan : { ...plan, units });
  }, [mutate]);

  const selectFloor = useCallback((floorId: string) => {
    const current = recordRef.current;
    if (!current || current.activeFloorId === floorId || !current.floors.some(floor => floor.id === floorId)) return;
    // A reader can inspect any floor without mutating the shared document.
    if (current.access === 'read') {
      publishRecord({ ...current, activeFloorId: floorId });
      return;
    }
    mutate(plan => ({ ...plan, activeFloorId: floorId }), false);
  }, [mutate, publishRecord]);

  const addFloor = useCallback(() => {
    mutate((plan) => {
      const ordinal = plan.floors.length + 1;
      const floor: Floor = {
        id: newId(),
        name: `Planta ${ordinal}`,
        elevationCm: Math.max(0, ...plan.floors.map((item) => item.elevationCm)) + 280,
        walls: [],
        rooms: [],
        openings: [],
        furniture: [],
        dimensions: [],
      };
      return {
        ...plan,
        planType: 'project',
        activeFloorId: floor.id,
        floors: [...plan.floors, floor],
      };
    });
  }, [mutate]);

  const renameFloor = useCallback((floorId: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    mutate((plan) => {
      if (!plan.floors.some((floor) => floor.id === floorId)) return plan;
      return { ...plan, floors: plan.floors.map((floor) => floor.id === floorId ? { ...floor, name: trimmed } : floor) };
    });
  }, [mutate]);

  const addWallSegment = useCallback((a: Point, b: Point) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 10) return;
    const wall: Wall = { id: newId(), a, b, ...WALL_DEFAULTS };
    mutate((plan) => ({
      ...plan,
      floors: plan.floors.map((floor) => floor.id === plan.activeFloorId
        ? { ...floor, walls: [...floor.walls, wall] }
        : floor),
    }));
  }, [mutate]);

  const undo = useCallback(() => {
    const current = recordRef.current;
    const history = historyRef.current;
    if (!current || current.access === 'read') return;
    const previous = history.past.pop();
    if (!previous) return;
    history.future.unshift(toPlan(current));
    const activeFloorId = previous.floors.some((floor) => floor.id === current.activeFloorId)
      ? current.activeFloorId
      : previous.activeFloorId;
    applyPlan({ ...previous, activeFloorId }, false);
  }, [applyPlan]);

  const redo = useCallback(() => {
    const current = recordRef.current;
    const history = historyRef.current;
    const nextPlan = history.future.shift();
    if (!current || !nextPlan || current.access === 'read') return;
    history.past = [...history.past.slice(-(MAX_HISTORY - 1)), toPlan(current)];
    const activeFloorId = nextPlan.floors.some((floor) => floor.id === current.activeFloorId)
      ? current.activeFloorId
      : nextPlan.activeFloorId;
    applyPlan({ ...nextPlan, activeFloorId }, false);
  }, [applyPlan]);

  const retrySave = useCallback(() => {
    if (statusRef.current !== 'error') return;
    publishStatus('dirty');
    scheduleSave(0);
  }, [publishStatus, scheduleSave]);

  const flushNow = useCallback(async (): Promise<boolean> => {
    clearTimer();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (statusRef.current === 'saved') return true;
      if (statusRef.current === 'conflict' || statusRef.current === 'error' || statusRef.current === 'loading') return false;
      await flushRef.current();
    }
    return statusRef.current === 'saved';
  }, [clearTimer]);

  const reloadServerVersion = useCallback(async () => {
    const current = recordRef.current;
    if (!current) return;
    publishStatus('saving');
    try {
      const latest = await getPlan(current.id);
      clearHistory();
      conflictBaseRevisionRef.current = null;
      remoteConflictRef.current = null;
      publishRecord(latest);
      removeOwnedDraft(accountId, current.id);
      publishStatus('saved');
      setLoadError(null);
    } catch (error: unknown) {
      publishStatus('conflict', errorMessage(error));
    }
  }, [accountId, clearHistory, publishRecord, publishStatus]);

  const overwriteServerVersion = useCallback(async () => {
    const current = recordRef.current;
    if (!current || current.access === 'read') return;
    publishStatus('saving');
    try {
      const latest = await getPlan(current.id);
      const snapshot: PlanRecord = { ...latest, ...toPlan(current), access: latest.access, revision: latest.revision };
      const saved = await savePlan(current.id, updatePayload(snapshot));
      clearHistory();
      conflictBaseRevisionRef.current = null;
      remoteConflictRef.current = null;
      sequenceRef.current += 1;
      publishRecord(saved);
      removeOwnedDraft(accountId, saved.id);
      publishStatus('saved');
    } catch (error: unknown) {
      publishStatus(isRevisionConflict(error) ? 'conflict' : 'error', errorMessage(error));
      const latestDraft = recordRef.current;
      if (latestDraft?.access === 'owner') writeCurrentDraft(latestDraft);
    }
  }, [accountId, clearHistory, publishRecord, publishStatus, writeCurrentDraft]);

  return {
    plan: record,
    activeFloor,
    loadState,
    loadError,
    canWrite,
    saveStatus,
    saveError,
    canUndo,
    canRedo,
    renamePlan,
    setUnits,
    selectFloor,
    addFloor,
    renameFloor,
    addWallSegment,
    undo,
    redo,
    retrySave,
    reloadServerVersion,
    overwriteServerVersion,
    flushNow,
  };
}
