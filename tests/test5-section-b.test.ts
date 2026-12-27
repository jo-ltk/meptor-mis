import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

describe("TEST5 section B", () => {
  it("signed-in visitors go to the dashboard from request-demo / get-started, never the contact loop", () => {
    const hook = read("src/lib/use-signed-in.ts")
    expect(hook).toContain("useRedirectSignedInToDashboard")
    expect(hook).toContain("window.location.replace(siteConfig.routes.dashboard)")
    // Both public forms use it (request-demo + lead-form get-started via DemoScreen, sign-up via DemoStartForm).
    expect(read("src/components/auth/DemoScreen.tsx")).toContain("useRedirectSignedInToDashboard()")
    expect(read("src/components/auth/DemoStartForm.tsx")).toContain("useRedirectSignedInToDashboard()")
    // Sign-up off no longer server-redirects to /contact (contact linked straight back here).
    for (const page of ["src/app/(marketing)/get-started/page.tsx", "src/app/(marketing)/start-demo/page.tsx"]) {
      expect(read(page)).not.toContain('redirect("/contact")')
    }
    // Contact collapses to one "Open dashboard" CTA when signed in.
    const contact = read("src/app/(marketing)/contact/page.tsx")
    expect(contact).toContain("AccountCta")
    expect(contact).toContain("SignedOutOnly")
  })

  it("first sidebar click navigates: single intent prefetch (no 29-link burst), no drawer-close on the click", () => {
    const sidebar = read("src/components/app-sidebar.tsx")
    // Server-busy fix: prefetch={true} on every link burst the session pool. Links are
    // prefetch={false}; only the pointed-at link is warmed (hover dwell / focus / touch).
    expect(sidebar).toContain("prefetch: false")
    expect(sidebar).not.toContain("prefetch={true}")
    expect(sidebar).toContain("router.prefetch(href)")
    // Drawer closes when navigation lands (pathname effect), not inside the link onClick – and only on a path
    // *change*: the list mounts with the drawer, so a mount-time close made the hamburger dead (TEST6).
    expect(sidebar).toContain("if (drawerPathRef.current !== null && drawerPathRef.current !== rawPathname) setOpenMobile(false)")
    // Tooltip trigger wraps the link only when collapsed on desktop, where the tooltip can show.
    const ui = read("src/components/ui/sidebar.tsx")
    expect(ui).toContain('const showTooltip = !!tooltip && state === "collapsed" && !isMobile')
    expect(ui).toContain("render: !showTooltip ? render : <TooltipTrigger render={render} />")
  })

  it("speed: grouped gates, light loading shell, chart placeholders sized like ChartCard", () => {
    const session = read("src/lib/session.ts")
    expect(session).toContain("const [hasOrganisation, enrolmentRequired, moduleEnabled] = await Promise.all([")
    expect(read("src/app/(app)/dashboard/layout.tsx")).toMatch(/await Promise\.all\(\[\s*enabledModulesFor\(user\),\s*disabledPartsFor\(user\)/)
    expect(read("src/app/(app)/dashboard/vacancies/page.tsx").replace(/\r\n/g, "\n")).toMatch(
      /await requirePage\("leads:view"\)\n\s*await requireModulePage\("recruitment"\)/,
    )
    // The boundary wrapping every sub-route is not a full fake dashboard any more.
    const loading = read("src/app/(app)/dashboard/loading.tsx")
    expect(loading).toContain("cards={4} charts={2}")
    expect(loading).not.toContain("cards={8}")
    const skeleton = read("src/components/page-skeleton.tsx")
    expect(skeleton).not.toContain("Mascot")
    expect(skeleton).toContain('className="h-[180px] w-full rounded-lg md:h-[220px]"')
    // Legend row reserved under the plot, matching ChartCard.
    expect(skeleton).toContain("mt-3 flex gap-4")
  })

  it("archive dialog: fresh reason/scroll per opening, no stale rows, pagination clamps, ?lead drops in place", () => {
    const confirm = read("src/components/confirm-dialog.tsx")
    expect(confirm).toContain("key={state.payload.nonce}")
    expect(confirm).toContain("nonce: ++nonce")
    const profile = read("src/app/(app)/dashboard/leads/lead-profile.tsx")
    // Edit form keyed by record + version (same-version records must not share field values).
    expect(profile).toContain("key={`${editing.detail.lead.id}:${editing.detail.lead.version}`}")
    // Scroll container keyed by record and tab; optimistic hides cleared when fresh server rows arrive.
    expect(profile).toContain('scrollKey={`${id}:${editing ? "edit" : tab}`}')
    const leads = read("src/app/(app)/dashboard/leads/use-lead-list.ts")
    expect(leads).toContain("if (served !== seenRows)")
    // ?lead is dropped without a scroll reset.
    expect(leads).toContain('url.searchParams.delete("lead")')
    expect(leads).toContain("{ scroll: false }")
    expect(read("src/app/(app)/dashboard/admin/archived/archived-table.tsx")).toContain("if (data !== seenData)")
    // Controlled pagination: page survives refreshes, clamps when the last row leaves.
    const table = read("src/components/data-table.tsx")
    expect(table).toContain("onPaginationChange: setPagination")
    expect(table).toContain("if (pageIndex > lastPage)")
  })

  it("stale toast does not follow the user across pages", () => {
    const sonner = read("src/components/ui/sonner.tsx")
    expect(sonner).toContain("usePathname()")
    // TEST6: dismissal is per toast, so `persist:` toasts survive navigation (see tests/test6-shared-ui.test.ts).
    expect(sonner).toContain("toast.dismiss(t.id)")
  })

  it("sidebar clock stays out of the nav's way and the role chip is not duplicated", () => {
    const clock = read("src/components/sidebar-scene.tsx")
    // It takes the room the pages leave, and keeps its place at the bottom when they are many.
    expect(clock).toContain("min-h-38 flex-1 [container-type:size]")
    expect(clock).toContain("[@container(min-height:9rem)]:block")
    const switcher = read("src/components/organisation-switcher.tsx")
    expect(switcher).not.toContain("<Badge")
    // The role is still available: in the dropdown list (and under the user's name below).
    expect(switcher).toContain("{org.role}")
  })
})
