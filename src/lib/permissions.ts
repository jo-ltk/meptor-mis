/** Roles and permissions (client-safe). Server code must always check with `can()` – hiding UI is not security. */

export const ROLES = ["admin", "manager", "employee", "viewer"] as const
export type Role = (typeof ROLES)[number]

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Administrator",
  manager: "MIS Manager",
  employee: "Employee",
  viewer: "Viewer",
}

export const ROLE_DESCRIPTION: Record<Role, string> = {
  admin: "Full access: users, settings, audit logs, imports, archiving records and all reports.",
  manager: "Manages the BD pipeline, finance, imports, targets and MIS reports.",
  employee: "Works with assigned Business Development enquiries and work orders; no recruitment reports by default.",
  viewer: "Reads dashboards and reports, including Business Development. Cannot change records.",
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
  "bd:view",
  "bd:manage",
  "bd:assigned:write",
  "bd:finance",
  "bd:reopen",
  "bd:settings",
  "records:archive",
] as const
export type Permission = (typeof PERMISSIONS)[number]

const GRANTS: Record<Role, readonly Permission[]> = {
  admin: PERMISSIONS,
  manager: [
    "reports:view",
    "reports:export",
    "imports:manage",
    "targets:manage",
    "mappings:manage",
    "bd:view",
    "bd:manage",
    "bd:assigned:write",
    "bd:finance",
  ],
  employee: ["bd:view", "bd:assigned:write"],
  viewer: ["reports:view", "reports:export", "bd:view"],
}

export function isRole(v: unknown): v is Role {
  return typeof v === "string" && (ROLES as readonly string[]).includes(v)
}

export function can(role: string | null | undefined, permission: Permission): boolean {
  return isRole(role) && GRANTS[role].includes(permission)
}

/** The permissions a role holds (read-only view of the one grant table above, for the role reference on the team page). */
export function permissionsForRole(role: Role): readonly Permission[] {
  return GRANTS[role]
}
