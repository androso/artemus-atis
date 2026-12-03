import { ArtemusApiError, requestJson } from './artemusClient';
import { PlanImportError, parsePlanRecord } from '../planos/importValidation';
import type {
  CreatePlanInput,
  PlanListOptions,
  PlanPermission,
  PlanRecord,
  SavePlanInput,
  SavePlanPermissionInput,
} from '../planos/types';

export type {
  CreatePlanInput,
  PlanAccess,
  PlanFilterType,
  PlanListOptions,
  PlanPermission,
  PlanPermissionLevel,
  PlanRecord,
  PlanSort,
  SavePlanInput,
  SavePlanPermissionInput,
} from '../planos/types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidResponse(detail?: string): ArtemusApiError {
  const message = detail ? `El servidor devolvió datos de planos inválidos: ${detail}` : 'El servidor devolvió una respuesta de planos inválida.';
  return new ArtemusApiError(message, 502);
}

function okEnvelope(value: unknown): Record<string, unknown> {
  if (!isRecord(value) || value.ok !== true) {
    throw invalidResponse();
  }
  return value;
}

function planPath(id: string): string {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) {
    throw new ArtemusApiError('El identificador del plano no es válido.', 400);
  }
  return `/api/plans/${encodeURIComponent(id)}`;
}

function parseRecord(value: unknown): PlanRecord {
  try {
    return parsePlanRecord(value);
  } catch (error: unknown) {
    if (error instanceof PlanImportError) {
      throw invalidResponse(error.message);
    }
    throw invalidResponse();
  }
}

function parsePlanEnvelope(value: unknown): PlanRecord {
  const envelope = okEnvelope(value);
  return parseRecord(envelope.plan);
}

function parsePermission(value: unknown): PlanPermission {
  if (!isRecord(value) || typeof value.email !== 'string' || value.email.trim().length === 0) {
    throw invalidResponse('la lista de permisos contiene una entrada inválida.');
  }
  if (value.permission !== 'read' && value.permission !== 'edit') {
    throw invalidResponse('el permiso debe ser read o edit.');
  }
  return { email: value.email, permission: value.permission };
}

function parsePermissionsEnvelope(value: unknown): PlanPermission[] {
  const envelope = okEnvelope(value);
  if (!Array.isArray(envelope.permissions)) {
    throw invalidResponse('permissions debe ser una lista.');
  }
  return envelope.permissions.map(parsePermission);
}

export async function listPlans(options: PlanListOptions = {}): Promise<PlanRecord[]> {
  const query = new URLSearchParams();
  if (options.search !== undefined) query.set('search', options.search);
  if (options.planType !== undefined) query.set('type', options.planType);
  if (options.sort !== undefined) query.set('sort', options.sort);
  const queryString = query.toString();
  const path = queryString.length > 0 ? `/api/plans?${queryString}` : '/api/plans';
  const envelope = okEnvelope(await requestJson('GET', path));
  if (!Array.isArray(envelope.plans)) {
    throw invalidResponse('plans debe ser una lista.');
  }
  return envelope.plans.map(parseRecord);
}

export async function getPlan(id: string): Promise<PlanRecord> {
  return parsePlanEnvelope(await requestJson('GET', planPath(id)));
}

export async function createPlan(input: CreatePlanInput): Promise<PlanRecord> {
  return parsePlanEnvelope(await requestJson('POST', '/api/plans', input));
}

export async function savePlan(id: string, input: SavePlanInput): Promise<PlanRecord> {
  return parsePlanEnvelope(await requestJson('PUT', planPath(id), input));
}

export async function duplicatePlan(id: string): Promise<PlanRecord> {
  return parsePlanEnvelope(await requestJson('POST', `${planPath(id)}/duplicate`));
}

export async function deletePlan(id: string): Promise<void> {
  okEnvelope(await requestJson('DELETE', planPath(id)));
}

export async function listPlanPermissions(id: string): Promise<PlanPermission[]> {
  return parsePermissionsEnvelope(await requestJson('GET', `${planPath(id)}/permissions`));
}

export async function savePlanPermission(
  id: string,
  input: SavePlanPermissionInput,
): Promise<PlanPermission[]> {
  return parsePermissionsEnvelope(await requestJson('PUT', `${planPath(id)}/permissions`, input));
}
