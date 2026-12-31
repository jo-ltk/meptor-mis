import type { ClientProfile } from "@/lib/client-profile"
import { can, type Permission, type Role } from "@/lib/permissions"
import { MODULE_IDS, MODULES, moduleForPath, moduleForPermission, partForHref, type ModuleId, type PartId } from "@/lib/modules/registry"

export type NavItem = {
  title: string
  href: string
  icon: string
  permission: Permission
  /** Holding this one instead is enough too (Follow-ups: a recruiter's calls). */
  orPermission?: Permission
  hideFor?: Role[]
  organisationPermission?: "org:view"
  /** Opened from the tabs of this page, so the sidebar lists only that one. Search and "Go to" still offer it. */
  tabOf?: string
}
export type NavGroup = { label: string; items: NavItem[] }

/** Each person's own work. Also the start page of those who have no reports (Recruiter, Employee). */
export const MY_DAY_PATH = "/dashboard/my-day"
const MY_DAY: NavItem = {
  title: "My day",
  href: MY_DAY_PATH,
  icon: "sun",
  permission: "leads:view",
  orPermission: "bd:view",
  // A Viewer changes nothing, so no work can be theirs.
  hideFor: ["viewer"],
}

/**
 * Whether My day can hold anything: calls to candidates and employers need Recruitment, follow-ups and money need Business Development.
 * The menu, the start page (`homePathFor`) and the page itself all ask this, so it is never offered and then not found.
 */
export function hasOwnWork(role: Role, enabled?: EnabledModules): boolean {
  const open = (permission: Permission, module: ModuleId) => can(role, permission) && (!enabled || enabled.includes(module))
  return open("leads:view", "recruitment") || open("bd:view", "business-development")
}

export const NAV: NavGroup[] = [
  {
    label: "Overview",
    items: [
      MY_DAY,
      { title: "Dashboard", href: "/dashboard", icon: "layout-dashboard", permission: "reports:view" },
      { title: "Weekly MIS", href: "/dashboard/weekly", icon: "calendar-days", permission: "reports:view", tabOf: "/dashboard" },
      { title: "Monthly MIS", href: "/dashboard/monthly", icon: "chart-column", permission: "reports:view", tabOf: "/dashboard" },
    ],
  },
  {
    label: "Recruitment",
    items: [
      { title: "Candidates", href: "/dashboard/candidates", icon: "users", permission: "leads:view" },
      { title: "Employers", href: "/dashboard/employers", icon: "briefcase-business", permission: "leads:view" },
      { title: "Vacancies", href: "/dashboard/vacancies", icon: "clipboard-check", permission: "leads:view" },
      // Follow-ups lists recruitment leads, so it sits here. Its permission and route gating (BD part "bd-follow-ups") are unchanged.
      { title: "Follow-ups", href: "/dashboard/follow-ups", icon: "calendar-clock", permission: "bd:view", orPermission: "leads:view" },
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
      { title: "BD dashboard", href: "/dashboard/business-development", icon: "trending-up", permission: "bd:view" },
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
      MY_DAY,
      { title: "Dashboard", href: "/dashboard", icon: "layout-dashboard", permission: "reports:view" },
      { title: "Weekly MIS", href: "/dashboard/weekly", icon: "calendar-days", permission: "reports:view", tabOf: "/dashboard" },
      { title: "Monthly MIS", href: "/dashboard/monthly", icon: "chart-column", permission: "reports:view", tabOf: "/dashboard" },
    ],
  },
  {
    label: "Leads",
    items: [
      { title: "Candidate Leads", href: "/dashboard/candidates", icon: "users", permission: "leads:view" },
      { title: "Employer Leads", href: "/dashboard/employers", icon: "briefcase-business", permission: "leads:view" },
      { title: "Vacancies", href: "/dashboard/vacancies", icon: "clipboard-check", permission: "leads:view" },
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

/** The headings of "+ New". */
export const ACTION_LABEL: Record<NavAction["module"], string> = { ...MODULE_LABEL, finance: "Finance" }

/** Titles of the navigation entries that belong to a module (for the module settings page). */
export function navTitlesForModule(id: ModuleId): string[] {
  return NAV.flatMap((g) => g.items)
    .filter((i) => moduleForPath(i.href) === id)
    .map((i) => i.title)
}

export type NavAction = NavItem & {
  /** "finance": income, which every company has. */
  module: NavModule | "finance"
  hint: string
  /** The page the new record ends up on, when it is started from another list: both must be switched on. */
  madeOn?: string
}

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
    permission: "leads:edit",
  },
  {
    module: "recruitment",
    title: "Employer lead",
    hint: "A company that wants to hire",
    href: "/dashboard/leads/new?type=employer",
    icon: "briefcase-business",
    permission: "leads:edit",
  },
  {
    module: "recruitment",
    title: "Vacancy",
    hint: "An employer's open requirement",
    href: "/dashboard/vacancies?add=1",
    icon: "clipboard-check",
    permission: "leads:edit",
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
    href: "/dashboard/companies?intent=company",
    icon: "building-2",
    permission: "bd:manage",
  },
  {
    module: "business-development",
    title: "Enquiry",
    hint: "Someone asked for something",
    href: "/dashboard/enquiries?intent=enquiry",
    icon: "message-square-text",
    permission: "bd:manage",
  },
  {
    module: "business-development",
    title: "Follow-up",
    hint: "Log a call, plan the next one",
    href: "/dashboard/enquiries?intent=follow-up",
    icon: "calendar-clock",
    permission: "bd:assigned:write",
    // An employee works from the call list and has no "+ New".
    hideFor: ["employee"],
  },
  {
    module: "business-development",
    title: "Quotation",
    hint: "Send a price for an enquiry",
    href: "/dashboard/enquiries?intent=quotation",
    madeOn: "/dashboard/quotations",
    icon: "file-text",
    permission: "bd:manage",
  },
  {
    module: "business-development",
    title: "Work order",
    hint: "Start the job after the client says yes",
    href: "/dashboard/quotations?intent=work",
    madeOn: "/dashboard/work",
    icon: "clipboard-check",
    permission: "bd:manage",
  },
  {
    module: "business-development",
    title: "Invoice",
    hint: "Bill the client for a job",
    href: "/dashboard/work?intent=invoice",
    madeOn: "/dashboard/invoices",
    icon: "receipt",
    permission: "bd:finance",
  },
  {
    module: "business-development",
    title: "Payment received",
    hint: "Record money against invoices",
    href: "/dashboard/payments/new",
    icon: "banknote",
    permission: "bd:finance",
  },
  {
    module: "finance",
    title: "Income record",
    hint: "Money earned from a placement or a service",
    href: "/dashboard/income?add=1",
    icon: "wallet",
    permission: "imports:manage",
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
    title: "Candidates",
    icon: "users",
    permission: "leads:view",
    path: "/dashboard/candidates",
    params: { scope: "all" },
  },
  {
    id: "employers",
    module: "recruitment",
    title: "Employers",
    icon: "briefcase-business",
    permission: "leads:view",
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

export function navItemVisible(item: Pick<NavItem, "permission" | "orPermission" | "hideFor">, role: Role): boolean {
  const allowed = can(role, item.permission) || (!!item.orPermission && can(role, item.orPermission))
  return allowed && !item.hideFor?.includes(role)
}

const inProfile = (profile: ClientProfile, module: NavAction["module"]) => profile !== "recruitment" || module !== "business-development"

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
      (!enabled ||
        ((a.module === "finance" || enabled.includes(a.module)) && [a.href, a.madeOn ?? a.href].every((href) => moduleAvailable(href, enabled, disabledParts)))),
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

export type BreadcrumbLocation = {
  module: BreadcrumbArea
  section: string
  sectionHref: string
  nested: boolean
  /** Label of the nested page itself ("New enquiry", "Balance"…); undefined on the section page. */
  leaf?: string
}

/** "+ New" intent flows land on a list page (?intent=…): the breadcrumb names the intent, not just the list. */
const INTENT_LEAF: Record<string, Record<string, string>> = {
  "/dashboard/companies": { enquiry: "New enquiry", company: "New company" },
  "/dashboard/enquiries": { quotation: "New quotation", enquiry: "New enquiry", "follow-up": "New follow-up" },
  "/dashboard/quotations": { work: "New work order" },
  "/dashboard/work": { invoice: "New invoice" },
}

const LEAF_LABEL: Record<string, string> = {
  new: "New",
  balance: "Balance",
  history: "History",
  branding: "Branding",
  modules: "Modules",
  licence: "Licence",
  licences: "Licences",
  settings: "Settings",
  security: "Security",
  billing: "Billing",
  invoices: "Invoices",
  plans: "Plans",
  subscriptions: "Subscriptions",
  "demo-requests": "Demo requests",
  platform: "Platform",
  accept: "Accept invitation",
}

/**
 * Breadcrumb for the navbar: which module the page belongs to, the section, and the nested page label.
 * `params` carries the query values that change what the page is (lead type, "+ New" intent).
 */
export function locationForPath(pathname: string, params?: { type?: string | null; intent?: string | null }): BreadcrumbLocation | null {
  if (pathname.startsWith("/dashboard/account"))
    return { module: "account", section: "Account settings", sectionHref: "/dashboard/account/security", nested: false }
  if (pathname === "/dashboard/onboarding")
    return { module: "account", section: "Set up your workspace", sectionHref: "/dashboard/onboarding", nested: false }
  if (pathname.startsWith("/dashboard/invitations"))
    return { module: "account", section: "Invitation", sectionHref: "/dashboard", nested: true, leaf: "Accept invitation" }
  // The shared add-lead page: employer and HR-service intents belong to different modules/sections.
  // (No ?type= means HR service, matching the page itself.)
  if (pathname === "/dashboard/leads/new")
    return params?.type === "employer"
      ? { module: "recruitment", section: "Employers", sectionHref: "/dashboard/employers", nested: true, leaf: "Add an employer" }
      : {
          module: "hr-services",
          section: "Other HR services",
          sectionHref: "/dashboard/hr-services",
          nested: true,
          leaf: "Add an HR service enquiry",
        }
  if (pathname === "/dashboard/hr-services/statistics")
    return { module: "hr-services", section: "Other HR services", sectionHref: "/dashboard/hr-services", nested: true, leaf: "Statistics" }
  if (pathname === "/dashboard/employers/statistics")
    return { module: "recruitment", section: "Employers", sectionHref: "/dashboard/employers", nested: true, leaf: "Statistics" }
  if (pathname === "/dashboard/candidates/new")
    return {
      module: "recruitment",
      section: "Candidates",
      sectionHref: "/dashboard/candidates",
      nested: true,
      leaf: "Add a candidate",
    }
  if (pathname === "/dashboard/candidates/statistics")
    return {
      module: "recruitment",
      section: "Candidates",
      sectionHref: "/dashboard/candidates",
      nested: true,
      leaf: "Statistics",
    }
  if (pathname === "/dashboard/payments/new")
    return {
      module: "business-development",
      section: "Payments",
      sectionHref: "/dashboard/payments",
      nested: true,
      leaf: "Record payment",
    }
  if (pathname.startsWith("/dashboard/business-development/settings"))
    return {
      module: "business-development",
      section: "BD dashboard",
      sectionHref: "/dashboard/business-development",
      nested: true,
      leaf: "BD settings",
    }
  if (pathname === "/dashboard/admin/billing")
    return { module: "admin", section: "Billing", sectionHref: "/dashboard/admin/billing", nested: false }
  if (pathname.startsWith("/dashboard/admin/platform")) {
    const leaf = LEAF_LABEL[pathname.split("/").filter(Boolean).at(-1) ?? ""] ?? "Platform"
    return {
      module: "admin",
      section: "Platform",
      sectionHref: "/dashboard/admin/platform",
      nested: pathname !== "/dashboard/admin/platform",
      leaf: pathname === "/dashboard/admin/platform" ? undefined : leaf,
    }
  }
  if (pathname.startsWith("/dashboard/admin/settings/"))
    return {
      module: "admin",
      section: "Settings",
      sectionHref: "/dashboard/admin/settings",
      nested: true,
      leaf: LEAF_LABEL[pathname.split("/").filter(Boolean).at(-1) ?? ""] ?? "Settings",
    }
  // Import review page: "Excel imports › Import details", not a generic "Details".
  if (/^\/dashboard\/imports\/[^/]+$/.test(pathname) && pathname !== "/dashboard/imports/history")
    return { module: "data", section: "Excel imports", sectionHref: "/dashboard/imports", nested: true, leaf: "Import details" }
  let best: { group: string; item: NavItem } | null = null
  for (const g of NAV)
    for (const i of g.items)
      if (pathname === i.href || (i.href !== "/dashboard" && pathname.startsWith(i.href + "/")))
        if (!best || i.href.length > best.item.href.length) best = { group: g.label, item: i }
  if (!best) return null
  const intentLeaf = params?.intent ? INTENT_LEAF[pathname]?.[params.intent] : undefined
  if (intentLeaf)
    return {
      module: MODULE_OF_GROUP[best.group] ?? "recruitment",
      section: best.item.title,
      sectionHref: best.item.href,
      nested: true,
      leaf: intentLeaf,
    }
  const nested = pathname !== best.item.href
  const last = pathname.split("/").filter(Boolean).at(-1) ?? ""
  // Record pages name the record kind ("Company details"), not a bare "Details".
  const recordLeaf: Record<string, string> = {
    "/dashboard/companies": "Company details",
    "/dashboard/enquiries": "Enquiry details",
    "/dashboard/quotations": "Quotation details",
    "/dashboard/work": "Work order details",
    "/dashboard/invoices": "Invoice details",
  }
  return {
    module: MODULE_OF_GROUP[best.group] ?? "recruitment",
    section: best.item.title,
    sectionHref: best.item.href,
    nested,
    leaf: nested ? (LEAF_LABEL[last] ?? recordLeaf[best.item.href] ?? "Details") : undefined,
  }
}

const OVERVIEW_TABS = [
  { label: "Now", href: "/dashboard" },
  { label: "Week", href: "/dashboard/weekly" },
  { label: "Month", href: "/dashboard/monthly" },
]
/** One dashboard, three time frames: the tabs on top of the Dashboard, Weekly MIS and Monthly MIS. */
export const overviewTabs = (active: string) => OVERVIEW_TABS.map((x) => ({ ...x, active: x.href === active }))

/** Pages that are not menu entries but belong to one: the shared "add lead" page highlights the list it adds to. */
export function navPathFor(pathname: string, leadType?: string | null, intent?: string | null): string {
  if (OVERVIEW_TABS.some((x) => x.href === pathname)) return "/dashboard"
  if (pathname === "/dashboard/leads/new") return leadType === "hr_service" ? "/dashboard/hr-services" : "/dashboard/employers"
  // "+ New" intent flows: the menu highlights where the new record will live, not the list it was started from.
  const intentHome: Record<string, Record<string, string>> = {
    "/dashboard/companies": { enquiry: "/dashboard/enquiries" },
    "/dashboard/enquiries": { quotation: "/dashboard/quotations", "follow-up": "/dashboard/follow-ups" },
    "/dashboard/quotations": { work: "/dashboard/work" },
    "/dashboard/work": { invoice: "/dashboard/invoices" },
  }
  return (intent && intentHome[pathname]?.[intent]) || pathname
}

/** Offered to every signed-in user, whatever their role or modules: their own sign-in and 2FA settings (the sidebar has it under their name). */
export const ACCOUNT_NAV: NavGroup = {
  label: "Account",
  items: [{ title: "Account security", href: "/dashboard/account/security", icon: "shield-check", permission: "reports:view" }],
}

/** What a user may see in the menu: the role, plus the organisation/module/environment filters the sidebar applies. */
export type PageFilter = {
  profile?: ClientProfile
  enabled?: EnabledModules
  disabledParts?: readonly PartId[]
  unavailable?: readonly string[]
  /** Organisation-level "org:view" (the Organisation page is gated by the membership role, not the app role). */
  canViewOrganisation?: boolean
}

/**
 * Every page a user can open, grouped as in the sidebar (Account last). The sidebar, the navbar search ("Go to") and the
 * dashboard's "Go to" menu all read this, so no page reachable from the sidebar is ever missing from the others
 * (phones have no sidebar on screen). Hiding is convenience only – pages still check permissions on the server.
 */
export function pagesForRole(role: Role, filter: PageFilter = {}): NavGroup[] {
  const base = navFor(filter.profile ?? "full", filter.enabled, filter.disabledParts ?? [], filter.unavailable ?? [])
  // A page two modules share (Follow-ups) needs one of them: without Business Development it is only for those who may see leads.
  const held = (p?: Permission) => {
    const owner = p && moduleForPermission(p)
    return !!p && can(role, p) && (!owner || !filter.enabled || filter.enabled.includes(owner))
  }
  const shared = (i: NavItem) => !i.orPermission || held(i.permission) || held(i.orPermission)
  return [...base, ACCOUNT_NAV]
    .map((g) =>
      g === ACCOUNT_NAV
        ? g
        : {
            ...g,
            items: g.items.filter(
              (i) =>
                i.organisationPermission
                  ? !!filter.canViewOrganisation && !i.hideFor?.includes(role)
                  : navItemVisible(i, role) && shared(i) && (i.href !== MY_DAY_PATH || hasOwnWork(role, filter.enabled)),
            ),
          },
    )
    .filter((g) => g.items.length > 0)
}

const BD_HOME = "/dashboard/business-development"
/** The main lines of the sidebar. Everything else is in "More" or inside Business Development. */
const DAILY = ["/dashboard", MY_DAY_PATH, "/dashboard/candidates", "/dashboard/employers", "/dashboard/vacancies", "/dashboard/follow-ups", BD_HOME]

/** The headings inside "More", by menu group. A group nobody placed keeps its own name, so no page can go missing. */
const HEADING: Record<string, string> = {
  Overview: "Reports and Excel",
  Data: "Reports and Excel",
  "HR Services": "Services and ads",
  Leads: "Services and ads",
  Ads: "Services and ads",
  Administration: "Admin",
}

/** One line of the sidebar: a page (`href`), a list that opens (`items`), or both (Business Development). */
export type NavRow = { title: string; icon: string; href?: string; items: (NavItem & { section?: string })[] }

/**
 * The sidebar's layout of the pages a user may open (`pagesForRole`): the daily ones, then "More" with all the others under headings.
 * Finance is a main line only for those who make invoices. A page that is a tab of another one (`tabOf`) is left to that page; Account
 * security is under the user's name.
 */
export function sidebarRows(groups: NavGroup[], role: Role): NavRow[] {
  const rows: NavRow[] = []
  const more = new Map<string, NavItem[]>()
  for (const g of groups) {
    if (g === ACCOUNT_NAV) continue
    const isBd = g.items.some((i) => i.href === BD_HOME)
    for (const item of g.items) {
      const { title, icon, href } = item
      if (item.tabOf) continue
      const bd = isBd && rows.find((r) => r.href === BD_HOME)
      if (DAILY.includes(href) || (href === "/dashboard/income" && can(role, "bd:finance")))
        rows.push({ title: href === BD_HOME || g.label === "Finance" ? g.label : title, icon, href, items: [] })
      else if (bd) bd.items.push(item)
      else {
        const heading = HEADING[g.label] ?? g.label
        more.set(heading, [...(more.get(heading) ?? []), item])
      }
    }
  }
  const pages = [...more].flatMap(([section, items]) => items.map((i) => ({ ...i, section })))
  if (pages.length) rows.push({ title: "More", icon: "ellipsis", items: pages })
  return rows
}

/**
 * Whether a list of the menu stands open in the phone's drawer: "More" always, and Business Development for someone who has only a few
 * pages. Every daily page is then one tap away once the menu is open.
 */
export function openInDrawer(rows: NavRow[], row: NavRow): boolean {
  return row.items.length > 0 && (!row.href || rows.filter((r) => r.href).length < 5)
}

/** Work waiting on a page, by its address: only things to act on now. */
export type NavBadges = Record<string, { count: number; label: string; /** Of these, people to call (Follow-ups also counts money to collect). */ calls?: number }>

/** Other words people type for a page ("users", "roles", "restore"…), matched by the navbar search. */
export const PAGE_KEYWORDS: Record<string, string[]> = {
  "/dashboard": ["home", "overview", "kpi"],
  [MY_DAY_PATH]: ["home", "today", "calls", "work"],
  "/dashboard/weekly": ["week", "report"],
  "/dashboard/monthly": ["month", "report"],
  "/dashboard/candidates": ["candidates", "applicants", "jobseekers"],
  "/dashboard/employers": ["employers", "clients", "hiring"],
  "/dashboard/vacancies": ["vacancy", "jobs", "openings", "positions"],
  "/dashboard/follow-ups": ["follow up", "reminders", "tasks"],
  "/dashboard/hr-services": ["hr", "payroll", "compliance"],
  "/dashboard/income": ["income", "targets", "revenue", "finance"],
  "/dashboard/imports": ["upload", "excel", "csv", "import"],
  "/dashboard/reports": ["export", "download", "pdf"],
  "/dashboard/admin/users": ["users", "team", "staff", "roles", "members", "invite"],
  "/dashboard/admin/settings": ["settings", "preferences", "configuration", "organisation profile"],
  "/dashboard/admin/audit": ["audit", "log", "activity", "history", "changes"],
  "/dashboard/admin/archived": ["archive", "archived", "restore", "deleted"],
  "/dashboard/admin/backups": ["backup", "restore"],
  "/dashboard/account/security": ["password", "two-factor", "2fa", "profile", "account"],
}

/**
 * Score for the navbar search (ui-sdk Command `filter`): pages and actions whose name matches rank above the
 * "Search for … in" rows, which always stay listed (value `search:*`). 0 hides an item.
 */
export function paletteScore(item: { value: string; label: string; keywords?: string[] }, query: string): number {
  const q = query.trim().toLowerCase()
  // Records and "Search for … in" rows are only rendered when the server found something: always listed, records first.
  if (item.value.startsWith("record:")) return q ? 2 : 0
  if (item.value.startsWith("search:")) return q ? 1 : 0
  if (!q) return 1
  const label = item.label.toLowerCase()
  if (label === q) return 100
  if (label.startsWith(q)) return 90
  if (label.split(/[\s/-]+/).some((w) => w.startsWith(q))) return 80
  if (label.includes(q)) return 60
  const keywords = (item.keywords ?? []).map((k) => k.toLowerCase())
  if (keywords.some((k) => k.startsWith(q))) return 50
  if (keywords.some((k) => k.includes(q))) return 40
  // Every typed word starts a word of the name ("user man" -> User management). No letters-in-order fuzzy match:
  // it listed unrelated pages for a person's name, next to the "Search for … in" rows people actually wanted.
  const words = label.split(/[\s/-]+/)
  const parts = q.split(/\s+/).filter(Boolean)
  return parts.length > 1 && parts.every((p) => words.some((w) => w.startsWith(p))) ? 30 : 0
}
