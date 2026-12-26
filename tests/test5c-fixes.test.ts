import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { normalisePaymentMethod, PAYMENT_METHODS } from "@/lib/business-development/rules"
import { locationForPath } from "@/lib/nav"
import { MisEngine, type RLead } from "@/lib/reporting/engine"
import { weekly } from "@/lib/reporting/reports"

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8")

describe("payment method select (TEST5 C)", () => {
  it("offers the complete method list and canonicalises legacy values", () => {
    expect(PAYMENT_METHODS).toEqual(["Cash", "UPI", "Bank transfer", "Card", "Cheque", "Other"])
    expect(normalisePaymentMethod("Bank Transfer")).toBe("Bank transfer")
    expect(normalisePaymentMethod("NEFT")).toBe("Bank transfer")
    expect(normalisePaymentMethod(" upi ")).toBe("UPI")
    expect(normalisePaymentMethod("credit-card")).toBe("Card")
    expect(normalisePaymentMethod("barter")).toBeNull()
    expect(normalisePaymentMethod("")).toBeNull()
  })
  it("the payment form is a select over that list, not free text", () => {
    const form = read("src/components/business-development/payment-form.tsx")
    expect(form).toContain("PAYMENT_METHODS.map")
    expect(form).toMatch(/<SelectField[^>]*name="method"/s)
    expect(form).not.toContain('placeholder="Bank transfer, UPI, cheque"')
  })
})

describe("duplicate warning placement (TEST5 C)", () => {
  it("override card renders only after the server flags a duplicate, warning above the checkbox", () => {
    const kit = read("src/components/form/form-kit.tsx")
    const start = kit.indexOf("export function DuplicateConfirmField")
    const body = kit.slice(start, kit.indexOf("export function FormSection", start))
    expect(body).toContain('useServerError("confirmDuplicate")')
    expect(body).toContain("if (!flagged) return null")
    expect(body.indexOf('role="alert"')).toBeLessThan(body.indexOf("<CheckboxField"))
  })
  it("candidate, employer and BD company forms use it (no always-visible override)", () => {
    for (const f of [
      "src/app/(app)/dashboard/candidates/new/candidate-form.tsx",
      "src/app/(app)/dashboard/leads/lead-form.tsx",
      "src/components/business-development/company-form.tsx",
    ]) {
      const src = read(f)
      expect(src, f).toContain("<DuplicateConfirmField")
      expect(src, f).not.toContain('<CheckboxField name="confirmDuplicate">')
    }
  })
  it("messages say not saved yet, name the match and point at the box below", () => {
    for (const f of ["src/app/(app)/dashboard/candidate-actions.ts", "src/lib/business-development/rules.ts"]) {
      const src = read(f)
      expect(src, f).toContain("Not saved yet — possible duplicate")
      expect(src, f).toContain("tick the box below")
    }
  })
})

describe("breadcrumb intent pages (TEST5 C)", () => {
  it("names the + New intent, not just the list it lands on", () => {
    expect(locationForPath("/dashboard/companies", { intent: "enquiry" })).toMatchObject({
      section: "Companies",
      leaf: "New enquiry",
      nested: true,
    })
    expect(locationForPath("/dashboard/enquiries", { intent: "quotation" })).toMatchObject({ leaf: "New quotation" })
    expect(locationForPath("/dashboard/enquiries", { intent: "follow-up" })).toMatchObject({ leaf: "New follow-up" })
    expect(locationForPath("/dashboard/quotations", { intent: "work" })).toMatchObject({ leaf: "New work order" })
    expect(locationForPath("/dashboard/work", { intent: "invoice" })).toMatchObject({ leaf: "New invoice" })
    expect(locationForPath("/dashboard/companies")).toMatchObject({ section: "Companies", nested: false })
    expect(locationForPath("/dashboard/companies", { intent: "bogus" })).toMatchObject({ nested: false })
  })
  it("add-lead page follows its type (default HR service, not employer)", () => {
    expect(locationForPath("/dashboard/leads/new", { type: "employer" })).toMatchObject({
      module: "recruitment",
      section: "Employers",
      leaf: "Add an employer",
    })
    expect(locationForPath("/dashboard/leads/new")).toMatchObject({ module: "hr-services", leaf: "Add an HR service enquiry" })
    expect(locationForPath("/dashboard/leads/new", { type: "hr_service" })).toMatchObject({ module: "hr-services" })
  })
  it("nested pages get specific leaf labels", () => {
    expect(locationForPath("/dashboard/candidates/new")).toMatchObject({ leaf: "Add a candidate" })
    expect(locationForPath("/dashboard/payments/new")).toMatchObject({ leaf: "Record payment" })
    expect(locationForPath("/dashboard/imports/abc")).toMatchObject({ section: "Excel imports", leaf: "Import details" })
    expect(locationForPath("/dashboard/companies/abc/balance")).toMatchObject({ leaf: "Balance" })
    expect(locationForPath("/dashboard/companies/abc")).toMatchObject({ leaf: "Company details" })
    expect(locationForPath("/dashboard/business-development/settings")).toMatchObject({ leaf: "BD settings" })
    expect(locationForPath("/dashboard/admin/platform/licences")).toMatchObject({ section: "Platform", leaf: "Licences" })
    expect(locationForPath("/dashboard/admin/billing")).toMatchObject({ module: "admin", section: "Billing" })
  })
})

const lead = (enquiryDate: string): RLead =>
  ({
    id: "L1",
    type: "candidate",
    externalId: null,
    name: "L1",
    platform: "google",
    sourceName: null,
    enquiryDate,
    stageId: 1,
    assignedTo: null,
    location: null,
    serviceType: null,
    nonConversionReason: null,
    nextFollowUp: null,
    positionsRequired: null,
    conversionStatus: null,
  }) as RLead

const engine = (enquiryDate: string) =>
  new MisEngine({
    stages: [],
    leads: [lead(enquiryDate)],
    events: [],
    income: [],
    payments: [],
    targets: [],
    fxRates: [],
    settings: { baseCurrency: "INR", currencies: ["INR"], overdueIncludesOnHold: true, weekStartDay: 1, fyStartMonth: 4 },
    today: "2026-12-19",
    lastImportDate: "2026-12-02",
  })

describe("weekly freshness (TEST5 C)", () => {
  it("manual activity today makes data current despite an old import", () => {
    const m = engine("2026-12-19")
    expect(m.latestActivityDate()).toBe("2026-12-19")
    expect(m.dataAsOf()).toBe("2026-12-19")
    const rep = weekly(m, { from: "2026-12-14", to: "2026-12-20" })
    expect(rep.dataAsOf).toBe("2026-12-19")
    expect(rep.stale).toBe(false)
  })
  it("still stale when nothing is newer than the last import", () => {
    const m = engine("2026-12-01")
    expect(m.dataAsOf()).toBe("2026-12-02")
    expect(weekly(m, { from: "2026-12-14", to: "2026-12-20" }).stale).toBe(true)
  })
})

describe("public pages, signed-in CTAs, chart placeholder (TEST5 C)", () => {
  it("contact/privacy/terms share the branded Meptor shell with footer", () => {
    for (const f of ["contact", "privacy", "terms"]) {
      expect(read(`src/app/(marketing)/${f}/page.tsx`), f).toContain("<PublicPage")
    }
    const shell = read("src/components/landing/PublicPage.tsx")
    expect(shell).toContain("<Wordmark")
    expect(shell).toContain("Meptor MIS")
    expect(shell).toContain('href="/privacy"')
    expect(shell).toContain('href="/terms"')
    expect(shell).toContain('href="/contact"')
  })
  it("signed-out CTAs are not rendered while the session is pending", () => {
    expect(read("src/lib/use-signed-in.ts")).toContain('"pending"')
    expect(read("src/components/landing/AccountCtas.tsx")).toContain('state === "pending"')
    expect(read("src/components/landing/AccountCtas.tsx")).toContain('useSignedInState() === "out"')
    expect(read("src/components/landing/Nav.tsx")).toContain('session === "pending"')
  })
  it("chart loading placeholder is labelled, not blank", () => {
    expect(read("src/components/charts.tsx")).toContain("Loading chart…")
    expect(read("src/components/dashboard/chart-card.tsx")).toContain("Loading chart…")
  })
  it("AI outstanding keeps recruitment income and BD invoices as separate ledgers", () => {
    const src = read("src/lib/assistant/retrieve.ts")
    expect(src).toContain("businessDevelopmentInvoices")
    expect(src).toContain("separate ledgers")
    expect(src).toContain("archived_at IS NULL")
  })
})
