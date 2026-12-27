/**
 * Approved in-app links for the AI assistant (client-safe).
 *
 * Links are ALWAYS built here on the server from validated record ids and known routes – never taken
 * from model output. The client re-checks every href with `isApprovedHref` before rendering it.
 */
import { pathHiddenForProfile, type ClientProfile } from "@/lib/client-profile"
import type { Range } from "@/lib/dates"
import type { LeadType } from "@/lib/domain"
import type { Preset } from "@/lib/period"

export const LEAD_PATH: Record<LeadType, "/dashboard/candidates" | "/dashboard/employers" | "/dashboard/hr-services"> = {
  candidate: "/dashboard/candidates",
  employer: "/dashboard/employers",
  hr_service: "/dashboard/hr-services",
}

/** Every page the assistant may link to, with the query parameters each one accepts. */
const ROUTES: Record<string, readonly string[]> = {
  "/dashboard": ["period", "from", "to"],
  "/dashboard/weekly": ["week"],
  "/dashboard/monthly": ["month"],
  "/dashboard/candidates": ["lead", "period", "from", "to", "scope"],
  "/dashboard/employers": ["lead", "period", "from", "to", "scope"],
  "/dashboard/hr-services": ["lead", "period", "from", "to", "scope"],
  "/dashboard/income": ["period", "from", "to"],
  "/dashboard/reports": [],
  // Plain pages linked from the help guide (no query parameters).
  "/dashboard/candidates/new": [],
  "/dashboard/imports": [],
  "/dashboard/imports/history": [],
  "/dashboard/business-development": [],
  "/dashboard/business-development/settings": [],
  "/dashboard/companies": [],
  "/dashboard/enquiries": [],
  "/dashboard/quotations": [],
  "/dashboard/work": [],
  "/dashboard/invoices": [],
  "/dashboard/payments": [],
  "/dashboard/payments/new": [],
  // Linked by the figure answers; left out here they were dropped without a word.
  "/dashboard/vacancies": [],
  "/dashboard/follow-ups": [],
  "/dashboard/google-ads": [],
  "/dashboard/meta-ads": [],
  "/dashboard/admin/users": [],
  "/dashboard/admin/settings": [],
  "/dashboard/admin/audit": [],
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SAFE_VALUE = /^[A-Za-z0-9_-]{1,32}$/

/** True only for a relative link to an approved page with approved, well-formed query parameters. */
export function isApprovedHref(href: unknown, profile: ClientProfile = "full"): href is string {
  if (typeof href !== "string" || href.length > 200 || !href.startsWith("/") || href.startsWith("//")) return false
  let url: URL
  try {
    url = new URL(href, "http://mis.local")
  } catch {
    return false
  }
  if (url.origin !== "http://mis.local" || url.hash) return false
  // BD record detail pages: /dashboard/<area>/<uuid>, no query parameters.
  const detail = /^\/dashboard\/(companies|enquiries|quotations|work|invoices)\/([0-9a-f-]{36})$/i.exec(url.pathname)
  if (detail) return UUID.test(detail[2]) && [...url.searchParams].length === 0 && !pathHiddenForProfile(profile, url.pathname)
  const allowed = ROUTES[url.pathname]
  if (!allowed || pathHiddenForProfile(profile, url.pathname)) return false
  for (const [k, v] of url.searchParams) {
    if (!allowed.includes(k)) return false
    if (k === "lead" ? !UUID.test(v) : !SAFE_VALUE.test(v)) return false
  }
  return true
}

/** Period query (matches rangeFromParams in lib/period.ts). */
function periodQuery(period: { preset: Preset; range: Range } | null): Record<string, string> {
  if (!period) return {}
  if (period.preset === "custom") return { period: "custom", from: period.range.from, to: period.range.to }
  return { period: period.preset }
}

function build(path: string, params: Record<string, string>) {
  const q = new URLSearchParams(params).toString()
  return q ? `${path}?${q}` : path
}

export const links = {
  lead: (type: LeadType, id: string) => build(LEAD_PATH[type], { lead: id }),
  leadModule: (type: LeadType, period: { preset: Preset; range: Range } | null) =>
    build(LEAD_PATH[type], period ? periodQuery(period) : { scope: "all" }),
  dashboard: (period: { preset: Preset; range: Range } | null) => build("/dashboard", periodQuery(period)),
  income: (period: { preset: Preset; range: Range } | null) => build("/dashboard/income", periodQuery(period)),
  weekly: (weekStart: string) => build("/dashboard/weekly", { week: weekStart }),
  monthly: (month: string) => build("/dashboard/monthly", { month: month.slice(0, 7) }),
  reports: () => "/dashboard/reports",
}

/** Detail page for one BD record (payments have no detail page: the register). */
export function bdRecordHref(kind: "company" | "enquiry" | "quotation" | "work_order" | "invoice" | "payment", id: string): string {
  const area = { company: "companies", enquiry: "enquiries", quotation: "quotations", work_order: "work", invoice: "invoices" } as const
  return kind === "payment" ? "/dashboard/payments" : `/dashboard/${area[kind]}/${id}`
}
