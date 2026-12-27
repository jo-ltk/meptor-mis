import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Role } from "@/lib/permissions"

const requirePermission = vi.fn()
const upsert = vi.fn()
const remove = vi.fn()
const list = vi.fn()
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => undefined }))
vi.mock("@/lib/organisation-permissions", () => ({ requireOrganisationPermission: (...a: unknown[]) => requirePermission(...a) }))
vi.mock("@/lib/organisation-context", () => ({ withOrganisationContext: async (_u: string, _o: string, fn: () => unknown) => fn() }))
vi.mock("@/lib/session", () => ({ PermissionError: class extends Error {}, SessionEndedError: class extends Error {} }))
vi.mock("@/lib/integrations", async (orig) => ({
  ...(await orig<typeof import("@/lib/integrations")>()),
  listOrganisationIntegrations: (...a: unknown[]) => list(...a),
  upsertOrganisationIntegration: (...a: unknown[]) => upsert(...a),
  deleteOrganisationIntegration: (...a: unknown[]) => remove(...a),
}))

import { BACKUPS_PATH, INTEGRATIONS_PATH, integrationsOffered, localBackupsOffered, unavailableNavHrefs } from "@/lib/feature-availability"
import { NAV, RECRUITMENT_NAV, navFor, pagesForRole } from "@/lib/nav"
import { SETTINGS_SECTIONS, SettingsNav } from "@/components/settings/settings-nav"
import { GET, PUT } from "@/app/api/organisations/current/integrations/route"
import { DELETE } from "@/app/api/organisations/current/integrations/[provider]/route"

const hrefs = (groups: { items: { href: string }[] }[]) => groups.flatMap((g) => g.items.map((i) => i.href))

describe("feature availability switches", () => {
  it("integrations are off unless explicitly switched on", () => {
    expect(integrationsOffered({})).toBe(false)
    expect(integrationsOffered({ MIS_FEATURE_INTEGRATIONS: "1" })).toBe(false)
    expect(integrationsOffered({ MIS_FEATURE_INTEGRATIONS: "on" })).toBe(true)
  })

  it("local backups are offered only off Vercel and when switched on", () => {
    expect(localBackupsOffered({})).toBe(false)
    expect(localBackupsOffered({ LOCAL_BACKUP_ENABLED: "1", VERCEL: "1" })).toBe(false)
    expect(localBackupsOffered({ LOCAL_BACKUP_ENABLED: "1" })).toBe(true)
  })

  it("lists the menu entries to leave out", () => {
    expect(unavailableNavHrefs({ VERCEL: "1" })).toEqual([INTEGRATIONS_PATH, BACKUPS_PATH])
    expect(unavailableNavHrefs({ MIS_FEATURE_INTEGRATIONS: "on", LOCAL_BACKUP_ENABLED: "1" })).toEqual([])
  })
})

describe("navigation hides unavailable features and nothing else", () => {
  const hidden = unavailableNavHrefs({ VERCEL: "1" })

  it.each([
    ["full", NAV],
    ["recruitment", RECRUITMENT_NAV],
  ] as const)("%s profile: Integrations and Backups are left out, every other entry stays", (profile, base) => {
    const shown = hrefs(navFor(profile, undefined, [], hidden))
    expect(shown).not.toContain(INTEGRATIONS_PATH)
    expect(shown).not.toContain(BACKUPS_PATH)
    expect(shown).toEqual(hrefs(base).filter((h) => !hidden.includes(h)))
  })

  it("also applies together with the organisation's module filter", () => {
    const shown = hrefs(navFor("full", ["recruitment", "hr-services", "business-development"], [], hidden))
    expect(shown).not.toContain(INTEGRATIONS_PATH)
    expect(shown).toContain("/dashboard/admin/users")
  })

  it("returns the unfiltered menu when nothing is hidden (unchanged behaviour)", () => {
    expect(navFor("full")).toBe(NAV)
  })

  it("Follow-ups sits under Recruitment with its original permission and module part", () => {
    const recruitment = NAV.find((g) => g.label === "Recruitment")!
    const bd = NAV.find((g) => g.label === "Business Development")!
    expect(recruitment.items.find((i) => i.href === "/dashboard/follow-ups")?.permission).toBe("bd:view")
    expect(hrefs([bd])).not.toContain("/dashboard/follow-ups")
    // It lists the calls to candidates and employers too, so it stays without Business Development…
    expect(hrefs(navFor("full", ["recruitment", "hr-services"]))).toContain("/dashboard/follow-ups")
    const without = (role: Role) => hrefs(pagesForRole(role, { enabled: ["recruitment", "hr-services"] }))
    expect(without("recruiter")).toContain("/dashboard/follow-ups")
    expect(without("admin")).toContain("/dashboard/follow-ups")
    // …for those who may see them. An employee has Business Development tasks only.
    expect(without("employee")).not.toContain("/dashboard/follow-ups")
    // The switch of its own still hides it for everyone.
    expect(hrefs(navFor("full", ["recruitment", "hr-services", "business-development"], ["bd-follow-ups"]))).not.toContain(
      "/dashboard/follow-ups",
    )
  })
})

describe("settings section chips", () => {
  const env = { ...process.env }
  afterEach(() => {
    for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k]
    Object.assign(process.env, env)
  })

  it("has no disabled 'Planned' sections", () => {
    expect(SETTINGS_SECTIONS.every((s) => !!s.href)).toBe(true)
    expect(SETTINGS_SECTIONS.map((s) => s.key)).not.toEqual(expect.arrayContaining(["notifications"]))
    expect(SETTINGS_SECTIONS.map((s) => s.key)).not.toContain("security")
  })

  it("shows 'Data management' (backups) only where backups can run", () => {
    Object.assign(process.env, { VERCEL: "1", LOCAL_BACKUP_ENABLED: "1" })
    const hosted = renderToStaticMarkup(createElement(SettingsNav, { current: "general" }))
    expect(hosted).not.toContain("Data management")
    expect(hosted).not.toContain("Planned")
    process.env.VERCEL = ""
    expect(renderToStaticMarkup(createElement(SettingsNav, { current: "general" }))).toContain("Data management")
  })
})

describe("integrations API is closed while integrations are not offered", () => {
  const env = { ...process.env }
  beforeEach(() => {
    for (const m of [requirePermission, upsert, remove, list]) m.mockReset()
    requirePermission.mockResolvedValue({ user: { id: "u1", email: "a@example.com" }, membership: { organisationId: "o1", role: "owner" } })
    list.mockResolvedValue([])
    upsert.mockResolvedValue({ id: "i1" })
    remove.mockResolvedValue(true)
  })
  afterEach(() => {
    for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k]
    Object.assign(process.env, env)
  })
  const put = () =>
    PUT(
      new NextRequest("http://localhost/api/organisations/current/integrations", {
        method: "PUT",
        body: JSON.stringify({ provider: "resend", secret: "re_test_123456" }),
      }),
    )
  const del = () =>
    DELETE(new NextRequest("http://localhost/api/organisations/current/integrations/resend", { method: "DELETE" }), {
      params: Promise.resolve({ provider: "resend" }),
    })

  it("GET, PUT and DELETE answer 404 and never read, store or remove credentials", async () => {
    delete process.env.MIS_FEATURE_INTEGRATIONS
    for (const res of [await GET(), await put(), await del()]) {
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual({ error: "Integrations are not available." })
    }
    expect(requirePermission).not.toHaveBeenCalled()
    expect(list).not.toHaveBeenCalled()
    expect(upsert).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
  })

  it("when switched on, the existing permission check and handlers run unchanged", async () => {
    process.env.MIS_FEATURE_INTEGRATIONS = "on"
    expect((await GET()).status).toBe(200)
    expect((await put()).status).toBe(200)
    expect((await del()).status).toBe(200)
    expect(requirePermission).toHaveBeenCalledWith("org:settings:manage")
  })
})
