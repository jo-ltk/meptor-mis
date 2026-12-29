import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import {
  ACCOUNT_NAV,
  actionsForRole,
  NAV,
  openInDrawer,
  NAV_ACTIONS,
  PAGE_KEYWORDS,
  pagesForRole,
  paletteScore,
  sidebarRows,
  type NavRow,
} from "@/lib/nav"
import { can, ROLES } from "@/lib/permissions"

// Line-ending agnostic (Windows checkouts are CRLF).
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n")
/** The addresses of the bottom bar phones had until 2026-12-27: five daily pages, topped up from the rest. */
function oldBottomBar(rows: NavRow[]) {
  const daily = ["candidates", "employers", "follow-ups", "business-development", "income"].map((x) => `/dashboard/${x}`)
  const main = rows.flatMap((r) => (r.href ? [r.href] : []))
  return [
    ...daily.filter((x) => main.includes(x)),
    ...main.filter((x) => !daily.includes(x)),
    ...rows.flatMap((r) => r.items.map((i) => i.href)),
  ].slice(0, 5)
}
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
    // Same as the sidebar: every NAV page the role can see (Organisation needs the organisation-level flag; Staff with work get My day, first.
    const sidebarPages = NAV.flatMap((g) => g.items).filter((i) => !i.organisationPermission && !i.hideFor?.includes("admin"))
    expect(admin.slice(0, 2)).toEqual(["/dashboard/my-day", "/dashboard"])
    for (const role of ["manager", "recruiter", "employee"] as const) expect(hrefs(pagesForRole(role))[0]).toBe("/dashboard/my-day")
    // A Viewer changes nothing, so has no day of their own.
    expect(hrefs(pagesForRole("viewer"))).not.toContain("/dashboard/my-day")
    expect(admin).toEqual(expect.arrayContaining(sidebarPages.map((i) => i.href)))
  })

  it("filters by role, organisation role, modules and environment", () => {
    for (const role of ROLES)
      for (const g of pagesForRole(role))
        for (const i of g.items)
          if (g.label !== "Account" && !i.organisationPermission)
            expect(can(role, i.permission) || (!!i.orPermission && can(role, i.orPermission)), `${role} ${i.href}`).toBe(true)
    expect(hrefs(pagesForRole("recruiter"))).toEqual([
      "/dashboard/my-day",
      "/dashboard/candidates",
      "/dashboard/employers",
      "/dashboard/vacancies",
      "/dashboard/follow-ups",
      "/dashboard/account/security",
    ])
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
    const search = { value: "search:candidates", label: "Candidates" }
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
    expect(paletteScore(page("Candidates", "/dashboard/candidates"), "asha")).toBe(0)
    expect(paletteScore(search, "anything at all")).toBe(1)
  })

  it("navbar search offers 'Go to' pages, closes on one Escape and starts empty", () => {
    const navbar = read("src/components/app-navbar.tsx")
    expect(navbar).toContain(
      "pagesForRole(user.role, { profile, enabled: enabledModules, disabledParts, unavailable, canViewOrganisation })",
    )
    const palette = read("src/components/search-palette.tsx")
    expect(palette).toContain("filter={paletteScore}")
    expect(palette).toContain("<CommandGroupLabel className={PALETTE_LABEL}>Go to</CommandGroupLabel>")
    expect(palette).toContain('kind === "page"')
    expect(palette).not.toContain("keywords={[q]}")
    expect(palette).toContain('if (event.key !== "Escape" || event.nativeEvent.isComposing) return')
    // A new one, with an empty search, each time it opens.
    expect(navbar).toContain("setOpened(opened + 1)")
    expect(navbar).toContain("<Palette key={opened}")
    // A fading backdrop no longer eats the first click after closing.
    expect(navbar).toContain("data-ending-style:pointer-events-none")
    // The mobile brand is not capped at 26vw (it cut the logo/wordmark at 375px).
    expect(navbar).not.toContain("max-w-[26vw]")
    const layout = read("src/app/(app)/dashboard/layout.tsx")
    expect(layout).toContain("unavailable: unavailableNavHrefs(serverEnv)")
    expect(layout).toContain('canViewOrganisation: canOrg(active?.role, "org:view")')
  })

  it("hamburger opens the drawer: the nav list does not close it when it mounts", () => {
    const sidebar = read("src/components/app-sidebar.tsx")
    expect(sidebar).toContain("drawerPathRef.current !== null && drawerPathRef.current !== rawPathname")
    expect(sidebar).not.toMatch(/useEffect\(\(\) => \{\n\s*if \(isMobile\) setOpenMobile\(false\)/)
    expect(sidebar).toContain("pagesForRole(role,")
  })

  it("dashboard 'Go to' lists every page (no curated subset)", () => {
    const page = read("src/app/(app)/dashboard/page.tsx")
    expect(page).not.toContain("QUICK_LINKS")
    expect(page).toContain(
      "pagesForRole(role, { profile: clientProfile(serverEnv), enabled, unavailable: unavailableNavHrefs(serverEnv), canViewOrganisation })",
    )
    expect(read("src/components/dashboard/quick-actions-menu.tsx")).toContain("ICONS[item.icon] ?? NAV_ICONS[item.icon]")
  })

  it("+ New offers a vacancy, landing on the add form", () => {
    const vacancy = NAV_ACTIONS.find((a) => a.href === "/dashboard/vacancies?add=1")
    expect(vacancy?.permission).toBe("leads:edit")
    expect(actionsForRole("admin").map((a) => a.href)).toContain("/dashboard/vacancies?add=1")
    expect(actionsForRole("viewer")).toEqual([])
    expect(read("src/app/(app)/dashboard/vacancies/page.tsx")).toContain('first(sp.add) ? "add"')
  })
})

describe("short sidebar and phone tabs", () => {
  const titles = (rows: NavRow[]) => rows.map((r) => r.title)
  const everyPage = (rows: NavRow[]) => rows.flatMap((r) => [...(r.href ? [r.href] : []), ...r.items.map((i) => i.href)])

  it("shows the daily pages in order, then More under three headings", () => {
    const rows = sidebarRows(pagesForRole("admin", { canViewOrganisation: true }), "admin")
    const daily = ["My day", "Dashboard", "Candidates", "Employers", "Vacancies", "Follow-ups", "Business Development"]
    expect(titles(rows)).toEqual([...daily, "Finance", "More"])
    expect(new Set(rows.at(-1)!.items.map((i) => i.section))).toEqual(new Set(["Services and ads", "Reports and Excel", "Admin"]))
  })

  it("gives Finance a line of its own only to those who make invoices, and puts a single other page under More too", () => {
    const viewer = sidebarRows(pagesForRole("viewer"), "viewer")
    expect(titles(viewer)).not.toContain("Finance")
    expect(viewer.at(-1)).toMatchObject({ title: "More" })
    expect(viewer.at(-1)!.items.find((i) => i.href === "/dashboard/income")).toMatchObject({ section: "Finance" })
    expect(titles(sidebarRows(pagesForRole("employee", { canViewOrganisation: true }), "employee"))).toEqual([
      "My day",
      "Follow-ups",
      "Business Development",
      "More",
    ])
    expect(titles(sidebarRows(pagesForRole("recruiter"), "recruiter"))).toEqual(["My day", "Candidates", "Employers", "Vacancies", "Follow-ups"])
  })

  it("keeps every page of every role, profile and module choice, once (tabs of a page are on that page)", () => {
    for (const role of ROLES)
      for (const profile of ["full", "recruitment"] as const)
        for (const enabled of [undefined, [], ["recruitment"], ["hr-services", "business-development"]] as const) {
          const groups = pagesForRole(role, { profile, enabled, canViewOrganisation: true })
          const wanted = groups
            .filter((g) => g !== ACCOUNT_NAV)
            .flatMap((g) => g.items.filter((i) => !i.tabOf).map((i) => i.href))
            .sort()
          expect(everyPage(sidebarRows(groups, role)).sort(), `${role} ${profile} ${enabled}`).toEqual(wanted)
          // The five pages the phone's bottom bar had, by its own rule: each is in sight as soon as the drawer is open.
          const rows = sidebarRows(groups, role)
          const inDrawer = rows.flatMap((r) => [r.href, ...(openInDrawer(rows, r) ? r.items.map((i) => i.href) : [])])
          for (const href of oldBottomBar(rows)) expect(inDrawer, `${role} ${profile} ${enabled}`).toContain(href)
        }
  })

  it("gives a group nobody placed a heading of its own", () => {
    const item = { href: "/dashboard/x", icon: "users", permission: "reports:view" as const }
    const items = [
      { ...item, title: "X" },
      { ...item, title: "Y", href: "/dashboard/y" },
    ]
    const rows = sidebarRows([{ label: "New area", items }], "admin")
    expect(rows).toMatchObject([
      {
        title: "More",
        items: [
          { title: "X", section: "New area" },
          { title: "Y", section: "New area" },
        ],
      },
    ])
  })

  it("has no bottom bar on phones: the drawer has its pages", () => {
    const admin = sidebarRows(pagesForRole("admin"), "admin")
    expect(oldBottomBar(admin)).toEqual([
      "/dashboard/candidates",
      "/dashboard/employers",
      "/dashboard/follow-ups",
      "/dashboard/business-development",
      "/dashboard/income",
    ])
    expect(read("src/app/(app)/dashboard/layout.tsx")).not.toContain("PhoneTabs")
    expect(read("src/app/(app)/globals.css")).not.toContain("--app-tabs-h")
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
    expect(read("src/components/ui/sidebar-drawer.tsx")).toContain("data-ending-style:pointer-events-none")
  })
})
