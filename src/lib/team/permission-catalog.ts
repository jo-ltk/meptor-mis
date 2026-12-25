/**
 * Plain-language view of the permissions that already exist in src/lib/permissions.ts, grouped for the role reference on the team
 * page. It adds no permission and grants nothing: the enforcement is `can()` / `requirePermission()` on the server.
 */
import { permissionsForRole, ROLES, type Permission, type Role } from "@/lib/permissions"

export type PermissionGroup = { title: string; note?: string; items: { permission: Permission; label: string }[] }

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    title: "Recruitment & reports",
    note: "Only when the Recruitment module is on for the organisation.",
    items: [
      { permission: "reports:view", label: "View dashboards and reports" },
      { permission: "reports:export", label: "Export reports" },
      { permission: "leads:view", label: "View candidates, employers and vacancies" },
      { permission: "leads:edit", label: "Add and update candidates, employers and vacancies" },
      { permission: "imports:manage", label: "Import and validate spreadsheets" },
      { permission: "targets:manage", label: "Set targets" },
      { permission: "mappings:manage", label: "Manage import mappings" },
    ],
  },
  {
    title: "Business Development",
    note: "Only when the Business Development module is on for the organisation.",
    items: [
      { permission: "bd:view", label: "View companies, enquiries, quotations and invoices" },
      { permission: "bd:assigned:write", label: "Update records assigned to them" },
      { permission: "bd:manage", label: "Manage enquiries, quotations and work orders" },
      { permission: "bd:finance", label: "Manage invoices and payments" },
      { permission: "bd:reopen", label: "Reopen closed records" },
      { permission: "bd:settings", label: "Change Business Development settings" },
    ],
  },
  {
    title: "Administration",
    items: [
      { permission: "users:manage", label: "Manage team members and roles" },
      { permission: "settings:manage", label: "Manage organisation settings, branding and modules" },
      { permission: "audit:view", label: "View the audit log" },
      { permission: "records:archive", label: "Archive records" },
    ],
  },
]

export function roleMatrix(): { role: Role; groups: { title: string; granted: string[] }[] }[] {
  return ROLES.map((role) => {
    const held = new Set<Permission>(permissionsForRole(role))
    return {
      role,
      groups: PERMISSION_GROUPS.map((g) => ({
        title: g.title,
        granted: g.items.filter((i) => held.has(i.permission)).map((i) => i.label),
      })),
    }
  })
}
