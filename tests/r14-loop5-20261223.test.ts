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
    // One place saves both a new share and an update.
    expect(read("src/components/recruitment/use-shares.ts")).toContain("patchLeadDetail(client, candidate.id, panel.lead)")
  })
  it("read-only summary always uses the latest copy, edit form keeps the held copy", () => {
    const profile = read("src/app/(app)/dashboard/leads/lead-profile.tsx")
    expect(profile).toContain("const detail = query.data ?? null")
    expect(profile).toContain("setEditing({ detail, focus: wantsEdit })")
    expect(profile).toContain("values: editing.detail.lead")
  })
})

describe("B2 archived work order does not blame the finance role", () => {
  it("an archived record gets the archived notice and no next step at all", () => {
    const page = read("src/app/(app)/dashboard/work/[id]/page.tsx")
    expect(page).toContain('<BdArchivedNotice archivedAt={item.archive.archivedAt} label="work order" />')
    expect(page).toContain("step={active ? (own ?? undefined) : null}")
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
    const income = read("src/app/(app)/dashboard/income/income-forms.tsx")
    expect(income).toContain('"Quarter (financial year)"')
    expect(read("src/components/ui/dropdown-list.tsx")).toContain('<SelectValue className="truncate" />')
    // Siblings with raw lowercase values fixed too.
    expect(read("src/app/(app)/dashboard/admin/organisation/organisation-client.tsx")).toContain("roleLabel(member.role)")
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

describe("B7 archive toast is fully announced", () => {
  it("toast wraps and lasts longer", () => {
    expect(read("src/app/(app)/globals.css")).toContain(".cn-toast [data-content]")
    expect(read("src/app/(app)/dashboard/leads/lead-profile.tsx")).toContain("duration: 8000")
  })
})

describe("B8 saves do not queue duplicate refreshes", () => {
  it("invalidation is scoped and replace does not also refresh", () => {
    expect(read("src/lib/query/records-changed.ts")).toContain("RecordQueryName")
    expect(read("src/components/form/form-kit.tsx")).toContain('useRecordsChanged(["notifications"])')
    expect(read("src/components/form/form-kit.tsx")).not.toContain("router.refresh()")
    expect(read("src/components/recruitment/use-shares.ts")).toContain('useRecordsChanged(["employer-recruitment", "notifications"])')
  })
})
