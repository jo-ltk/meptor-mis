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
    expect(route).toContain("ANSWER_TIMEOUT_MS = 8_000")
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
    // In-app popup, not window.confirm (auto-answered in iOS in-app browsers); dirty from real input.
    expect(kit).toContain("confirmDialog")
    expect(kit).not.toContain("window.confirm(")
    expect(kit).toContain("e.nativeEvent.isTrusted && !(e.target as HTMLElement).closest(")
    // The capture phase re-rendered the field before it read the keystroke: the first typed character was lost.
    expect(kit).not.toMatch(/on(Input|Change)Capture=/)
  })
  it("mobile header logo never shrinks; the name beside it wraps or drops out", () => {
    const nav = read("src/components/app-navbar.tsx")
    expect(nav).toContain("flex min-w-0 items-center sm:shrink-0 lg:hidden")
    expect(read("src/app/(app)/globals.css")).not.toContain("a:has(img) [data-brand-name]")
    expect(read("src/components/branding/sidebar-brand.tsx")).toContain("max-w-[5.5rem] shrink-0 object-contain")
    expect(nav).not.toContain("overflow-hidden sm:max-w-[55vw]")
    expect(read("src/components/branding/sidebar-brand.tsx")).toContain("whitespace-nowrap")
  })
  it("header logo mark is explicitly sized and exempt from the global img height rule", () => {
    const mark = read("src/components/brand-mark.tsx")
    expect(mark).toContain('data-brand-mark=""')
    expect(mark).toContain("h-5 max-h-5 w-[35px]")
    expect(mark).toContain("object-contain")
    expect(mark).toContain("sm:h-6 sm:max-h-6 sm:w-[42px]")
    const css = read("src/app/(app)/globals.css")
    expect(css).toContain('img:not([data-brand-mark])')
    expect(read("src/components/branding/sidebar-brand.tsx")).toContain("max-h-6")
  })
  it("AI answers never show raw asterisks", async () => {
    const { createElement } = await import("react")
    const { renderToStaticMarkup } = await import("react-dom/server")
    const { ChatMarkdown } = await import("@/components/assistant/chat-markdown")
    const html = renderToStaticMarkup(
      createElement(ChatMarkdown, {
        text: "**Total:** 5 *candidates* and ***3 joined***\n**Unclosed bold\n| Name | Stage |\n|---|---|\n| **Asha** | Interview |",
      }),
    )
    expect(html).not.toContain("*")
    expect(html).toContain("<strong")
    expect(html).toContain("Asha")
    expect(html).not.toContain("|")
  })
})
