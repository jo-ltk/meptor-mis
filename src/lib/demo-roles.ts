/**
 * Role preview: an administrator can switch the whole app to a fixed preview account of another role
 * (Better Auth impersonation) to show what that role sees. Works in live and demo mode.
 * Pure helpers, shared by the layout, the action and tests.
 */
import { ROLE_LABEL, type Role } from "@/lib/permissions"

/**
 * The preview account used for each role in one organisation (created on the first switch; nobody signs in to it with a password).
 * It is a member of that organisation only, so the preview sees exactly that organisation's data with that role.
 */
export function demoRoleEmail(role: Role, organisationId: string) {
  return `preview-${role}-${organisationId}@example.com`
}

/** SQL LIKE pattern matching every preview account. Preview members are left out of team lists, assignees and licence seats. */
export const PREVIEW_EMAIL_LIKE = "preview-%@example.com"

export function isPreviewEmail(email: string) {
  return /^preview-.+@example\.com$/i.test(email)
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
