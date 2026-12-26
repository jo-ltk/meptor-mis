import type { Role } from "@/lib/permissions"

/** The roles somebody can hold in an organisation. Free of database code: the browser uses them too. */
export const ORG_ROLES = ["owner", "admin", "manager", "employee", "recruiter", "viewer"] as const
export type OrgRole = (typeof ORG_ROLES)[number]

export const ORG_ROLE_LABEL: Record<OrgRole, string> = {
  owner: "Owner",
  admin: "Administrator",
  manager: "MIS Manager",
  employee: "Employee",
  recruiter: "Recruiter",
  viewer: "Viewer",
}

/**
 * The application role (permissions.ts) that an organisation role grants. There is no second permission table: an owner holds every
 * administrator permission, the other roles map one to one. Session lookup uses this so a person's permissions follow their ROLE IN
 * THE ACTIVE ORGANISATION, not a single platform-wide role.
 */
export function appRoleForOrgRole(role: OrgRole): Role {
  return role === "owner" ? "admin" : role
}

export function isOrgRole(value: unknown): value is OrgRole {
  return typeof value === "string" && (ORG_ROLES as readonly string[]).includes(value)
}
