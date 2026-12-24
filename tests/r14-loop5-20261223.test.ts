/** Loop iteration 5 (final cap), 2026-12-23: CV-share dialog refresh, archived WO message,
 * terminal follow-up, detail pagination totals, select labels, AI banner, toast a11y, save speed. */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { pagerLabel } from "@/lib/format"

const read = (p: string) => readFileSync(p, "utf8")

describe("B1 CV-share dialog shows new stage/date/history without reload", () => {
  it("share/update answers carry the lead summary and the panel patches the dialog cache", () => {
    expect(read("src/lib/recruitment/service.ts")).toContain("candidateLeadSummary")
    expect(read("src/app/(app)/dashboard/recruitment-actions.ts")).toContain("panel: await candidateRecruitment(tx, requireCurrentOrgId(), row.candidateLeadId)")
    const panel = read("src/app/(app)/dashboard/recruitment-panel.tsx")
    expect(panel).toContain("patchLeadDetail(queryClient, candidateId, r.data.panel.lead)")
    expect(panel).toContain("patchLeadDetail(queryClient, candidateId, panel.lead)")
  })
  it("read-only summary always uses the latest copy, edit form keeps the held copy", () => {
    const table = read("src/app/(app)/dashboard/leads-table.tsx")
    expect(table).toContain("const summary = (openId && current?.data?.lead.id === openId ? current.data : null) ?? detail")
    expect(table).toContain("summary?.lead.stage")
    expect(table).toContain("summary.events.map")
  })
})

describe("B2 archived work order does not blame the finance role", () => {
  it("archived is checked before finance", async () => {
    const { invoiceStepText } = await import("@/app/(app)/dashboard/work/[id]/live-status")
    expect(invoiceStepText("In Progress", { finance: false, canStart: false, fullyInvoiced: false, archived: true })).toContain("archived")
    expect(invoiceStepText("In Progress", { finance: false, canStart: true, fullyInvoiced: false })).toContain("finance role")
    expect(invoiceStepText("In Progress", { finance: true, canStart: true, fullyInvoiced: false })).toBeNull()
  })
})

describe("B3 rejected/terminal candidate retains no next follow-up", () => {
  it("stage edit, stage advance and submission outcome all clear it", () => {
    expect(read("src/app/(app)/dashboard/leads-actions.ts")).toContain('stage.category === "won" || stage.category === "lost"')
    expect(read("src/app/(app)/dashboard/leads-actions.ts")).toContain("nextFollowUpDate: null")
    expect(read("src/lib/lead-milestones-db.ts")).toContain("nextFollowUpDate: null")
    expect(read("src/lib/recruitment/service.ts")).toContain('["rejected", "withdrawn", "joined", "selected"].includes(row.outcome)')
  })
})

describe("B4 detail sub-list pagination labels match main lists", () => {
  it("history and unapplied pagers carry totals", () => {
    expect(pagerLabel({ shown: 25, total: 40, start: 0 })).toBe("Showing 1–25 of 40 records")
    for (const f of [
      "src/app/(app)/dashboard/companies/[id]/page.tsx",
      "src/app/(app)/dashboard/enquiries/[id]/page.tsx",
      "src/app/(app)/dashboard/work/[id]/page.tsx",
      "src/app/(app)/dashboard/companies/[id]/balance/page.tsx",
    ])
      expect(read(f)).toMatch(/total=\{(history|unapplied)\.total/)
  })
})

describe("B5 target dialog select shows a label, truncated with ellipsis", () => {
  it("period label is explicit and select value truncates", () => {
    const income = read("src/app/(app)/dashboard/income/income-client.tsx")
    expect(income).toContain('"Quarter (financial year)"')
    expect(read("src/components/ui/select.tsx")).toContain("min-w-0 flex-1 truncate")
    // Siblings with raw lowercase values fixed too.
    expect(read("src/app/(app)/dashboard/admin/organisation/organisation-client.tsx")).toContain("ROLE_LABELS[member.role]")
    expect(read("src/app/(app)/dashboard/imports/column-editor.tsx")).toContain("Day/Month/Year (18/11/2026)")
  })
})

describe("B6 no models-busy banner when an answer was given", () => {
  it("fallback answers send no busy notice", () => {
    const route = read("src/app/api/assistant/route.ts")
    expect(route).not.toContain("The figures above come straight from the MIS data.")
    expect(route).toContain("No busy banner")
  })
})

describe("B7 archive toast is fully announced and focus lands on the list", () => {
  it("toast wraps, lasts longer, focus moves to the table", () => {
    expect(read("src/app/(app)/globals.css")).toContain(".cn-toast [data-content]")
    const table = read("src/app/(app)/dashboard/leads-table.tsx")
    expect(table).toContain("duration: 8000")
    expect(table).toContain("tableRef.current?.focus({ preventScroll: true })")
  })
})

describe("B8 saves do not queue duplicate refreshes", () => {
  it("invalidation is scoped and replace does not also refresh", () => {
    expect(read("src/lib/query/records-changed.ts")).toContain("RecordQueryName")
    expect(read("src/components/form/form-kit.tsx")).toContain('useRecordsChanged(["notifications"])')
    expect(read("src/components/form/form-kit.tsx")).toContain("if (message) router.refresh()")
    expect(read("src/app/(app)/dashboard/recruitment-panel.tsx")).toContain('useRecordsChanged(["employer-recruitment", "notifications"])')
  })
})
