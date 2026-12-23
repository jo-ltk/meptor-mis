/**
 * R10, 2026-12-23: vacancy CV-share prefill, quotation Reject/Expire refresh, both 404 pages,
 * phone toast/table/popover CSS, enquiry status after rejection, minor UI fixes.
 */
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const read = (p: string) => readFileSync(p, "utf8")

describe("R10 majors", () => {
  it("vacancy payloads carry employerLeadId and the panel prefills employer from the vacancy", () => {
    const service = read("src/lib/recruitment/service.ts")
    expect(service).toContain("employerLeadId: v.employerLeadId")
    expect(service).toContain("employerLeadId: x.vacancy.employerLeadId")
    const panel = read("src/app/(app)/dashboard/recruitment-panel.tsx")
    expect(panel).toContain("setEmployerId(x.employerLeadId)")
    expect(panel).toContain("if (v) setEmployerId(v.employerLeadId)")
    expect(panel).not.toContain('if (e.target.value) setEmployerId("")')
    expect(panel).toContain("Choose a vacancy or an employer to record this CV share.")
    expect(panel).toContain("scrollIntoView")
  })

  it("same-page saves refresh server components instead of leaving stale status", () => {
    const kit = read("src/components/form/form-kit.tsx")
    // R14: router.replace already re-reads the page; refresh only when no navigation happened.
    expect(kit).toContain("if (message) router.refresh()")
  })

  it("both not-found pages offer Try again", () => {
    expect(read("src/app/global-not-found.tsx")).toContain("Try again")
    expect(read("src/app/(app)/dashboard/not-found.tsx")).toMatch(/Try again|ReloadButton/)
  })

  it("useAction always resets pending", () => {
    const hook = read("src/lib/use-action.ts")
    expect(hook).not.toContain("if (mounted.current) setPending(false)")
  })
})

describe("R10 medium/minor", () => {
  it("rejected/expired quotation moves a Quoted enquiry to Follow-up Required when no live quote remains", () => {
    const q = read("src/lib/business-development/quotations.ts")
    expect(q).toContain('input.status === "Rejected" || input.status === "Expired"')
    expect(q).toContain('status: "Follow-up Required"')
    expect(q).toContain('eq(s.bdEnquiries.status, "Quoted")')
  })

  it("phone tables scroll, popovers are opaque, toast close stays on screen", () => {
    const css = read("src/app/(app)/globals.css")
    expect(css).toContain('table:not([data-slot="table"])')
    expect(css).toContain('[data-slot="popover-content"]')
    expect(css).toContain(".cn-toast [data-close-button]")
    expect(read("src/components/ui/sonner.tsx")).toContain("min(380px, calc(100vw - 32px))")
  })

  it("chevron rotation is scoped to its own trigger, ellipsis is consistent", () => {
    const kit = read("src/components/form/form-kit.tsx")
    expect(kit).toContain("group-data-open:rotate-180")
    expect(kit).not.toContain("in-data-open:rotate-180")
    expect(read("src/app/(app)/dashboard/admin/integrations/integrations-client.tsx")).not.toContain('"Saving..."')
  })

  it("archived records leave Recently viewed and the candidate dialog has no empty grid row", () => {
    expect(read("src/components/business-development/archive-action.tsx")).toContain("meptor:record-archived")
    expect(read("src/components/app-navbar.tsx")).toContain("meptor:record-archived")
    expect(read("src/app/(app)/dashboard/leads-table.tsx")).toContain('<LoadingTimeoutNotice className="lg:col-span-2"')
  })
})
