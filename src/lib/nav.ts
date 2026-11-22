import type { Permission, Role } from "@/lib/permissions"

export type NavItem = { title: string; href: string; icon: string; permission: Permission; hideFor?: Role[] }
export type NavGroup = { label: string; items: NavItem[] }

export const NAV: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { title: "Dashboard", href: "/", icon: "layout-dashboard", permission: "reports:view" },
      { title: "Weekly MIS", href: "/weekly", icon: "calendar-days", permission: "reports:view" },
      { title: "Monthly MIS", href: "/monthly", icon: "chart-column", permission: "reports:view" },
    ],
  },
  {
    label: "Recruitment",
    items: [
      { title: "Candidate leads", href: "/candidates", icon: "users", permission: "reports:view" },
      { title: "Employer leads", href: "/employers", icon: "briefcase-business", permission: "reports:view" },
    ],
  },
  {
    label: "HR Services",
    items: [{ title: "Other HR services", href: "/hr-services", icon: "handshake", permission: "reports:view" }],
  },
  {
    label: "Business Development",
    items: [
      { title: "BD dashboard", href: "/business-development", icon: "briefcase-business", permission: "bd:view" },
      { title: "Companies", href: "/companies", icon: "building-2", permission: "bd:view" },
      { title: "Enquiries", href: "/enquiries", icon: "message-square-text", permission: "bd:view" },
      { title: "Quotations", href: "/quotations", icon: "file-text", permission: "bd:view" },
      { title: "Work orders", href: "/work", icon: "clipboard-check", permission: "bd:view" },
      { title: "Invoices", href: "/invoices", icon: "receipt", permission: "bd:view" },
      { title: "Payments", href: "/payments", icon: "wallet", permission: "bd:view", hideFor: ["employee"] },
    ],
  },
  {
    label: "Finance",
    items: [{ title: "Income and targets", href: "/income", icon: "wallet", permission: "reports:view" }],
  },
  {
    label: "Data",
    items: [
      { title: "Excel imports", href: "/imports", icon: "file-spreadsheet", permission: "imports:manage" },
      { title: "Import history", href: "/imports/history", icon: "history", permission: "reports:view" },
      { title: "Reports and exports", href: "/reports", icon: "file-down", permission: "reports:export" },
    ],
  },
  {
    label: "Administration",
    items: [
      { title: "User management", href: "/admin/users", icon: "shield", permission: "users:manage" },
      { title: "Settings", href: "/admin/settings", icon: "settings", permission: "settings:manage" },
      { title: "Audit logs", href: "/admin/audit", icon: "file-text", permission: "audit:view" },
      { title: "Archived records", href: "/admin/archived", icon: "archive", permission: "records:archive" },
    ],
  },
]

export function titleForPath(pathname: string): { group?: string; title: string } {
  let best: { group: string; item: NavItem } | null = null
  for (const g of NAV)
    for (const i of g.items)
      if (pathname === i.href || (i.href !== "/" && pathname.startsWith(i.href + "/")))
        if (!best || i.href.length > best.item.href.length) best = { group: g.label, item: i }
  return best ? { group: best.group, title: best.item.title } : { title: "Meptor MIS" }
}
