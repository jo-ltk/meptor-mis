import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

describe("UI misc + speed fix round 3", () => {
  it("get-started form is fully disabled when signup is off, with the notice up top", () => {
    const src = read("src/components/auth/DemoStartForm.tsx")
    // Every field and control, not just the submit button.
    expect(src.match(/disabled=\{!signupEnabled\}/g)?.length).toBeGreaterThanOrEqual(8)
    expect(src).toContain('id="demo-signup-disabled"')
    expect(src.indexOf("demo-signup-disabled")).toBeLessThan(src.indexOf('name="name"'))
    expect(src).toContain("if (!signupEnabled) return")
  })

  it("landing labels never show garbled scramble frames", () => {
    const src = read("src/lib/motion/landing-motion.ts")
    expect(src).not.toContain("GLYPHS")
    expect(src).not.toContain("Math.random() * GLYPHS")
    expect(src).toContain("setText(el, txt)")
  })

  it("sidebar nav scrolls visibly instead of clipping items behind a hidden scrollbar", () => {
    const src = read("src/components/ui/sidebar.tsx")
    expect(src).toContain("overflow-y-auto overscroll-contain")
    expect(src).toContain("[scrollbar-width:thin]")
    expect(src).not.toContain('"no-scrollbar flex min-h-0 flex-1')
    expect(read("src/components/sidebar-glass-widget.tsx")).toContain("[@media(max-height:1024px)]:hidden")
  })

  it("toasts sit below menus but above dialogs, and below the navbar", () => {
    expect(read("src/components/ui/sonner.tsx")).toContain("zIndex: 70")
    expect(read("src/components/ui/sonner.tsx")).toContain("offset={{ top: 72")
    for (const f of ["dropdown-menu", "popover", "select", "tooltip"]) {
      expect(read(`src/components/ui/${f}.tsx`)).toContain("z-[80]")
    }
    expect(read("src/components/sdk/styles.ts")).toContain('POPUP = cn("z-[80]')
  })

  it("candidate/global search filters live (debounced) and syncs external query changes", () => {
    const input = read("src/components/business-development/live-search-input.tsx")
    expect(input).toContain("delay = 300")
    expect(input).toContain("value={value}")
    expect(input).toContain("setPushed(query)")
    // The lead list wraps it so rows on screen narrow at once while the server search runs.
    expect(read("src/app/(app)/dashboard/lead-module.tsx")).toContain("<LeadSearchBox")
    expect(read("src/app/(app)/dashboard/lead-search.tsx")).toContain("<LiveSearchInput")
    // Palette prefetches the first target once the query settles.
    expect(read("src/components/app-navbar.tsx")).toContain("router.prefetch(searchHref(firstTarget, q))")
    // Sidebar links: prefetch={false} + single intent prefetch. Warming all ~29 links on mount
    // burst the session pool (15 backends/role, max 1/instance) and made the server busy/slow.
    const sidebar = read("src/components/app-sidebar.tsx")
    expect(sidebar).toContain("prefetch={false}")
    expect(sidebar).not.toContain("prefetch={true}")
    expect(sidebar).toContain("warmOnHover(item.href)")
  })

  it("candidate add: gates one after another, stages+sources only, hero not blocked by the form load", () => {
    const src = read("src/app/(app)/dashboard/candidates/new/page.tsx")
    expect(src).toMatch(/await requirePage\("imports:manage"\)\s+await requireModulePage\("recruitment"\)\s+await requirePartPage\("candidates"\)/)
    expect(src).not.toContain("getConfig(")
    expect(src.indexOf("<PageHero")).toBeLessThan(src.indexOf("<Suspense"))
  })

  it("meta ads: both report contexts start in parallel instead of two sequential engine loads", () => {
    const src = read("src/app/(app)/dashboard/ads-module.tsx")
    expect(src).toContain("void reportContext(searchParams, { platform }).catch(() => {})")
    expect(src).toContain("void reportContext(searchParams, { platform, leadTypes: [tab.type], money: false }).catch(() => {})")
    const panel = read("src/app/(app)/dashboard/ad-spend-panel.tsx")
    // One transaction per request (both render passes share it); the data mode comes with the report context.
    expect(panel).toContain("organisationPageData(\"ad-spend\", ctx.user")
  })

  it("vacancies/users pending migration shows the setup card with GitHub link, steps and copy button", () => {
    const card = read("src/components/setup-pending-card.tsx")
    expect(card).toContain("https://github.com/jo-ltk/meptor-mis/blob/main/docs/production/APPLY-0052-0055.sql")
    expect(card).toContain("Copy admin steps")
    expect(card).toContain("journal_rows_0052_0055 = 4")
    expect(card).not.toContain("journal_rows_0052_0056")
    expect(read("src/app/(app)/dashboard/vacancies/page.tsx")).toContain("<SetupPendingCard")
    expect(read("src/app/(app)/dashboard/admin/users/page.tsx")).toContain("<SetupPendingCard")
  })
})
