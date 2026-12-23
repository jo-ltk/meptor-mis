/** Loop iteration 2, 2026-12-23: stale server action, CV-share card/stage, history, AI filler, nav, payments. */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { isStaleServerAction, STALE_ACTION_MESSAGE } from "@/lib/stale-action"
import { saveFailureMessage } from "@/lib/entry-validation"
import { figureQuestion } from "@/lib/assistant/figure-question"
import { navPathFor } from "@/lib/nav"

const read = (p: string) => readFileSync(p, "utf8")

describe("B1 stale server action recovery", () => {
  it("recognises the deploy-mismatch error and explains it plainly", () => {
    const e = new Error('Server Action "abc123" was not found on the server.')
    expect(isStaleServerAction(e)).toBe(true)
    expect(saveFailureMessage(e)).toBe(STALE_ACTION_MESSAGE)
    expect(isStaleServerAction(new Error("duplicate"))).toBe(false)
  })
  it("forms keep entries across the one reload; button actions reload too", () => {
    const kit = read("src/components/form/form-kit.tsx")
    expect(kit).toContain("storeFormDraft(startPath, data)")
    expect(kit).toContain("peekFormDraft(pathname)")
    expect(read("src/lib/use-action.ts")).toContain("reloadForStaleAction()")
  })
})

describe("B2/B4/B5 CV sharing", () => {
  it("history card controls stack in narrow sheets instead of overlapping", () => {
    const panel = read("src/app/(app)/dashboard/recruitment-panel.tsx")
    expect(panel).toContain("min-[560px]:grid-cols-2")
    expect(panel).not.toContain("sm:grid-cols-[1fr_1fr_auto_auto]")
  })
  it("sharing/interview advances candidate stage forward only", () => {
    const service = read("src/lib/recruitment/service.ts")
    expect(service).toContain('advanceLeadStage(db, organisationId, row.candidateLeadId, "candidate", "cv_shared", row.sharedDate)')
    const milestones = read("src/lib/lead-milestones-db.ts")
    expect(milestones).toContain('current.category !== "open" || target.rank <= current.rank')
  })
  it("stage history same-date rows order by stage rank", () => {
    expect(read("src/app/(app)/dashboard/leads-actions.ts")).toContain("asc(s.stageDefinitions.rank)")
  })
})

describe("B3/B6/B7/B8/B9/B10/B11", () => {
  it("stacked toasts expand with close inside each toast", () => {
    expect(read("src/components/ui/sonner.tsx")).toContain("expand")
    expect(read("src/app/(app)/globals.css")).toContain("[data-sonner-toast] [data-close-button]")
  })
  it("enquiry status transitions write change history in every workflow", () => {
    for (const f of ["enquiries", "quotations"]) expect(read(`src/lib/business-development/${f}.ts`)).toContain("recordEnquiryStatus(tx")
  })
  it("AI does not report 'paid' as not used in a multi-part income question", () => {
    const q = figureQuestion("candidates, employers, quotes and income paid", undefined, "2026-12-23")
    expect(q?.unused ?? []).not.toContain("paid")
  })
  it("intent flows highlight one sidebar item", () => {
    expect(navPathFor("/dashboard/enquiries", null, "quotation")).toBe("/dashboard/quotations")
    expect(read("src/components/app-sidebar.tsx")).toContain("aria-current={!effectivePendingHref")
  })
  it("recently viewed section comes from the href, not the previous page", () => {
    const nav = read("src/components/app-navbar.tsx")
    expect(nav).toContain("section: loc.section, area: loc.module")
    expect(nav).toContain("window.location.pathname !== pathname")
  })
  it("vacancy tab switch shows loading instead of the old tab", () => {
    expect(read("src/app/(app)/dashboard/vacancies/loading.tsx")).toContain("PageSkeleton")
  })
  it("reversed payment keeps archive action; same-page save refreshes at once", () => {
    const page = read("src/app/(app)/dashboard/payments/page.tsx")
    expect(page).toContain("x.reversal ?")
    expect(read("src/components/form/form-kit.tsx")).toContain("const samePage")
  })
  it("partials: branding space, ellipsis, sticky dialog column, name wrap", () => {
    expect(read("src/components/branding/sidebar-brand.tsx")).toContain('Meptor</span>{" "}<span')
    expect(read("src/components/form/form-kit.tsx")).not.toContain("Saving...")
    const table = read("src/app/(app)/dashboard/leads-table.tsx")
    expect(table).toContain("lg:sticky")
    expect(table).toContain("[overflow-wrap:anywhere]")
  })
})
