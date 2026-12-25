/** Loop iteration 4, 2026-12-23: quotation refresh, archived mutations, Cancel dirty, stage history, copy, pagination. */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { pagerLabel } from "@/lib/format"
import { highestMilestoneStage } from "@/lib/lead-milestones"
import { quotationStatusChanged, shownQuotationStatus } from "@/lib/quotation-sent"
import { dedupeStageEvents } from "@/lib/stage-history"
import { SAVED } from "@/lib/saved-message"

const read = (p: string) => readFileSync(p, "utf8")

describe("T1 every quotation transition refreshes in-page", () => {
  it("shown status follows Sent/Rejected/Expired recorded in this tab, server terminal wins", () => {
    quotationStatusChanged("q-expire", "Expired")
    expect(shownQuotationStatus("q-expire", "Sent")).toBe("Expired")
    expect(shownQuotationStatus("q-expire", "Draft")).toBe("Expired")
    quotationStatusChanged("q-sent", "Sent")
    expect(shownQuotationStatus("q-sent", "Draft")).toBe("Sent")
    // A later server status at a further step always wins over an earlier entry.
    expect(shownQuotationStatus("q-sent", "Accepted")).toBe("Accepted")
    expect(shownQuotationStatus("q-other", "Draft")).toBe("Draft")
  })
  it("Reject/Expire/Accept record the result and the page refreshes until confirmed", () => {
    expect(read("src/app/(app)/dashboard/quotations/[id]/quotation-decision-form.tsx")).toContain(
      'quotationStatusChanged(id, String(form.get("status") ?? ""))',
    )
    expect(read("src/components/business-development/steps.tsx")).toContain('quotationStatusChanged(quotationId, "Accepted")')
    expect(read("src/app/(app)/dashboard/quotations/quotation-status.tsx")).toContain("useRefreshUntilConfirmed(router, shown !== status)")
    // Same-page saves generally get a second redraw if the first refresh landed stale.
    expect(read("src/components/form/form-kit.tsx")).toContain("window.location.pathname === startPath) router.refresh()")
  })
})

describe("T2 archived records offer no mutations", () => {
  it("detail pages hide payment/edit/decision actions and say why", () => {
    const invoice = read("src/app/(app)/dashboard/invoices/[id]/page.tsx")
    expect(invoice).toContain("!d.archive.archivedAt && d.outstandingMinor > 0")
    expect(invoice).toContain("!d.archive.archivedAt && !d.allocations.length")
    for (const f of [
      "src/app/(app)/dashboard/companies/[id]/page.tsx",
      "src/app/(app)/dashboard/enquiries/[id]/page.tsx",
      "src/app/(app)/dashboard/quotations/[id]/page.tsx",
      "src/app/(app)/dashboard/work/[id]/page.tsx",
      "src/app/(app)/dashboard/payments/new/page.tsx",
    ]) {
      expect(read(f), f).toContain("BdArchivedNotice")
      expect(read(f), f).toContain("archivedAt")
    }
    expect(read("src/components/business-development/shared.tsx")).toContain("is archived, so it cannot be changed")
    // Server side already refuses (assertActive); UI now matches.
    expect(read("src/lib/business-development/payments.ts")).toContain('assertActive("invoice", invoice.id)')
  })
})

describe("T3 Cancel with no edits does not warn", () => {
  it("dirty means values differ from the opening baseline, not an event bubbled", () => {
    const kit = read("src/components/form/form-kit.tsx")
    expect(kit).toContain("const baseline = useRef<FormValues | null>(null)")
    expect(kit).toContain("Object.entries(baseline.current).some")
    expect(kit).not.toContain("onInput={() => setDirty(true)}")
    expect(kit).toContain("e.nativeEvent.isTrusted")
  })
})

describe("T4 stage history duplicates/orphans", () => {
  it("one row per arrival: strongest source wins, inferred duplicates dropped", () => {
    const ev = (stage: string, source: string, date: string) => ({ stage, source, date, from: null, imported: false })
    const out = dedupeStageEvents([
      ev("New Enquiry", "baseline", "2026-12-20"),
      ev("CV Shared", "inferred", "2026-12-23"),
      ev("CV Shared", "confirmed", "2026-12-22"),
      ev("Selected", "observed", "2026-12-23"),
      ev("Selected", "confirmed", "2026-12-23"),
      ev("Interview", "inferred", "2026-12-23"),
    ])
    expect(out.map((e) => `${e.stage}:${e.source}`)).toEqual([
      "New Enquiry:baseline",
      "CV Shared:confirmed",
      "Selected:confirmed",
      "Interview:inferred",
    ])
  })
  it("a joining date advances the stage instead of orphaning a Joined row", () => {
    const stages = [
      { dateField: "selection_date", rank: 8 },
      { dateField: "joining_date", rank: 9 },
      { dateField: null, rank: 1 },
    ]
    expect(highestMilestoneStage(stages, { joining_date: "2026-12-23" })?.rank).toBe(9)
    expect(highestMilestoneStage(stages, {})).toBeNull()
    for (const f of ["src/app/(app)/dashboard/leads-actions.ts", "src/app/(app)/dashboard/candidate-actions.ts"])
      expect(read(f), f).toContain("stageForMilestones(")
    expect(read("src/lib/lead-milestones-db.ts")).toContain('eq(s.leadStageEvents.eventSource, "inferred")')
  })
})

describe("T5 copy", () => {
  it("created/updated toasts use the same form; sidebar label is an action; 404 has no Login", () => {
    expect(SAVED.created).toBe("Record created.")
    expect(SAVED.updated).toContain("Record updated.")
    expect(read("src/components/sidebar-scroll.tsx")).toContain('"Show more pages"')
    expect(read("src/app/global-not-found.tsx")).not.toContain('href="/login"')
    expect(read("src/app/global-not-found.tsx")).toContain("Try again")
  })
})

describe("T6 one pagination format", () => {
  it("always Showing X–Y of Z records when the position is known", () => {
    expect(pagerLabel({ shown: 50, total: 163, start: 0 })).toBe("Showing 1–50 of 163 records")
    expect(pagerLabel({ shown: 50, total: 163, start: 50 })).toBe("Showing 51–100 of 163 records")
    expect(pagerLabel({ shown: 1, total: 1, start: 0 })).toBe("Showing 1–1 of 1 record")
    expect(pagerLabel({ shown: 50, total: 163, laterPage: true })).toBe("Showing 50 records on this page of 163 records")
    expect(pagerLabel({ shown: 25 })).toBe("Showing 1–25 records")
    expect(pagerLabel({ shown: 25, laterPage: true })).toBe("Showing 25 records on this page")
    const shared = read("src/components/business-development/shared.tsx")
    expect(shared).toContain("pagerLabel({ shown, total, start, laterPage: !!prevCursor })")
    expect(shared).not.toContain("in total`")
  })
})
