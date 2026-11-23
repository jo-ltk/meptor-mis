/**
 * Demo role preview: in demo mode an administrator can switch the whole app to a demo account of another role
 * (Better Auth impersonation) to show what that role sees. Pure helpers, shared by the layout, the action and tests.
 */
import type { Role } from "@/lib/permissions"

/** The demo account used for each role (created by `pnpm demo:seed`, or on first switch). */
export function demoRoleEmail(role: Role) {
  return `demo-${role}@example.com`
}

export function demoRoleName(role: Role) {
  return `Demo ${role[0].toUpperCase()}${role.slice(1)} (DEMO)`
}

/**
 * The role the "Demo: view as" switcher should mark as current, or null when the switcher must be hidden.
 * Shown only in demo mode, to an administrator on their own account or to a session an administrator started.
 */
export function demoSwitcherRole(input: { dataMode: "live" | "demo"; role: Role; impersonatedBy: string | null }): Role | null {
  if (input.dataMode !== "demo") return null
  if (input.impersonatedBy) return input.role
  return input.role === "admin" ? "admin" : null
}
