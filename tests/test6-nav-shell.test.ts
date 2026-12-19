import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { actionsForRole, NAV, NAV_ACTIONS, PAGE_KEYWORDS, pagesForRole, paletteScore } from "@/lib/nav"
import { can, ROLES } from "@/lib/permissions"

// Line-ending agnostic (Windows checkouts are CRLF).
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n")
const hrefs = (groups: ReturnType<typeof pagesForRole>) => groups.flatMap((g) => g.items.map((i) => i.href))

describe("TEST6 #1 mobile navigation and page search", () => {
  it("lists every sidebar page the role may open, including the ones phones could not reach", () => {
    const admin = hrefs(pagesForRole("admin"))
    for (const href of [
      "/dashboard/vacancies",
      "/dashboard/admin/users",
      "/dashboard/admin/settings",
      "/dashboard/admin/archived",
      "/dashboard/admin/audit",
      "/dashboard/account/security",
    ])
      expect(admin, href).toContain(href)
    // Same as the sidebar: every NAV page the role can see (Organisation needs the organisation-level flag).
    const sidebarPages = NAV.flatMap((g) => g.items).filter((i) => !i.organisationPermission)
    expect(admin).toEqual(expect.arrayContaining(sidebarPages.map((i) => i.href)))
  })

  it("filters by role, organisation role, modules and environment", () => {
    for (const role of ROLES)
      for (const g of pagesForRole(role))
        for (const i of g.items)
          if (g.label !== "Account" && !i.organisationPermission) expect(can(role, i.permission), `${role} ${i.href}`).toBe(true)
    expect(hrefs(pagesForRole("viewer"))).not.toContain("/dashboard/admin/users")
    expect(hrefs(pagesForRole("employee"))).not.toContain("/dashboard/payments")
    expect(hrefs(pagesForRole("admin"))).not.toContain("/dashboard/admin/organisation")
    expect(hrefs(pagesForRole("viewer", { canViewOrganisation: true }))).toContain("/dashboard/admin/organisation")
    expect(hrefs(pagesForRole("admin", { unavailable: ["/dashboard/admin/backups"] }))).not.toContain("/dashboard/admin/backups")
    const noBd = hrefs(pagesForRole("admin", { enabled: ["recruitment", "hr-services"] }))
    expect(noBd).not.toContain("/dashboard/enquiries")
    expect(noBd).toContain("/dashboard/vacancies")
    // Account security is for everyone.
    for (const role of ROLES) expect(hrefs(pagesForRole(role))).toContain("/dashboard/account/security")
  })

  it("ranks a matching page name above the 'Search for … in' rows, which always stay listed", () => {
    const search = { value: "search:candidates", label: "Candidate leads" }
    const page = (title: string, href: string) => ({ value: `page:${href}`, label: title, keywords: PAGE_KEYWORDS[href] ?? [] })
    expect(paletteScore(page("Vacancies", "/dashboard/vacancies"), "vacancies")).toBeGreaterThan(paletteScore(search, "vacancies"))
    expect(paletteScore(page("Audit logs", "/dashboard/admin/audit"), "audit")).toBeGreaterThan(1)
    expect(paletteScore(page("User management", "/dashboard/admin/users"), "users")).toBeGreaterThan(1)
    expect(paletteScore(page("Archived records", "/dashboard/admin/archived"), "restore")).toBeGreaterThan(1)
    expect(paletteScore(page("Settings", "/dashboard/admin/settings"), "sett")).toBeGreaterThan(paletteScore(search, "sett"))
    expect(paletteScore(page("Vacancies", "/dashboard/vacancies"), "zzqx")).toBe(0)
    expect(paletteScore(page("User management", "/dashboard/admin/users"), "user man")).toBeGreaterThan(1)
    // A person's name does not drag in unrelated pages (no letters-in-order fuzzy match).
    expect(paletteScore(page("Companies", "/dashboard/companies"), "acme")).toBe(0)
    expect(paletteScore(page("Candidate leads", "/dashboard/candidates"), "asha")).toBe(0)
    expect(paletteScore(search, "anything at all")).toBe(1)
  })

  it("navbar search offers 'Go to' pages, closes on one Escape and starts empty", () => {
    const navbar = read("src/components/app-navbar.tsx")
    expect(navbar).toContain(
      "pagesForRole(user.role, { profile, enabled: enabledModules, disabledParts, unavailable, canViewOrganisation })",
    )
    expect(navbar).toContain("filter={paletteScore}")
    expect(navbar).toContain("<CommandGroupLabel className={PALETTE_LABEL}>Go to</CommandGroupLabel>")
    expect(navbar).toContain('kind === "page"')
    expect(navbar).not.toContain("keywords={[q]}")
    expect(navbar).toContain('if (event.key !== "Escape" || event.nativeEvent.isComposing) return')
    expect(navbar).toContain('if (!next) setQuery("")')
    // A fading backdrop no longer eats the first click after closing.
    expect(navbar).toContain("data-ending-style:pointer-events-none")
    // The mobile brand is not capped at 26vw (it cut the logo/wordmark at 375px).
    expect(navbar).not.toContain("max-w-[26vw]")
    const layout = read("src/app/(app)/dashboard/layout.tsx")
    expect(layout).toContain("unavailable={unavailableNavHrefs()}")
    expect(layout).toContain('canViewOrganisation={canOrg(active?.role, "org:view")}')
  })

  it("hamburger opens the drawer: the nav list does not close it when it mounts", () => {
    const sidebar = read("src/components/app-sidebar.tsx")
    expect(sidebar).toContain("const shownPath = useRef(rawPathname)")
    expect(sidebar).toContain("if (shownPath.current === rawPathname) return")
    expect(sidebar).not.toMatch(/useEffect\(\(\) => \{\n\s*if \(isMobile\) setOpenMobile\(false\)/)
    expect(sidebar).toContain("pagesForRole(role,")
  })

  it("dashboard 'Go to' lists every page (no curated subset)", () => {
    const page = read("src/app/(app)/dashboard/page.tsx")
    expect(page).not.toContain("QUICK_LINKS")
    expect(page).toContain(
      "pagesForRole(role, { profile: clientProfile(), enabled, unavailable: unavailableNavHrefs(), canViewOrganisation })",
    )
    expect(read("src/components/dashboard/sdk.tsx")).toContain("ICONS[item.icon] ?? NAV_ICONS[item.icon]")
  })

  it("+ New offers a vacancy, landing on the add form", () => {
    const vacancy = NAV_ACTIONS.find((a) => a.href === "/dashboard/vacancies#add-vacancy")
    expect(vacancy?.permission).toBe("imports:manage")
    expect(actionsForRole("admin").map((a) => a.href)).toContain("/dashboard/vacancies#add-vacancy")
    expect(actionsForRole("viewer")).toEqual([])
    expect(read("src/app/(app)/dashboard/vacancies/page.tsx")).toContain('id="add-vacancy"')
  })
})

describe("TEST6 #10 banner vs sticky header", () => {
  it("scrolling (route change, anchors, focus) stops below the sticky navbar", () => {
    const css = read("src/app/(app)/globals.css")
    // Next 16 layout-router reads html scroll-padding-top when deciding whether the new page top is visible.
    expect(css).toMatch(/html \{[^}]*scroll-padding-top: calc\(var\(--app-header-h\)/)
  })
})

describe("TEST6 #9 first click after closing an overlay", () => {
  it("the phone drawer's backdrop lets taps through while it slides out", () => {
    expect(read("src/components/ui/sidebar.tsx")).toContain("data-ending-style:pointer-events-none")
  })
})
