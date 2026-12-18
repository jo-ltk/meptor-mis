/**
 * The one registry of optional business modules. Pure (no server imports) so navigation, the settings page, the dashboard
 * and the server guards all read the same definitions.
 *
 * A module is a switch on what an organisation is *offered*. It never touches data: disabling hides pages, shortcuts and
 * endpoints, and re-enabling brings everything back exactly as it was. Module availability and user permissions are two
 * separate checks; both must pass.
 *
 * Shared infrastructure (dashboard, weekly/monthly MIS, imports, income, ads, reports, administration) is not a module and
 * is always available. Navigation entries are not listed here: an entry belongs to a module when its href falls under one
 * of the module's `routes`, so the menu has a single source (`src/lib/nav.ts`).
 */
import type { Permission } from "@/lib/permissions"

export const MODULE_IDS = ["recruitment", "hr-services", "business-development"] as const
export type ModuleId = (typeof MODULE_IDS)[number]

export type ModuleLeadType = "candidate" | "employer" | "hr_service"

export type ModuleDefinition = {
  id: ModuleId
  name: string
  /** One line for lists and menus. */
  description: string
  /** What switching it on gives the organisation. */
  provides: readonly string[]
  /** What stays available when it is off. */
  staysAvailable: string
  /** Key into the app's icon map (`ICONS` in app-sidebar). */
  icon: string
  /** Page and API path prefixes that only exist for this module. */
  routes: readonly string[]
  /** Permissions that only make sense inside this module: holding one requires the module to be enabled. */
  permissions: readonly Permission[]
  /** Lead types (recruitment workflow) owned by the module. */
  leadTypes: readonly ModuleLeadType[]
  /** Modules that must be enabled for this one to work. */
  dependsOn: readonly ModuleId[]
  defaultEnabled: boolean
  canDisable: boolean
}

export const MODULES: Record<ModuleId, ModuleDefinition> = {
  recruitment: {
    id: "recruitment",
    name: "Recruitment",
    description: "Candidate and employer leads, from first enquiry to joining or placement.",
    provides: ["Candidate leads", "Employer leads", "Vacancies and CV sharing", "Add candidate and employer records"],
    staysAvailable: "Dashboard, weekly and monthly MIS, imports, income and reports.",
    icon: "users",
    routes: ["/dashboard/candidates", "/dashboard/employers", "/dashboard/vacancies"],
    permissions: [],
    leadTypes: ["candidate", "employer"],
    dependsOn: [],
    defaultEnabled: true,
    canDisable: true,
  },
  "hr-services": {
    id: "hr-services",
    name: "HR Services",
    description: "Enquiries for payroll, compliance, consulting and other HR work.",
    provides: ["Other HR service leads", "Add HR service enquiries"],
    staysAvailable: "Dashboard, weekly and monthly MIS, imports, income and reports.",
    icon: "handshake",
    routes: ["/dashboard/hr-services"],
    permissions: [],
    leadTypes: ["hr_service"],
    dependsOn: [],
    defaultEnabled: true,
    canDisable: true,
  },
  "business-development": {
    id: "business-development",
    name: "Business Development",
    description: "Companies, enquiries, quotations, work orders, invoices and payments.",
    provides: ["Companies and enquiries", "Quotations and work orders", "Invoices and payments", "Follow-ups"],
    staysAvailable: "Dashboard, weekly and monthly MIS, imports, income and reports.",
    icon: "briefcase-business",
    routes: [
      "/dashboard/business-development",
      "/dashboard/companies",
      "/dashboard/enquiries",
      "/dashboard/quotations",
      "/dashboard/work",
      "/dashboard/invoices",
      "/dashboard/payments",
      "/dashboard/follow-ups",
      "/api/business-development",
    ],
    permissions: ["bd:view", "bd:manage", "bd:assigned:write", "bd:finance", "bd:reopen", "bd:settings"],
    leadTypes: [],
    dependsOn: [],
    defaultEnabled: true,
    canDisable: true,
  },
}

/**
 * Parts: the areas inside a module that an organisation can switch off on their own (Recruitment: Candidates, Employers; Business
 * Development: Companies, Enquiries, …). A part is a finer switch than a module, never a licence feature: the licence and the
 * module switches work exactly as before, and a part only narrows what a switched-on module offers. Parts of a module that is off
 * are off too. Like modules, parts hide pages, menu entries and shortcuts and never touch data.
 */
export const PART_IDS = [
  "candidates",
  "employers",
  "bd-companies",
  "bd-enquiries",
  "bd-quotations",
  "bd-work-orders",
  "bd-invoices",
  "bd-follow-ups",
] as const
export type PartId = (typeof PART_IDS)[number]

export type PartDefinition = {
  id: PartId
  module: ModuleId
  name: string
  description: string
  /** Page path prefixes that only exist for this part. */
  routes: readonly string[]
  /** Lead types (recruitment workflow) owned by the part. */
  leadTypes: readonly ModuleLeadType[]
}

export const PARTS: Record<PartId, PartDefinition> = {
  candidates: {
    id: "candidates",
    module: "recruitment",
    name: "Candidates",
    description: "Candidate leads and adding a candidate.",
    routes: ["/dashboard/candidates"],
    leadTypes: ["candidate"],
  },
  employers: {
    id: "employers",
    module: "recruitment",
    name: "Employers",
    description: "Employer leads, companies that want to hire.",
    routes: ["/dashboard/employers"],
    leadTypes: ["employer"],
  },
  "bd-companies": {
    id: "bd-companies",
    module: "business-development",
    name: "Companies",
    description: "Your client company records.",
    routes: ["/dashboard/companies"],
    leadTypes: [],
  },
  "bd-enquiries": {
    id: "bd-enquiries",
    module: "business-development",
    name: "Enquiries",
    description: "Enquiries and their follow-through.",
    routes: ["/dashboard/enquiries"],
    leadTypes: [],
  },
  "bd-quotations": {
    id: "bd-quotations",
    module: "business-development",
    name: "Quotations",
    description: "Quotations sent to companies.",
    routes: ["/dashboard/quotations"],
    leadTypes: [],
  },
  "bd-work-orders": {
    id: "bd-work-orders",
    module: "business-development",
    name: "Work orders",
    description: "Accepted work and its progress.",
    routes: ["/dashboard/work"],
    leadTypes: [],
  },
  "bd-invoices": {
    id: "bd-invoices",
    module: "business-development",
    name: "Invoices and payments",
    description: "Invoices raised and payments received.",
    routes: ["/dashboard/invoices", "/dashboard/payments"],
    leadTypes: [],
  },
  "bd-follow-ups": {
    id: "bd-follow-ups",
    module: "business-development",
    name: "Follow-ups",
    description: "Reminders and calls still to make.",
    routes: ["/dashboard/follow-ups"],
    leadTypes: [],
  },
}

export const isPartId = (v: unknown): v is PartId => typeof v === "string" && (PART_IDS as readonly string[]).includes(v)

/** Parts that belong to a module, in registry order. */
export const partsOfModule = (id: string): PartDefinition[] => PART_IDS.map((p) => PARTS[p]).filter((p) => p.module === id)

/** Part that owns a page path (query string and hash ignored), or null. */
export function partForPath(path: string): PartId | null {
  const clean = (path.split("#")[0] ?? path).split("?")[0] ?? ""
  for (const p of PART_IDS) if (PARTS[p].routes.some((r) => clean === r || clean.startsWith(r + "/"))) return p
  return null
}

export function partForLeadType(type: string): PartId | null {
  for (const p of PART_IDS) if ((PARTS[p].leadTypes as readonly string[]).includes(type)) return p
  return null
}

/** Part behind a menu or shortcut link: its path, or the lead type on the shared add-lead page. */
export function partForHref(href: string): PartId | null {
  const [path = "", query = ""] = (href.split("#")[0] ?? href).split("?")
  if (path === "/dashboard/leads/new") return partForLeadType(new URLSearchParams(query).get("type") ?? "")
  return partForPath(path)
}

export type ModuleDefinitions = Readonly<Record<string, ModuleDefinition>>

export const isModuleId = (v: unknown): v is ModuleId => typeof v === "string" && (MODULE_IDS as readonly string[]).includes(v)

const underPrefix = (path: string, prefix: string) => path === prefix || path.startsWith(prefix + "/")

/** Module that owns a page or API path (query string and hash ignored), or null for shared pages. */
export function moduleForPath(path: string, defs: ModuleDefinitions = MODULES): ModuleId | null {
  const clean = (path.split("#")[0] ?? path).split("?")[0] ?? ""
  for (const d of Object.values(defs)) if (d.routes.some((r) => underPrefix(clean, r))) return d.id as ModuleId
  return null
}

export function moduleForPermission(permission: Permission, defs: ModuleDefinitions = MODULES): ModuleId | null {
  for (const d of Object.values(defs)) if (d.permissions.includes(permission)) return d.id as ModuleId
  return null
}

export function moduleForLeadType(type: string, defs: ModuleDefinitions = MODULES): ModuleId | null {
  for (const d of Object.values(defs)) if ((d.leadTypes as readonly string[]).includes(type)) return d.id as ModuleId
  return null
}

/** Modules that list `id` as a dependency. */
export function dependentsOf(id: string, defs: ModuleDefinitions = MODULES): ModuleDefinition[] {
  return Object.values(defs).filter((d) => (d.dependsOn as readonly string[]).includes(id))
}

/**
 * Problems with a requested on/off map, in plain English: a module that cannot be disabled, a module enabled without one of
 * its dependencies. Empty when the combination is allowed.
 */
export function moduleProblems(enabled: Readonly<Record<string, boolean>>, defs: ModuleDefinitions = MODULES): string[] {
  const out: string[] = []
  for (const d of Object.values(defs)) {
    if (!d.canDisable && enabled[d.id] === false) out.push(`${d.name} is always on and cannot be turned off.`)
    if (enabled[d.id] !== false)
      for (const dep of d.dependsOn)
        if (enabled[dep] === false)
          out.push(`${d.name} needs ${defs[dep]?.name ?? dep}. Turn ${defs[dep]?.name ?? dep} on first, or turn ${d.name} off as well.`)
  }
  return out
}
