import type { ClientProfile } from "@/lib/client-profile"
import { can, type Permission, type Role } from "@/lib/permissions"

export type NavItem = {
  title: string
  href: string
  icon: string
  permission: Permission
  hideFor?: Role[]
  organisationPermission?: "org:view"
}
export type NavGroup = { label: string; items: NavItem[] }

export const NAV: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { title: "Dashboard", href: "/dashboard", icon: "layout-dashboard", permission: "reports:view" },
      { title: "Weekly MIS", href: "/dashboard/weekly", icon: "calendar-days", permission: "reports:view" },
      { title: "Monthly MIS", href: "/dashboard/monthly", icon: "chart-column", permission: "reports:view" },
    ],
  },
  {
    label: "Recruitment",
    items: [
      { title: "Candidate leads", href: "/dashboard/candidates", icon: "users", permission: "reports:view" },
      { title: "Employer leads", href: "/dashboard/employers", icon: "briefcase-business", permission: "reports:view" },
    ],
  },
  {
    label: "HR Services",
    items: [{ title: "Other HR services", href: "/dashboard/hr-services", icon: "handshake", permission: "reports:view" }],
  },
  {
    label: "Ads",
    items: [
      { title: "Meta Ads", href: "/dashboard/meta-ads", icon: "megaphone", permission: "reports:view" },
      { title: "Google Ads", href: "/dashboard/google-ads", icon: "target", permission: "reports:view" },
    ],
  },
  {
    label: "Business Development",
    items: [
      { title: "BD dashboard", href: "/dashboard/business-development", icon: "briefcase-business", permission: "bd:view" },
      { title: "Companies", href: "/dashboard/companies", icon: "building-2", permission: "bd:view" },
      { title: "Enquiries", href: "/dashboard/enquiries", icon: "message-square-text", permission: "bd:view" },
      { title: "Quotations", href: "/dashboard/quotations", icon: "file-text", permission: "bd:view" },
      { title: "Work orders", href: "/dashboard/work", icon: "clipboard-check", permission: "bd:view" },
      { title: "Invoices", href: "/dashboard/invoices", icon: "receipt", permission: "bd:view" },
      { title: "Payments", href: "/dashboard/payments", icon: "wallet", permission: "bd:view", hideFor: ["employee"] },
    ],
  },
  {
    label: "Finance",
    items: [{ title: "Income and targets", href: "/dashboard/income", icon: "wallet", permission: "reports:view" }],
  },
  {
    label: "Data",
    items: [
      { title: "Excel imports", href: "/dashboard/imports", icon: "file-spreadsheet", permission: "imports:manage" },
      { title: "Import history", href: "/dashboard/imports/history", icon: "history", permission: "reports:view" },
      { title: "Reports and exports", href: "/dashboard/reports", icon: "file-down", permission: "reports:export" },
    ],
  },
  {
    label: "Administration",
    items: [
      { title: "Organisation", href: "/dashboard/admin/organisation", icon: "building-2", permission: "reports:view", organisationPermission: "org:view" },
      { title: "User management", href: "/dashboard/admin/users", icon: "shield", permission: "users:manage" },
      { title: "Settings", href: "/dashboard/admin/settings", icon: "settings", permission: "settings:manage" },
      { title: "Audit logs", href: "/dashboard/admin/audit", icon: "file-text", permission: "audit:view" },
      { title: "Archived records", href: "/dashboard/admin/archived", icon: "archive", permission: "records:archive" },
      { title: "Backups", href: "/dashboard/admin/backups", icon: "database", permission: "settings:manage" },
    ],
  },
]

const ADMIN_GROUP = (): NavGroup => NAV.find((g) => g.label === "Administration")!

/**
 * Navigation of the recruitment-client profile (MEPTOR_CLIENT_PROFILE=recruitment): only the client modules + administration.
 * The BD modules and Follow-ups are left out of the menu only; their routes, code and records are untouched.
 */
export const RECRUITMENT_NAV: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { title: "Dashboard", href: "/dashboard", icon: "layout-dashboard", permission: "reports:view" },
      { title: "Weekly MIS", href: "/dashboard/weekly", icon: "calendar-days", permission: "reports:view" },
      { title: "Monthly MIS", href: "/dashboard/monthly", icon: "chart-column", permission: "reports:view" },
    ],
  },
  {
    label: "Leads",
    items: [
      { title: "Candidate Leads", href: "/dashboard/candidates", icon: "users", permission: "reports:view" },
      { title: "Employer Leads", href: "/dashboard/employers", icon: "briefcase-business", permission: "reports:view" },
      { title: "Other HR Services", href: "/dashboard/hr-services", icon: "handshake", permission: "reports:view" },
    ],
  },
  {
    label: "Income",
    items: [{ title: "Income Generation", href: "/dashboard/income", icon: "wallet", permission: "reports:view" }],
  },
  {
    label: "Ads",
    items: [
      { title: "Meta Ads", href: "/dashboard/meta-ads", icon: "megaphone", permission: "reports:view" },
      { title: "Google Ads", href: "/dashboard/google-ads", icon: "target", permission: "reports:view" },
    ],
  },
  {
    label: "Data",
    items: [
      { title: "Excel Imports", href: "/dashboard/imports", icon: "file-spreadsheet", permission: "imports:manage" },
      { title: "Import history", href: "/dashboard/imports/history", icon: "history", permission: "reports:view" },
      { title: "Reports and exports", href: "/dashboard/reports", icon: "file-down", permission: "reports:export" },
    ],
  },
  ADMIN_GROUP(),
]

export function navFor(profile: ClientProfile = "full"): NavGroup[] {
  return profile === "recruitment" ? RECRUITMENT_NAV : NAV
}

export type NavModule = "recruitment" | "business-development"

/** The two business modules, as the top navbar names them. */
export const MODULE_LABEL: Record<NavModule, string> = { recruitment: "Recruitment", "business-development": "Business Development" }

export type NavAction = NavItem & { module: NavModule; hint: string }

/**
 * "+ New" shortcuts in the top navbar: create-record pages and forms that are not sidebar entries. Each permission
 * matches what the target page or form requires on the server.
 */
export const NAV_ACTIONS: NavAction[] = [
  { module: "recruitment", title: "Candidate lead", hint: "Add one candidate by hand", href: "/dashboard/candidates/new", icon: "user-plus", permission: "imports:manage" },
  { module: "recruitment", title: "Employer lead", hint: "A company that wants to hire", href: "/dashboard/leads/new?type=employer", icon: "briefcase-business", permission: "imports:manage" },
  { module: "recruitment", title: "HR service enquiry", hint: "Payroll, compliance and other HR work", href: "/dashboard/leads/new?type=hr_service", icon: "handshake", permission: "imports:manage" },
  { module: "recruitment", title: "Upload Excel / CSV", hint: "Import a weekly lead sheet", href: "/dashboard/imports", icon: "file-spreadsheet", permission: "imports:manage" },
  { module: "business-development", title: "Company", hint: "Start a new client record", href: "/dashboard/companies#add-company", icon: "building-2", permission: "bd:manage" },
  { module: "business-development", title: "Enquiry", hint: "Open the company, then create the enquiry", href: "/dashboard/companies", icon: "message-square-text", permission: "bd:manage" },
  { module: "business-development", title: "Payment received", hint: "Record money against invoices", href: "/dashboard/payments/new", icon: "banknote", permission: "bd:finance" },
]

export type SearchTarget = { id: string; module: NavModule; title: string; icon: string; permission: Permission; path: string; params?: Record<string, string> }

/** Where the navbar search sends a query: list pages that already filter by `?q=`. */
export const SEARCH_TARGETS: SearchTarget[] = [
  { id: "candidates", module: "recruitment", title: "Candidate leads", icon: "users", permission: "reports:view", path: "/dashboard/candidates", params: { scope: "all" } },
  { id: "employers", module: "recruitment", title: "Employer leads", icon: "briefcase-business", permission: "reports:view", path: "/dashboard/employers", params: { scope: "all" } },
  { id: "hr-services", module: "recruitment", title: "HR service leads", icon: "handshake", permission: "reports:view", path: "/dashboard/hr-services", params: { scope: "all" } },
  { id: "companies", module: "business-development", title: "Companies", icon: "building-2", permission: "bd:view", path: "/dashboard/companies" },
  { id: "enquiries", module: "business-development", title: "Enquiries", icon: "message-square-text", permission: "bd:view", path: "/dashboard/enquiries" },
]

export function searchHref(target: SearchTarget, query: string): string {
  return `${target.path}?${new URLSearchParams({ ...target.params, q: query.trim() })}`
}

export function navItemVisible(item: Pick<NavItem, "permission" | "hideFor">, role: Role): boolean {
  return can(role, item.permission) && !item.hideFor?.includes(role)
}

export function actionsForRole(role: Role, profile: ClientProfile = "full"): NavAction[] {
  return NAV_ACTIONS.filter((a) => navItemVisible(a, role) && (profile !== "recruitment" || a.module === "recruitment"))
}

export function searchTargetsForRole(role: Role, profile: ClientProfile = "full"): SearchTarget[] {
  return SEARCH_TARGETS.filter((t) => navItemVisible(t, role) && (profile !== "recruitment" || t.module === "recruitment"))
}

const MODULE_OF_GROUP: Record<string, NavModule | "admin"> = { "Business Development": "business-development", Administration: "admin" }

/** Breadcrumb for the navbar: which module the page belongs to, the section, and whether this is a page inside it. */
export function locationForPath(pathname: string): { module: NavModule | "admin" | "account"; section: string; sectionHref: string; nested: boolean } | null {
  if (pathname.startsWith("/dashboard/account")) return { module: "account", section: "Account settings", sectionHref: "/dashboard/account/security", nested: false }
  let best: { group: string; item: NavItem } | null = null
  for (const g of NAV)
    for (const i of g.items)
      if (pathname === i.href || (i.href !== "/dashboard" && pathname.startsWith(i.href + "/")))
        if (!best || i.href.length > best.item.href.length) best = { group: g.label, item: i }
  if (!best) return null
  return { module: MODULE_OF_GROUP[best.group] ?? "recruitment", section: best.item.title, sectionHref: best.item.href, nested: pathname !== best.item.href }
}

export function titleForPath(pathname: string): { group?: string; title: string } {
  let best: { group: string; item: NavItem } | null = null
  for (const g of NAV)
    for (const i of g.items)
      if (pathname === i.href || (i.href !== "/dashboard" && pathname.startsWith(i.href + "/")))
        if (!best || i.href.length > best.item.href.length) best = { group: g.label, item: i }
  return best ? { group: best.group, title: best.item.title } : { title: "Meptor MIS" }
}
