/** Roles and permissions (client-safe). Server code must always check with `can()` – hiding UI is not security. */

export const ROLES = ["admin", "manager", "viewer"] as const
export type Role = (typeof ROLES)[number]

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Administrator",
  manager: "MIS Manager",
  viewer: "Viewer",
}

export const ROLE_DESCRIPTION: Record<Role, string> = {
  admin: "Full access: users, settings, audit logs, imports and all reports.",
  manager: "Views all MIS data, uploads and confirms imports, manages targets and exports reports.",
  viewer: "Reads dashboards and reports and downloads permitted reports. Cannot import or change anything.",
}

export const PERMISSIONS = [
  "reports:view",
  "reports:export",
  "imports:manage",
  "targets:manage",
  "mappings:manage",
  "settings:manage",
  "users:manage",
  "audit:view",
] as const
export type Permission = (typeof PERMISSIONS)[number]

const GRANTS: Record<Role, readonly Permission[]> = {
  admin: PERMISSIONS,
  manager: ["reports:view", "reports:export", "imports:manage", "targets:manage", "mappings:manage"],
  viewer: ["reports:view", "reports:export"],
}

export function isRole(v: unknown): v is Role {
  return typeof v === "string" && (ROLES as readonly string[]).includes(v)
}

export function can(role: string | null | undefined, permission: Permission): boolean {
  return isRole(role) && GRANTS[role].includes(permission)
}
