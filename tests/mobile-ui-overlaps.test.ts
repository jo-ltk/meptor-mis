import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { candidateInput } from "@/lib/entry-validation"

const read = (p: string) => readFileSync(p, "utf8")

describe("mobile UI overlap fixes (2026-12-19)", () => {
  it("candidate job role / location keep internal spaces (only ends trimmed)", () => {
    const r = candidateInput.safeParse({
      name: "Priya Nair",
      enquiryDate: "2026-12-19",
      sourceId: "1",
      stageId: "2",
      phone: "",
      email: "",
      jobRole: "  Staff nurse  ",
      location: " Kochi, Kerala ",
      assignedTo: "",
      notes: "",
    })
    expect(r.success).toBe(true)
    if (r.success) {
      expect(r.data.jobRole).toBe("Staff nurse")
      expect(r.data.location).toBe("Kochi, Kerala")
    }
  })

  it("KPI figures render final value, no count-up transient", () => {
    const src = read("src/components/fun/count-up.tsx")
    expect(src).not.toContain("requestAnimationFrame")
    expect(src).not.toContain("IntersectionObserver")
  })

  it("selects do not overlay their trigger/fields; stage label is explicit", () => {
    expect(read("src/components/ui/select.tsx")).toContain("alignItemWithTrigger = false")
    const kit = read("src/components/form/form-kit.tsx")
    expect(kit).toContain('presentation="auto"')
    expect(kit).toContain("label={o.label}")
    expect(kit).toMatch(/<SelectValue\s+placeholder=\{placeholder\}/)
  })

  it("dialogs and tables can shrink instead of clipping on phones", () => {
    expect(read("src/components/ui/dialog.tsx")).toContain("grid-cols-[minmax(0,1fr)]")
    expect(read("src/components/ui/table.tsx")).toContain("max-w-full min-w-0 overflow-x-auto")
  })

  it("hero glow is reduced on phones and content sits above it", () => {
    const css = read("src/app/(app)/globals.css")
    expect(css).toContain("@media (max-width: 767px)")
    expect(css).toContain("scroll-padding-bottom: 6rem")
    expect(read("src/components/page-hero.tsx")).toContain("relative z-10 flex flex-wrap items-start")
  })

  it("validation toasts are replaced/dismissed, not left stale", () => {
    expect(read("src/components/ui/sonner.tsx")).toContain("duration={TOAST_MS}")
    // The spend popup says it beside the field, and typing takes it away.
    expect(read("src/app/(app)/dashboard/ad-spend-dialog.tsx")).toContain("setProblem(null)")
  })
})
