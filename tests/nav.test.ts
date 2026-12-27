import { describe, expect, it } from "vitest"
import { actionsForRole, locationForPath, NAV, NAV_ACTIONS, SEARCH_TARGETS, searchHref, searchTargetsForRole } from "@/lib/nav"
import { can, ROLES } from "@/lib/permissions"

const navHrefs = NAV.flatMap((g) => g.items.map((i) => i.href))

describe("top navbar shortcuts", () => {
  it("never offers an action or search the role may not use", () => {
    for (const role of ROLES) {
      for (const a of actionsForRole(role)) expect(can(role, a.permission), `${role} ${a.href}`).toBe(true)
      for (const t of searchTargetsForRole(role)) expect(can(role, t.permission), `${role} ${t.path}`).toBe(true)
    }
  })

  it("searches only list pages that exist in the sidebar, with the same permission", () => {
    for (const t of SEARCH_TARGETS) {
      const page = NAV.flatMap((g) => g.items).find((i) => i.href === t.path)
      expect(page, t.path).toBeTruthy()
      expect(t.permission).toBe(page!.permission)
    }
  })

  it("keeps the + New menu to create flows, not a copy of the sidebar", () => {
    const pages = NAV_ACTIONS.filter((a) => navHrefs.includes(a.href))
    // Only the Excel upload is a sidebar page; the others open a form. Every action has a hint and a module.
    expect(pages.map((a) => a.href)).toEqual(["/dashboard/imports"])
    for (const a of NAV_ACTIONS) expect(a.hint.length).toBeGreaterThan(0)
  })

  it("gives each role the expected shortcuts", () => {
    expect(actionsForRole("admin")).toHaveLength(NAV_ACTIONS.length)
    expect(actionsForRole("viewer")).toEqual([])
    expect(actionsForRole("employee")).toEqual([])
    expect(actionsForRole("manager").map((a) => a.href)).toContain("/dashboard/payments/new")
    expect(searchTargetsForRole("employee").map((t) => t.id)).toEqual(["companies", "enquiries"])
    expect(searchTargetsForRole("viewer")).toHaveLength(SEARCH_TARGETS.length)
  })

  it("offers every step of a deal, in the order it happens", () => {
    for (const role of ["admin", "manager"] as const)
      expect(
        actionsForRole(role)
          .filter((a) => a.module === "business-development")
          .map((a) => a.title),
      ).toEqual(["Company", "Enquiry", "Follow-up", "Quotation", "Work order", "Invoice", "Payment received"])
    expect(new Set(NAV_ACTIONS.map((a) => a.href)).size).toBe(NAV_ACTIONS.length)
    // Income can be added from anywhere by those who may write it.
    const income = (role: "manager" | "recruiter" | "viewer") => actionsForRole(role).some((a) => a.title === "Income record")
    expect([income("manager"), income("recruiter"), income("viewer")]).toEqual([true, false, false])
  })

  it("builds search links that the list pages read", () => {
    const candidates = SEARCH_TARGETS.find((t) => t.id === "candidates")!
    expect(searchHref(candidates, "  Asha K ")).toBe("/dashboard/candidates?scope=all&q=Asha+K")
    const companies = SEARCH_TARGETS.find((t) => t.id === "companies")!
    expect(searchHref(companies, "acme & co")).toBe("/dashboard/companies?q=acme+%26+co")
  })

  it("places pages in their own area for the breadcrumb", () => {
    expect(locationForPath("/dashboard/weekly")).toEqual({
      module: "overview",
      section: "Weekly MIS",
      sectionHref: "/dashboard/weekly",
      nested: false,
    })
    expect(locationForPath("/dashboard/quotations/q1")).toMatchObject({
      module: "business-development",
      section: "Quotations",
      nested: true,
    })
    expect(locationForPath("/dashboard/imports/history")).toMatchObject({ module: "data", section: "Import history", nested: false })
    expect(locationForPath("/dashboard/leads/new")).toMatchObject({ module: "hr-services", nested: true })
    expect(locationForPath("/dashboard/meta-ads")).toMatchObject({ module: "ads" })
    expect(locationForPath("/dashboard/admin/settings/branding")).toMatchObject({ module: "admin", section: "Settings", nested: true })
    expect(locationForPath("/dashboard/income")).toEqual({
      module: "finance",
      section: "Income and targets",
      sectionHref: "/dashboard/income",
      nested: false,
    })
    expect(locationForPath("/dashboard/admin/users")).toMatchObject({ module: "admin" })
    expect(locationForPath("/dashboard/account/security")).toMatchObject({ module: "account" })
    expect(locationForPath("/dashboard")).toMatchObject({ module: "overview", section: "Dashboard" })
    expect(locationForPath("/nowhere")).toBeNull()
  })
})
