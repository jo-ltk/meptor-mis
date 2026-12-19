import type { ClientProfile } from "@/lib/client-profile"
import { can, type Permission, type Role } from "@/lib/permissions"
import { MODULE_IDS, MODULES, moduleForPath, partForHref, type ModuleId, type PartId } from "@/lib/modules/registry"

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
      { title: "Vacancies", href: "/dashboard/vacancies", icon: "briefcase-business", permission: "reports:view" },
      // Follow-ups lists recruitment leads, so it sits here. Its permission and route gating (BD part "bd-follow-ups") are unchanged.
      { title: "Follow-ups", href: "/dashboard/follow-ups", icon: "calendar-clock", permission: "bd:view" },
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
      {
        title: "Organisation",
        href: "/dashboard/admin/organisation",
        icon: "building-2",
        permission: "reports:view",
        organisationPermission: "org:view",
      },
      { title: "User management", href: "/dashboard/admin/users", icon: "shield", permission: "users:manage" },
      { title: "Settings", href: "/dashboard/admin/settings", icon: "settings", permission: "settings:manage" },
      { title: "Branding", href: "/dashboard/admin/settings/branding", icon: "palette", permission: "settings:manage" },
      { title: "Modules", href: "/dashboard/admin/settings/modules", icon: "blocks", permission: "settings:manage" },
      { title: "Integrations", href: "/dashboard/admin/integrations", icon: "plug", permission: "settings:manage" },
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
      { title: "Vacancies", href: "/dashboard/vacancies", icon: "briefcase-business", permission: "reports:view" },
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

/**
 * Modules an organisation has switched on (see src/lib/modules). `undefined` means "no organisation filter" (every module).
 * Module availability is a separate check from role permissions: an entry must pass both.
 */
export type EnabledModules = readonly ModuleId[] | undefined

/** Entries outside every module's routes (dashboard, MIS, imports, administration…) are shared and always offered. */
export function moduleAvailable(path: string, enabled: EnabledModules, disabledParts: readonly PartId[] = []): boolean {
  if (!enabled) return true
  const owner = moduleForPath(path)
  if (owner && !enabled.includes(owner)) return false
  const part = partForHref(path)
  return !part || !disabledParts.includes(part)
}

/**
 * `navFor` with the organisation's disabled modules and this environment's unavailable features (`unavailableNavHrefs()` in
 * src/lib/feature-availability.ts) removed; empty groups dropped. Same array as before when no filter is given.
 */
export function navFor(
  profile: ClientProfile = "full",
  enabled?: EnabledModules,
  disabledParts: readonly PartId[] = [],
  unavailable: readonly string[] = [],
): NavGroup[] {
  const base = profile === "recruitment" ? RECRUITMENT_NAV : NAV
  if (!enabled && unavailable.length === 0) return base
  return base
    .map((g) => ({ ...g, items: g.items.filter((i) => !unavailable.includes(i.href) && moduleAvailable(i.href, enabled, disabledParts)) }))
    .filter((g) => g.items.length > 0)
}

export type NavModule = ModuleId

/** Module names, as the top navbar shows them. */
export const MODULE_LABEL = Object.fromEntries(MODULE_IDS.map((id) => [id, MODULES[id].name])) as Record<NavModule, string>

/** Titles of the navigation entries that belong to a module (for the module settings page). */
export function navTitlesForModule(id: ModuleId): string[] {
  return NAV.flatMap((g) => g.items)
    .filter((i) => moduleForPath(i.href) === id)
    .map((i) => i.title)
}

export type NavAction = NavItem & { module: NavModule; hint: string }

/**
 * "+ New" shortcuts in the top navbar: create-record pages and forms that are not sidebar entries. Each permission
 * matches what the target page or form requires on the server.
 */
export const NAV_ACTIONS: NavAction[] = [
  {
    module: "recruitment",
    title: "Candidate lead",
    hint: "Add one candidate by hand",
    href: "/dashboard/candidates/new",
    icon: "user-plus",
    permission: "imports:manage",
  },
  {
    module: "recruitment",
    title: "Employer lead",
    hint: "A company that wants to hire",
    href: "/dashboard/leads/new?type=employer",
    icon: "briefcase-business",
    permission: "imports:manage",
  },
  {
    module: "hr-services",
    title: "HR service enquiry",
    hint: "Payroll, compliance and other HR work",
    href: "/dashboard/leads/new?type=hr_service",
    icon: "handshake",
    permission: "imports:manage",
  },
  {
    module: "recruitment",
    title: "Upload Excel / CSV",
    hint: "Import a weekly lead sheet",
    href: "/dashboard/imports",
    icon: "file-spreadsheet",
    permission: "imports:manage",
  },
  {
    module: "business-development",
    title: "Company",
    hint: "Start a new client record",
    href: "/dashboard/companies#add-company",
    icon: "building-2",
    permission: "bd:manage",
  },
  {
    module: "business-development",
    title: "Enquiry",
    hint: "Open the company, then create the enquiry",
    href: "/dashboard/companies",
    icon: "message-square-text",
    permission: "bd:manage",
  },
  {
    module: "business-development",
    title: "Payment received",
    hint: "Record money against invoices",
    href: "/dashboard/payments/new",
    icon: "banknote",
    permission: "bd:finance",
  },
]

export type SearchTarget = {
  id: string
  module: NavModule
  title: string
  icon: string
  permission: Permission
  path: string
  params?: Record<string, string>
}

/** Where the navbar search sends a query: list pages that already filter by `?q=`. */
export const SEARCH_TARGETS: SearchTarget[] = [
  {
    id: "candidates",
    module: "recruitment",
    title: "Candidate leads",
    icon: "users",
    permission: "reports:view",
    path: "/dashboard/candidates",
    params: { scope: "all" },
  },
  {
    id: "employers",
    module: "recruitment",
    title: "Employer leads",
    icon: "briefcase-business",
    permission: "reports:view",
    path: "/dashboard/employers",
    params: { scope: "all" },
  },
  {
    id: "hr-services",
    module: "hr-services",
    title: "HR service leads",
    icon: "handshake",
    permission: "reports:view",
    path: "/dashboard/hr-services",
    params: { scope: "all" },
  },
  {
    id: "companies",
    module: "business-development",
    title: "Companies",
    icon: "building-2",
    permission: "bd:view",
    path: "/dashboard/companies",
  },
  {
    id: "enquiries",
    module: "business-development",
    title: "Enquiries",
    icon: "message-square-text",
    permission: "bd:view",
    path: "/dashboard/enquiries",
  },
]

export function searchHref(target: SearchTarget, query: string): string {
  return `${target.path}?${new URLSearchParams({ ...target.params, q: query.trim() })}`
}

export function navItemVisible(item: Pick<NavItem, "permission" | "hideFor">, role: Role): boolean {
  return can(role, item.permission) && !item.hideFor?.includes(role)
}

const inProfile = (profile: ClientProfile, module: NavModule) => profile !== "recruitment" || module !== "business-development"

export function actionsForRole(
  role: Role,
  profile: ClientProfile = "full",
  enabled?: EnabledModules,
  disabledParts: readonly PartId[] = [],
): NavAction[] {
  return NAV_ACTIONS.filter(
    (a) =>
      navItemVisible(a, role) &&
      inProfile(profile, a.module) &&
      (!enabled || (enabled.includes(a.module) && moduleAvailable(a.href, enabled, disabledParts))),
  )
}

export function searchTargetsForRole(
  role: Role,
  profile: ClientProfile = "full",
  enabled?: EnabledModules,
  disabledParts: readonly PartId[] = [],
): SearchTarget[] {
  return SEARCH_TARGETS.filter(
    (t) =>
      navItemVisible(t, role) &&
      inProfile(profile, t.module) &&
      (!enabled || (enabled.includes(t.module) && moduleAvailable(t.path, enabled, disabledParts))),
  )
}

export type BreadcrumbArea = NavModule | "admin" | "account" | "finance" | "overview" | "data" | "ads"

const MODULE_OF_GROUP: Record<string, BreadcrumbArea> = {
  Overview: "overview",
  Recruitment: "recruitment",
  Ads: "ads",
  Data: "data",
  "Business Development": "business-development",
  "HR Services": "hr-services",
  Administration: "admin",
  // Income sits in its own Finance group; without this it fell back to "Recruitment" in the breadcrumb.
  Finance: "finance",
}

/** Breadcrumb for the navbar: which module the page belongs to, the section, and whether this is a page inside it. */
export function locationForPath(
  pathname: string,
): { module: BreadcrumbArea; section: string; sectionHref: string; nested: boolean } | null {
  if (pathname.startsWith("/dashboard/account"))
    return { module: "account", section: "Account settings", sectionHref: "/dashboard/account/security", nested: false }
  // Pages that are not menu entries but belong to a section (previously no breadcrumb at all).
  if (pathname === "/dashboard/leads/new")
    return { module: "recruitment", section: "Employer / HR service leads", sectionHref: "/dashboard/employers", nested: true }
  if (pathname.startsWith("/dashboard/business-development/settings"))
    return { module: "business-development", section: "BD dashboard", sectionHref: "/dashboard/business-development", nested: true }
  if (pathname.startsWith("/dashboard/admin/platform"))
    return { module: "admin", section: "Administration", sectionHref: "/dashboard/admin/users", nested: true }
  if (pathname.startsWith("/dashboard/admin/settings/"))
    return { module: "admin", section: "Settings", sectionHref: "/dashboard/admin/settings", nested: true }
  let best: { group: string; item: NavItem } | null = null
  for (const g of NAV)
    for (const i of g.items)
      if (pathname === i.href || (i.href !== "/dashboard" && pathname.startsWith(i.href + "/")))
        if (!best || i.href.length > best.item.href.length) best = { group: g.label, item: i }
  if (!best) return null
  return {
    module: MODULE_OF_GROUP[best.group] ?? "recruitment",
    section: best.item.title,
    sectionHref: best.item.href,
    nested: pathname !== best.item.href,
  }
}

export function titleForPath(pathname: string): { group?: string; title: string } {
  let best: { group: string; item: NavItem } | null = null
  for (const g of NAV)
    for (const i of g.items)
      if (pathname === i.href || (i.href !== "/dashboard" && pathname.startsWith(i.href + "/")))
        if (!best || i.href.length > best.item.href.length) best = { group: g.label, item: i }
  return best ? { group: best.group, title: best.item.title } : { title: "Meptor MIS" }
}

/** Pages that are not menu entries but belong to one: the shared "add lead" page highlights the list it adds to. */
export function navPathFor(pathname: string, leadType?: string | null): string {
  if (pathname === "/dashboard/leads/new") return leadType === "hr_service" ? "/dashboard/hr-services" : "/dashboard/employers"
  return pathname
}

/** Shown to every signed-in user at the end of the sidebar, whatever their role or modules: their own sign-in and 2FA settings. */
export const ACCOUNT_NAV: NavGroup = {
  label: "Account",
  items: [{ title: "Account security", href: "/dashboard/account/security", icon: "shield-check", permission: "reports:view" }],
}
