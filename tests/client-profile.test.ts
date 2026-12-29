import { describe, expect, it } from "vitest"
import { clientProfile, pathHiddenForProfile, RECRUITMENT_HIDDEN_PREFIXES } from "@/lib/client-profile"
import { actionsForRole, navFor, NAV, RECRUITMENT_NAV, searchTargetsForRole } from "@/lib/nav"
import { can, ROLES } from "@/lib/permissions"

describe("client profile switch", () => {
  it("only MEPTOR_CLIENT_PROFILE=recruitment turns the focused experience on; everything else keeps the full app", () => {
    expect(clientProfile({})).toBe("full")
    expect(clientProfile({ MEPTOR_CLIENT_PROFILE: "" })).toBe("full")
    expect(clientProfile({ MEPTOR_CLIENT_PROFILE: "something-else" })).toBe("full")
    expect(clientProfile({ MEPTOR_CLIENT_PROFILE: " Recruitment " })).toBe("recruitment")
  })

  it("hides Business Development, quotations, work orders, invoices, and payments only in the recruitment profile", () => {
    for (const p of RECRUITMENT_HIDDEN_PREFIXES) {
      expect(pathHiddenForProfile("recruitment", p)).toBe(true)
      expect(pathHiddenForProfile("recruitment", `${p}/anything`)).toBe(true)
      expect(pathHiddenForProfile("full", p)).toBe(false)
    }
  })

  it("never hides a client module, login, account, administration or an unrelated path that merely starts like a hidden one", () => {
    for (const ok of [
      "/",
      "/dashboard/candidates",
      "/dashboard/employers",
      "/dashboard/vacancies",
      "/dashboard/hr-services",
      "/dashboard/income",
      "/dashboard/meta-ads",
      "/dashboard/google-ads",
      "/dashboard/weekly",
      "/dashboard/monthly",
      "/dashboard/imports",
      "/dashboard/imports/history",
      "/dashboard/reports",
      "/dashboard/leads/new",
      "/dashboard/account/security",
      "/dashboard/admin/users",
      "/login",
      "/api/exports/leads",
      "/api/template",
      "/workflow",
      "/companies-house",
    ]) {
      expect(pathHiddenForProfile("recruitment", ok), ok).toBe(false)
    }
  })
})

describe("recruitment-client navigation", () => {
  const items = RECRUITMENT_NAV.flatMap((g) => g.items)

  it("offers exactly the client modules in the agreed order", () => {
    const titles = items.map((i) => i.title)
    expect(titles).toEqual([
      // Each person's own work sits above the company overview.
      "My day",
      "Dashboard",
      "Weekly MIS",
      "Monthly MIS",
      "Candidate Leads",
      "Employer Leads",
      "Vacancies",
      "Other HR Services",
      "Income Generation",
      "Meta Ads",
      "Google Ads",
      "Excel Imports",
      "Import history",
      "Reports and exports",
      "Organisation",
      "User management",
      "Settings",
      "Branding",
      "Modules",
      "Integrations",
      "Audit logs",
      "Archived records",
      "Backups",
    ])
  })

  it("hides the Business Development modules and Follow-ups from the client menu only", () => {
    const hrefs = items.map((i) => i.href)
    for (const h of [
      "/dashboard/business-development",
      "/dashboard/companies",
      "/dashboard/enquiries",
      "/dashboard/follow-ups",
      "/dashboard/quotations",
      "/dashboard/work",
      "/dashboard/invoices",
      "/dashboard/payments",
    ])
      expect(hrefs, h).not.toContain(h)
    // The full navigation (other deployments) still has them: routes and code are not deleted.
    expect(NAV.flatMap((g) => g.items.map((i) => i.href))).toEqual(
      expect.arrayContaining([
        "/dashboard/business-development",
        "/dashboard/companies",
        "/dashboard/enquiries",
        "/dashboard/quotations",
        "/dashboard/work",
        "/dashboard/invoices",
        "/dashboard/payments",
        "/dashboard/meta-ads",
        "/dashboard/google-ads",
      ]),
    )
  })

  it("Meta Ads and Google Ads are separate entries, not hidden by the profile", () => {
    expect(items.filter((i) => i.href === "/dashboard/meta-ads" || i.href === "/dashboard/google-ads")).toHaveLength(2)
    for (const p of ["/dashboard/meta-ads", "/dashboard/google-ads"]) expect(pathHiddenForProfile("recruitment", p), p).toBe(false)
  })

  it("links only to pages the profile lets through, and keeps every permission of the original item", () => {
    const original = new Map(NAV.flatMap((g) => g.items).map((i) => [i.href, i.permission]))
    for (const i of items) {
      expect(pathHiddenForProfile("recruitment", i.href), i.href).toBe(false)
      // /follow-ups exists only in the client navigation and needs the same permission as the lead lists.
      expect(i.permission, i.href).toBe(original.get(i.href) ?? (i.href === "/dashboard/follow-ups" ? "reports:view" : undefined))
    }
  })

  it("keeps administration (users, settings, audit, archive) so login and security tooling stay reachable", () => {
    expect(items.map((i) => i.href)).toEqual(
      expect.arrayContaining([
        "/dashboard/admin/users",
        "/dashboard/admin/settings",
        "/dashboard/admin/audit",
        "/dashboard/admin/archived",
      ]),
    )
  })

  it("leaves the original navigation untouched for other deployments", () => {
    expect(navFor("full")).toBe(NAV)
    expect(navFor()).toBe(NAV)
    expect(NAV.flatMap((g) => g.items.map((i) => i.href))).toEqual(
      expect.arrayContaining([
        "/dashboard/business-development",
        "/dashboard/quotations",
        "/dashboard/invoices",
        "/dashboard/payments",
        "/dashboard/work",
        "/dashboard/companies",
        "/dashboard/enquiries",
      ]),
    )
  })

  it("shortcuts and search never point to Business Development in the recruitment profile, and never exceed the role's permission", () => {
    for (const role of ROLES) {
      for (const a of actionsForRole(role, "recruitment")) {
        expect(["recruitment", "hr-services", "finance"], a.href).toContain(a.module)
        expect(pathHiddenForProfile("recruitment", a.href.split("?")[0].split("#")[0]), a.href).toBe(false)
        expect(can(role, a.permission)).toBe(true)
      }
      for (const t of searchTargetsForRole(role, "recruitment")) {
        expect(pathHiddenForProfile("recruitment", t.path), t.path).toBe(false)
        expect(can(role, t.permission)).toBe(true)
      }
    }
    expect(actionsForRole("admin", "full").some((a) => a.module === "business-development")).toBe(true)
  })
})
