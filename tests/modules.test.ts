import { describe, expect, it } from "vitest"
import { DEFAULT_MODULES, defaultModules, enabledModuleIds, modulesInputSchema, normaliseModules, sameModules } from "@/lib/modules/config"
import { dependentsOf, moduleForLeadType, moduleForPath, moduleForPermission, moduleProblems, MODULE_IDS, MODULES, type ModuleDefinition, type ModuleDefinitions } from "@/lib/modules/registry"
import { actionsForRole, moduleAvailable, navFor, NAV, NAV_ACTIONS, navTitlesForModule, SEARCH_TARGETS, searchTargetsForRole } from "@/lib/nav"
import { PERMISSIONS, ROLES, can } from "@/lib/permissions"

const ALL = [...MODULE_IDS]
const without = (...off: string[]) => ALL.filter((m) => !off.includes(m))

describe("module registry", () => {
  it("defines the three initial modules with stable ids, defaults on and no invented dependencies", () => {
    expect([...MODULE_IDS]).toEqual(["recruitment", "hr-services", "business-development"])
    for (const id of MODULE_IDS) {
      const d = MODULES[id]
      expect(d.id).toBe(id)
      expect(d.name.length).toBeGreaterThan(0)
      expect(d.description.length).toBeGreaterThan(0)
      expect(d.defaultEnabled).toBe(true)
      expect(d.canDisable).toBe(true)
      expect(d.dependsOn).toEqual([])
    }
  })

  it("owns no path, permission or lead type twice", () => {
    const routes = MODULE_IDS.flatMap((id) => MODULES[id].routes)
    expect(new Set(routes).size).toBe(routes.length)
    const perms = MODULE_IDS.flatMap((id) => MODULES[id].permissions)
    expect(new Set(perms).size).toBe(perms.length)
    const types = MODULE_IDS.flatMap((id) => MODULES[id].leadTypes)
    expect(new Set(types).size).toBe(types.length)
    for (const p of perms) expect(PERMISSIONS).toContain(p)
  })

  it("maps paths (ignoring query and hash and matching whole segments only), permissions and lead types to their module", () => {
    expect(moduleForPath("/dashboard/candidates")).toBe("recruitment")
    expect(moduleForPath("/dashboard/leads/new?type=employer")).toBeNull()
    expect(moduleForPath("/dashboard/candidates/new")).toBe("recruitment")
    expect(moduleForPath("/dashboard/hr-services")).toBe("hr-services")
    expect(moduleForPath("/dashboard/companies#add-company")).toBe("business-development")
    expect(moduleForPath("/dashboard/invoices/abc?x=1")).toBe("business-development")
    expect(moduleForPath("/api/business-development/companies")).toBe("business-development")
    expect(moduleForPath("/dashboard/candidatesx")).toBeNull()
    for (const shared of ["/dashboard", "/dashboard/weekly", "/dashboard/monthly", "/dashboard/imports", "/dashboard/income", "/dashboard/meta-ads", "/dashboard/reports", "/dashboard/admin/settings/modules"])
      expect(moduleForPath(shared), shared).toBeNull()
    expect(moduleForPermission("bd:view")).toBe("business-development")
    expect(moduleForPermission("bd:finance")).toBe("business-development")
    expect(moduleForPermission("reports:view")).toBeNull()
    expect(moduleForPermission("imports:manage")).toBeNull()
    expect(moduleForLeadType("candidate")).toBe("recruitment")
    expect(moduleForLeadType("employer")).toBe("recruitment")
    expect(moduleForLeadType("hr_service")).toBe("hr-services")
    expect(moduleForLeadType("other")).toBeNull()
  })

  it("covers every Business Development permission", () => {
    for (const p of PERMISSIONS.filter((x) => x.startsWith("bd:"))) expect(moduleForPermission(p), p).toBe("business-development")
  })
})

describe("module configuration", () => {
  it("defaults every module on, so an organisation with nothing stored keeps what it had", () => {
    expect(DEFAULT_MODULES.enabled).toEqual({ recruitment: true, "hr-services": true, "business-development": true })
    expect(normaliseModules(undefined)).toEqual(DEFAULT_MODULES)
    expect(normaliseModules(null)).toEqual(DEFAULT_MODULES)
    expect(normaliseModules("garbage")).toEqual(DEFAULT_MODULES)
    expect(enabledModuleIds(DEFAULT_MODULES)).toEqual(ALL)
  })

  it("reads a stored value tolerantly: unknown ids dropped, bad values default, new modules default on", () => {
    const n = normaliseModules({ enabled: { "business-development": false, recruitment: "no", legacy: true } })
    expect(n.enabled).toEqual({ recruitment: true, "hr-services": true, "business-development": false })
    expect(n.enabled).not.toHaveProperty("legacy")
  })

  it("validates a submission strictly", () => {
    const schema = modulesInputSchema()
    const ok = { enabled: { recruitment: true, "hr-services": false, "business-development": true } }
    expect(schema.parse(ok)).toEqual(ok)
    expect(schema.safeParse({ enabled: { recruitment: true, "hr-services": true } }).success).toBe(false)
    expect(schema.safeParse({ enabled: { ...ok.enabled, payroll: true } }).success).toBe(false)
    expect(schema.safeParse({ enabled: { ...ok.enabled, recruitment: "yes" } }).success).toBe(false)
    expect(schema.safeParse({ ...ok, organisationId: "00000000-0000-0000-0000-000000000002" }).success).toBe(false)
    expect(schema.safeParse(null).success).toBe(false)
    expect(sameModules(ok, DEFAULT_MODULES)).toBe(false)
    expect(sameModules(DEFAULT_MODULES, defaultModules())).toBe(true)
  })

  describe("dependencies and always-on modules (synthetic registry)", () => {
    const base = (over: Partial<ModuleDefinition> & Pick<ModuleDefinition, "id">): ModuleDefinition => ({
      name: over.id.toUpperCase(), description: "d", provides: [], staysAvailable: "", icon: "users", routes: [], permissions: [], leadTypes: [], dependsOn: [], defaultEnabled: true, canDisable: true, ...over,
    }) as ModuleDefinition
    const defs = {
      core: base({ id: "core" as never, canDisable: false }),
      base: base({ id: "base" as never }),
      addon: base({ id: "addon" as never, dependsOn: ["base" as never] }),
    } satisfies ModuleDefinitions

    it("reports a dependant left on without its dependency, and an always-on module switched off", () => {
      expect(moduleProblems({ core: true, base: false, addon: true }, defs)).toEqual([expect.stringMatching(/ADDON needs BASE/)])
      expect(moduleProblems({ core: true, base: false, addon: false }, defs)).toEqual([])
      expect(moduleProblems({ core: false, base: true, addon: true }, defs)).toEqual([expect.stringMatching(/CORE is always on/)])
      expect(dependentsOf("base", defs).map((d) => d.id)).toEqual(["addon"])
    })

    it("rejects such submissions and repairs stored ones", () => {
      const schema = modulesInputSchema(defs)
      expect(schema.safeParse({ enabled: { core: true, base: false, addon: true } }).success).toBe(false)
      expect(schema.safeParse({ enabled: { core: false, base: true, addon: true } }).success).toBe(false)
      expect(schema.safeParse({ enabled: { core: true, base: false, addon: false } }).success).toBe(true)
      expect(normaliseModules({ enabled: { core: false, base: false, addon: true } }, defs).enabled).toEqual({ core: true, base: false, addon: false })
    })
  })
})

describe("navigation follows module availability, and permissions stay separate", () => {
  const hrefs = (groups: ReturnType<typeof navFor>) => groups.flatMap((g) => g.items.map((i) => i.href))

  it("is unchanged when no organisation filter is given", () => {
    expect(navFor("full")).toBe(NAV)
    expect(moduleAvailable("/dashboard/invoices", undefined)).toBe(true)
  })

  it("shows every module's entries when all are enabled", () => {
    const all = hrefs(navFor("full", ALL))
    expect(all).toEqual(hrefs(NAV))
  })

  it("removes a disabled module's entries, and empties its group", () => {
    const off = navFor("full", without("business-development"))
    for (const h of hrefs(off)) expect(moduleForPath(h), h).not.toBe("business-development")
    expect(off.some((g) => g.label === "Business Development")).toBe(false)
    expect(hrefs(off)).toContain("/dashboard/candidates")

    const noHr = hrefs(navFor("full", without("hr-services")))
    expect(noHr).not.toContain("/dashboard/hr-services")
    expect(noHr).toContain("/dashboard/employers")

    const noRec = hrefs(navFor("full", without("recruitment")))
    expect(noRec).not.toContain("/dashboard/candidates")
    expect(noRec).not.toContain("/dashboard/employers")
    expect(noRec).toContain("/dashboard/hr-services")
  })

  it("keeps shared and administration entries whatever is disabled, and the order of what remains", () => {
    const none = hrefs(navFor("full", []))
    for (const h of ["/dashboard", "/dashboard/weekly", "/dashboard/monthly", "/dashboard/income", "/dashboard/imports", "/dashboard/reports", "/dashboard/meta-ads", "/dashboard/admin/settings", "/dashboard/admin/settings/modules"]) expect(none, h).toContain(h)
    const order = hrefs(NAV).filter((h) => none.includes(h))
    expect(none).toEqual(order)
  })

  it("filters the recruitment-client profile the same way", () => {
    expect(hrefs(navFor("recruitment", without("hr-services")))).not.toContain("/dashboard/hr-services")
    expect(hrefs(navFor("recruitment", ALL))).toContain("/dashboard/hr-services")
  })

  it("filters '+ New' shortcuts and search targets by module, and each shortcut by role as before", () => {
    for (const a of actionsForRole("admin", "full", without("business-development"))) expect(a.module).not.toBe("business-development")
    expect(actionsForRole("admin", "full", without("hr-services")).some((a) => a.title === "HR service enquiry")).toBe(false)
    expect(actionsForRole("admin", "full", ALL)).toHaveLength(NAV_ACTIONS.length)
    expect(actionsForRole("admin", "full", [])).toEqual([])
    expect(searchTargetsForRole("admin", "full", without("recruitment")).map((t) => t.id)).toEqual(["hr-services", "companies", "enquiries"])
    expect(searchTargetsForRole("admin", "full", ALL)).toHaveLength(SEARCH_TARGETS.length)
  })

  it("never offers a role more than it may use: enabling a module grants nothing", () => {
    for (const role of ROLES) {
      for (const a of actionsForRole(role, "full", ALL)) expect(can(role, a.permission), `${role} ${a.href}`).toBe(true)
      for (const t of searchTargetsForRole(role, "full", ALL)) expect(can(role, t.permission), `${role} ${t.path}`).toBe(true)
    }
    expect(actionsForRole("viewer", "full", ALL)).toEqual([])
    expect(actionsForRole("employee", "full", ALL)).toEqual([])
  })

  it("lists the menu entries of each module for the settings page", () => {
    expect(navTitlesForModule("recruitment")).toEqual(["Candidate leads", "Employer leads"])
    expect(navTitlesForModule("hr-services")).toEqual(["Other HR services"])
    expect(navTitlesForModule("business-development")).toEqual(["BD dashboard", "Companies", "Enquiries", "Quotations", "Work orders", "Invoices", "Payments"])
  })
})
