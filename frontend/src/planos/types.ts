import type { Plan, PlanType, UnitSystem } from '../types/plan';

export type PlanAccess = 'owner' | 'edit' | 'read';
export type PlanPermissionLevel = 'read' | 'edit';
export type PlanSort = 'updated' | 'created' | 'name';
export type PlanFilterType = 'all' | PlanType;

export type PlanRecord = Plan & {
  access: PlanAccess;
  revision: number;
};

export interface PlanListOptions {
  search?: string;
  planType?: PlanFilterType;
  sort?: PlanSort;
}

export interface CreatePlanInput {
  name: string;
  planType: PlanType;
  units: UnitSystem;
  data?: Plan;
}

export interface SavePlanInput {
  revision: number;
  name?: string;
  units?: UnitSystem;
  pinned?: boolean;
  data?: Plan;
}

export interface PlanPermission {
  email: string;
  permission: PlanPermissionLevel;
}

export interface SavePlanPermissionInput {
  email: string;
  permission: PlanPermissionLevel | null;
}
