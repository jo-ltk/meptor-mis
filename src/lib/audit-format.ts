/**
 * Readable audit log: turns stored action codes, entity types and JSON details into plain language for the Audit logs page.
 * Pure (no database, no React) so it is shared by the page and tests. The raw values stay in the database untouched.
 */
import { formatMinorAmount } from "@/lib/business-development/rules"
import { formatDate, formatDateTime, isISODate } from "@/lib/dates"

const ACTION_LABEL: Record<string, string> = {
  "user.create": "Added a user",
  "user.reset_password": "Reset a user's password",
  "change_role": "Changed a user's role",
  "setup.initial_admin": "Created the first administrator",
  "organisation.created": "Created the organisation",
  "organisation.switched": "Switched organisation",
  "organisation.settings_updated": "Updated organisation settings",
  "organisation.member_role_changed": "Changed a member's role",
  "organisation.member_removed": "Removed a member",
  "organisation.member_activated": "Activated a member",
  "organisation.member_deactivated": "Deactivated a member",
  "organisation.invitation_created": "Sent an invitation",
  "organisation.invitation_resent": "Resent an invitation",
  "organisation.invitation_revoked": "Revoked an invitation",
  "organisation.invitation_accepted": "Accepted an invitation",
  "organisation.integration_updated": "Updated an integration",
  "organisation.integration_deleted": "Removed an integration",
  "platform.organisation_status_changed": "Changed an organisation's status",
  "settings.reporting": "Changed reporting settings",
  "settings.modules": "Switched modules on or off",
  "settings.invoice_issuer": "Changed invoice issuer details",
  "settings.fx_add": "Added an exchange rate",
  "settings.branding": "Changed branding",
  "settings.organisation_profile": "Updated the organisation profile",
  "settings.ai_assistant_enabled": "Turned the AI assistant on",
  "settings.ai_assistant_disabled": "Turned the AI assistant off",
  "licence.activated": "Activated a licence",
  "plan.payment_started": "Opened a plan payment",
  "plan.stopped": "Stopped the plan",
  "plan.kept": "Kept the plan",
  "licence.deactivated": "Removed a licence",
  "report.export": "Exported a report",
  "import.upload": "Uploaded an import file",
  "import.commit": "Imported records",
  "import.cancel": "Cancelled an import",
  "import.download_original": "Downloaded an import's original file",
  "import.download_rejected_rows": "Downloaded rejected import rows",
  "mapping.columns": "Saved a column mapping",
  "mapping.values": "Saved value mappings",
  "lead.archive": "Archived a record",
  "lead.restore": "Restored a record",
  "organisation.member_updated": "Edited a team member",
  "lead.delete_permanent": "Permanently deleted an archived record",
  "candidate.create.manual": "Added a candidate",
  "candidate.update.manual": "Edited a candidate",
  "hr_service.create.manual": "Added an HR service enquiry",
  "hr_service.update.manual": "Edited an HR service enquiry",
  "employer.create.manual": "Added an employer",
  "employer.update.manual": "Edited an employer",
  "candidate_submission.create": "Submitted a candidate",
  "candidate_submission.update": "Updated a candidate submission",
  "vacancy.create": "Added a vacancy",
  "vacancy.update": "Edited a vacancy",
  "vacancy.close": "Closed a vacancy",
  "vacancy.reopen": "Reopened a vacancy",
  "vacancy.delete": "Deleted a closed vacancy",
  "income.create.manual": "Added an income entry",
  "income.update.manual": "Edited an income entry",
  "income.payment.manual": "Recorded an income payment",
  "target.save": "Saved a target",
  "target.delete": "Deleted a target",
  "target.reasons.save": "Saved target shortfall notes",
  "consultant.budget.save": "Saved a consultant budget",
  "consultant.budget.delete": "Deleted a consultant budget",
  "ad_spend.save": "Saved ad spend",
  "ad_spend.delete": "Deleted ad spend",
  "dashboard.defaults_changed": "Changed dashboard defaults",
  "dashboard.defaults_reset": "Reset dashboard defaults",
  "onboarding.company": "Saved company details (setup)",
  "onboarding.complete": "Finished setup",
  "demo.view_as": "Previewed the app as another role",
  "backup.local_run": "Ran a backup",
  "backup.local_failed": "Backup failed",
  "bd.company.create": "Added a company",
  "bd.company.update": "Edited a company",
  "bd.company.archive": "Archived a company",
  "bd.enquiry.create": "Added an enquiry",
  "bd.enquiry.update": "Edited an enquiry",
  "bd.enquiry.reopen": "Reopened an enquiry",
  "bd.enquiry.archive": "Archived an enquiry",
  "bd.followup.record": "Recorded a follow-up",
  "bd.quotation.create": "Created a quotation",
  "bd.quotation.decision": "Recorded a quotation decision",
  "bd.quotation.archive": "Archived a quotation",
  "bd.work.update": "Edited a work order",
  "bd.work.status": "Changed a work order's status",
  "bd.work.note": "Added a work order note",
  "bd.workOrder.archive": "Archived a work order",
  "bd.invoice.create": "Created an invoice",
  "bd.invoice.update": "Edited an invoice",
  "bd.invoice.pdf": "Downloaded an invoice PDF",
  "bd.quotation.pdf": "Downloaded a quotation PDF",
  "bd.invoice.archive": "Archived an invoice",
  "bd.payment.record": "Recorded a payment",
  "bd.payment.allocate": "Allocated a payment",
  "bd.payment.reverse": "Reversed a payment",
  "bd.payment.archive": "Archived a payment",
  "bd.company.restore": "Restored a company",
  "bd.enquiry.restore": "Restored an enquiry",
  "bd.quotation.restore": "Restored a quotation",
  "bd.workOrder.restore": "Restored a work order",
  "bd.invoice.restore": "Restored an invoice",
  "bd.payment.restore": "Restored a payment",
}

const ENTITY_LABEL: Record<string, string> = {
  lead: "Record",
  candidate: "Candidate",
  employer: "Employer",
  vacancy: "Vacancy",
  candidate_submission: "Submission",
  income_entry: "Income entry",
  import_batch: "Import",
  target: "Target",
  consultant_budget: "Consultant budget",
  ad_spend: "Ad spend",
  dashboard: "Dashboard",
  settings: "Settings",
  exchange_rate: "Exchange rate",
  licence: "Licence",
  backup: "Backup",
  user: "User",
  organisation: "Organisation",
  organisation_member: "Member",
  organisation_invitation: "Invitation",
  organisation_integration: "Integration",
  bd_company: "Company",
  bd_enquiry: "Enquiry",
  bd_quotation: "Quotation",
  bd_work_order: "Work order",
  bd_invoice: "Invoice",
  bd_payment: "Payment",
}

const WORDS: Record<string, string> = {
  bd: "BD",
  fx: "exchange rate",
  ai: "AI",
  pdf: "PDF",
  id: "ID",
  url: "URL",
  cv: "CV",
  gst: "GST",
  workOrder: "work order",
}

/** Field names of the code that say something else to a reader. */
const AUDIT_WORDS: Record<string, string> = {
  unappliedMinor: "Kept as advance",
  allocations: "Put on invoices",
  subtotalMinor: "Total before discount",
  taxMinor: "Tax",
}

/** Amounts are stored in paise or cents under a key ending in "Minor": written as money, in the record's own currency when it is known. */
function minorAmount(key: string, v: unknown, currency?: string): string | null {
  if (!key.endsWith("Minor") || v === null || v === "" || !["number", "string"].includes(typeof v) || !Number.isFinite(Number(v))) return null
  if (currency && /^[A-Z]{3}$/.test(currency)) return formatMinorAmount(Number(v), currency)
  return (Number(v) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** "previousRole" / "invoice_number" / "bd.work.status" -> "Previous role" / "Invoice number" / "BD work status". */
export function humanizeKey(key: string): string {
  const words = (AUDIT_WORDS[key] ?? key.replace(/Minor$/, ""))
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s._-]+/)
    .filter(Boolean)
    .map((w) => WORDS[w] ?? WORDS[w.toLowerCase()] ?? w.toLowerCase())
  const text = words.join(" ")
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : key
}

export function auditActionLabel(action: string): string {
  if (ACTION_LABEL[action]) return ACTION_LABEL[action]
  const m = /^bd\.(\w+)_setting\.add$/.exec(action)
  if (m) return `Added a BD ${humanizeKey(m[1]).toLowerCase()} option`
  const parts = action.split(".")
  const verb = parts.at(-1) === "manual" ? parts.at(-2) : parts.at(-1)
  const subject = parts.slice(0, parts.at(-1) === "manual" ? -2 : -1).join(" ")
  const past: Record<string, string> = { create: "Added", update: "Edited", delete: "Deleted", archive: "Archived", restore: "Restored", save: "Saved" }
  if (verb && past[verb] && subject) return `${past[verb]} ${humanizeKey(subject).toLowerCase()}`
  return humanizeKey(action)
}

export function auditEntityLabel(entity: string | null | undefined): string | null {
  if (!entity) return null
  return ENTITY_LABEL[entity] ?? humanizeKey(entity)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

/**
 * Audit timestamp label in the organisation timezone (default Asia/Kolkata / IST), with the zone
 * named. Stored timestamps are UTC instants; formatting without an explicit timeZone used the
 * server's zone (UTC in production), so audit times read 5:30 behind IST.
 */
export function auditTimestampLabel(at: Date, timeZone = "Asia/Kolkata"): string {
  return formatDateTime(at, timeZone)
}

/** One value as short readable text (dates, booleans, lists, ids; nested objects flattened as "key: value"). */
export function formatAuditValue(v: unknown, depth = 0, timeZone = "Asia/Kolkata", currency?: string): string {
  if (v === null || v === undefined || v === "") return "(empty)"
  if (typeof v === "boolean") return v ? "Yes" : "No"
  if (typeof v === "number") return v.toLocaleString("en-IN")
  if (typeof v === "string") {
    if (ISO.test(v)) {
      const d = new Date(v)
      if (!Number.isNaN(d.getTime())) return auditTimestampLabel(d, timeZone)
    }
    if (isISODate(v as unknown)) return formatDate(v)
    if (UUID.test(v)) return `#${v.slice(0, 8)}`
    return v.length > 160 ? `${v.slice(0, 157)}…` : v
  }
  if (Array.isArray(v)) return v.length ? v.map((x) => formatAuditValue(x, depth + 1, timeZone, currency)).join(", ") : "(none)"
  if (typeof v === "object") {
    if (depth > 1) return "…"
    const entries = Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined)
    if (!entries.length) return "(none)"
    const own = typeof (v as { currency?: unknown }).currency === "string" ? (v as { currency: string }).currency : currency
    return entries.map(([k, x]) => `${humanizeKey(k)}: ${minorAmount(k, x, own) ?? formatAuditValue(x, depth + 1, timeZone, own)}`).join("; ")
  }
  return String(v)
}

export type AuditDetailLine =
  | { kind: "change"; label: string; from: string; to: string }
  | { kind: "value"; label: string; value: string; fullId?: string }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
/** Internal keys that mean nothing to a reader. */
const HIDDEN = new Set(["version", "organisationId", "updatedAt", "createdAt", "createdBy", "updatedBy", "submissionKey", "historyId"])

/**
 * Details JSON -> readable lines. Recognises the shapes the app writes:
 * `{ before, after }`, `{ changes: { field: { from, to } } }`, `{ previousX, newX }` pairs, and plain key/value details.
 * Only fields that actually changed are listed for before/after.
 */
export function auditDetailLines(details: unknown, names: Record<string, string> = {}, timeZone = "Asia/Kolkata"): AuditDetailLine[] {
  if (!isRecord(details)) return details == null ? [] : [{ kind: "value", label: "Details", value: formatAuditValue(details, 0, timeZone) }]
  const out: AuditDetailLine[] = []
  const currency = [details, details.after, details.before].flatMap((x) => (isRecord(x) && typeof x.currency === "string" ? [x.currency] : []))[0]
  const say = (k: string, v: unknown) => minorAmount(k, v, currency) ?? formatAuditValue(v, 0, timeZone, currency)
  const rest: Record<string, unknown> = { ...details }

  if ("before" in rest || "after" in rest) {
    const before = rest.before
    const after = rest.after
    delete rest.before
    delete rest.after
    if (isRecord(before) || isRecord(after)) {
      const b = isRecord(before) ? before : {}
      const a = isRecord(after) ? after : {}
      for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
        if (HIDDEN.has(k) || a[k] === undefined || same(b[k], a[k])) continue
        out.push({ kind: "change", label: humanizeKey(k), from: say(k, b[k]), to: say(k, a[k]) })
      }
    } else if (!same(before, after)) out.push({ kind: "change", label: "Value", from: formatAuditValue(before, 0, timeZone), to: formatAuditValue(after, 0, timeZone) })
  }

  if (isRecord(rest.changes)) {
    for (const [k, c] of Object.entries(rest.changes)) {
      if (HIDDEN.has(k)) continue
      if (isRecord(c) && ("from" in c || "to" in c)) out.push({ kind: "change", label: humanizeKey(k), from: say(k, c.from), to: say(k, c.to) })
      else out.push({ kind: "value", label: humanizeKey(k), value: say(k, c) })
    }
    delete rest.changes
  }

  for (const key of Object.keys(rest)) {
    const m = /^previous([A-Z]\w*)$/.exec(key)
    if (!m) continue
    const newKey = `new${m[1]}`
    if (newKey in rest) {
      out.push({ kind: "change", label: humanizeKey(m[1]), from: formatAuditValue(roleWord(rest[key]), 0, timeZone), to: formatAuditValue(roleWord(rest[newKey]), 0, timeZone) })
      delete rest[key]
      delete rest[newKey]
    }
  }

  for (const [k, v] of Object.entries(rest)) {
    if (HIDDEN.has(k) || v === undefined || v === null) continue
    if (typeof v === "string" && UUID.test(v)) {
      const label = humanizeKey(k.replace(/Id$/, "")) || humanizeKey(k)
      out.push({ kind: "value", label, value: names[v] ?? `#${v.slice(0, 8)}`, fullId: v })
      continue
    }
    if (typeof v === "string" && /Id$/.test(k) && names[v]) {
      out.push({ kind: "value", label: humanizeKey(k.replace(/Id$/, "")), value: names[v], fullId: v })
      continue
    }
    out.push({ kind: "value", label: humanizeKey(k), value: say(k, k === "role" ? roleWord(v) : v) })
  }
  if (!out.length) out.push({ kind: "value", label: "Changes", value: "No field changes were recorded for this action." })
  return out
}

const ROLE_WORD: Record<string, string> = {
  owner: "Owner",
  admin: "Administrator",
  manager: "MIS Manager",
  employee: "Employee",
  viewer: "Viewer",
}
function roleWord(v: unknown) {
  return typeof v === "string" && ROLE_WORD[v] ? ROLE_WORD[v] : v
}

/** A record name carried in the details themselves (used when the record cannot be looked up). */
export function auditNameFromDetails(details: unknown): string | null {
  if (!isRecord(details)) return null
  for (const k of ["name", "invoiceNumber", "quoteNumber", "orderNumber", "number", "title", "filename", "email", "ref", "company"]) {
    const v = details[k]
    if (typeof v === "string" && v.trim()) return v.trim()
  }
  return null
}

/** Text used by the table search: label, raw code, record and details, so either wording finds the row. */
export function auditSearchText(parts: (string | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ")
}
