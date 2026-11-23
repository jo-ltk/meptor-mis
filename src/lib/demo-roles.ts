/**
 * Role preview: an administrator can switch the whole app to a fixed preview account of another role
 * (Better Auth impersonation) to show what that role sees. Works in live and demo mode.
 * Pure helpers, shared by the layout, the action and tests.
 */
import { ROLE_LABEL, type Role } from "@/lib/permissions"

/** The preview account used for each role (created on the first switch; nobody signs in to it with a password). */
export function demoRoleEmail(role: Role) {
  return `preview-${role}@example.com`
}

export function demoRoleName(role: Role) {
  return `Role preview – ${ROLE_LABEL[role]}`
}

/**
 * The role the "View as role" switcher should mark as current, or null when the switcher must be hidden.
 * Shown to an administrator on their own account, or to a preview session an administrator started.
 */
export function demoSwitcherRole(input: { role: Role; impersonatedBy: string | null }): Role | null {
  if (input.impersonatedBy) return input.role
  return input.role === "admin" ? "admin" : null
}
