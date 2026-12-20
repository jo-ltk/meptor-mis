import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { auditDetailLines } from "@/lib/audit-format"
import { candidateInput } from "@/lib/entry-validation"

const read = (p: string) => readFileSync(p, "utf8")

describe("ultimate QA fixes", () => {
  it("dashboard alias redirects exist for guessed sidebar hrefs", () => {
    const cfg = read("next.config.ts")
    for (const alias of ["work-orders", "import-history", "org", "users", "settings", "branding", "modules", "audit", "archived", "security"])
      expect(cfg).toContain(`/dashboard/${alias}`)
  })
  it("chart and AI time boxes are short", () => {
    expect(read("src/components/charts.tsx")).toContain("CHART_SLOW_MS = 3_000")
    const route = read("src/app/api/assistant/route.ts")
    expect(route).toContain("PLANNER_TIMEOUT_MS = 4_000")
    expect(route).toContain("ANSWER_TIMEOUT_MS = 12_000")
  })
  it("emoji and extra spaces are cleaned, huge text warns clearly", () => {
    const ok = candidateInput.safeParse({
      name: "  Arun   😀  Kumar ", enquiryDate: "2026-12-20", sourceId: "1", stageId: "1",
      phone: "", email: "", jobRole: "", location: "", assignedTo: "", notes: "",
    })
    expect(ok.success && ok.data.name).toBe("Arun 😀 Kumar")
    const big = candidateInput.safeParse({
      name: "x".repeat(500), enquiryDate: "2026-12-20", sourceId: "1", stageId: "1",
      phone: "", email: "", jobRole: "", location: "", assignedTo: "", notes: "",
    })
    expect(!big.success && big.error.issues[0].message).toContain("Too long")
  })
  it("audit diff is never empty", () => {
    expect(auditDetailLines({ changes: {} })[0]).toMatchObject({ label: "Changes" })
    expect(auditDetailLines({ before: { a: 1 }, after: { a: 1 } }).length).toBeGreaterThan(0)
  })
  it("cancel warns on unsaved changes and refresh warns", () => {
    const kit = read("src/components/form/form-kit.tsx")
    expect(kit).toContain("unsaved changes")
    expect(kit).toContain("beforeunload")
  })
})
