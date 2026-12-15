export type RoleCode = 'ADMIN' | 'OPS' | 'PRODUCT' | 'SALES' | 'KTV' | 'VIEWER';
export type LegacyRoleCode = RoleCode | 'EDITOR';
export type PermissionAction = 'view' | 'create' | 'update' | 'delete' | 'export' | 'approve';
export type ModuleKey = string;

export type PermissionMatrix = Record<string, Record<string, boolean>>;

export interface RoleMetaInfo {
  code: string;
  labelVi: string;
  labelEn: string;
  shortVi: string;
  shortEn: string;
  descVi: string;
  descEn: string;
}

export interface ModuleDefinition {
  key: ModuleKey;
  group?: string;
  parent?: string;
  labelVi: string;
  labelEn: string;
  actions: PermissionAction[];
  noteVi?: string;
  actionLabelsVi?: Record<string, string>;
  actionLabelsEn?: Record<string, string>;
}

export interface PermissionGroupDefinition {
  id: string;
  labelVi: string;
  labelEn: string;
}

export interface ActionDefinition {
  key: PermissionAction;
  shortVi: string;
  shortEn: string;
  labelVi: string;
  labelEn: string;
}

export const ROLE_CODES: RoleCode[];
export const LEGACY_ROLE_ALIASES: Record<string, RoleCode>;
export const ROLE_META: Record<string, RoleMetaInfo>;
export const ACTIONS: ActionDefinition[];
export const PERMISSION_GROUPS: PermissionGroupDefinition[];
export const PARENT_MODULE_KEYS: string[];
export const MODULES: ModuleDefinition[];
export const ROLE_DEFAULT_PERMISSIONS: Record<RoleCode, PermissionMatrix>;

export function normalizeRole(role?: string | null): RoleCode;
export function isValidRoleInput(role?: string | null): boolean;
export function normalizeRawRoleInput(role?: string | null): LegacyRoleCode;
export function parsePermissionsOverride(raw: unknown): PermissionMatrix;
export function computeOverrideDelta(role: string, effectivePerms: PermissionMatrix): PermissionMatrix;
export function resolveUserPermissions(user?: {
  role?: string;
  permissions_json?: string;
  permissions_override?: PermissionMatrix;
} | null): PermissionMatrix;
export function hasPermission(
  user?: {
    role?: string;
    permissions_json?: string;
    permissions_override?: PermissionMatrix;
    permissions?: PermissionMatrix;
  } | null,
  module?: string,
  action?: PermissionAction | string
): boolean;
export function getVisibleModules(user?: any): string[];
export function getDefaultTabForUser(user?: any): string;
export function countPermissionOverrides(role: string, overrideRaw: unknown): {
  added: number;
  removed: number;
  total: number;
};
