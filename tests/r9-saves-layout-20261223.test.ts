/**
 * R9, 2026-12-23: after a save the panel, the history and the message are right at once; the sidebar ends below a whole link; error pages
 * can be tried again. Real actions on in-memory PostgreSQL.
 */
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { QueryClient, QueryObserver } from "@tanstack/react-query"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const ORG = "00000000-0000-4000-8000-000000000001"
vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: () => unknown) => fn }))
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("@/lib/session", () => {
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  const user = { id: "r9", name: "Asha", email: "r9@example.com", role: "admin", activeOrganisationId: "00000000-0000-4000-8000-000000000001" }
  return {
    PermissionError, SessionEndedError,
    getCurrentUser: async () => user,
    getRequestUser: () => user,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async () => user,
    requireModule: async () => {},
    requireLeadTypeModule: async () => {},
  }
})

import { createSubmissionAction, getCandidateRecruitment } from "@/app/(app)/dashboard/recruitment-actions"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { today } from "@/lib/dates"
import { recordsChanged } from "@/lib/query/records-changed"
import { savedOnThisPage } from "@/lib/saved-message"
import { wholeRowsHeight } from "@/lib/whole-rows"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const read = (p: string) => readFileSync(p, "utf8")

describe("R9-04 the CV sharing panel after a save", () => {
  let client: PGlite
  let db: Db
  beforeAll(async () => {
    client = new PGlite()
    db = drizzle({ client, schema: s }) as unknown as Db
    setDbForTests(db)
    await runMigrations(db, "pglite")
    await ensureDefaults(db)
    await ensureTestUserWithOrg(db, { id: "r9", name: "Asha", email: "r9@example.com", role: "admin" }, ORG)
  }, 60_000)
  afterAll(async () => {
    setDbForTests(undefined)
    await client.close()
  })

  it("the save's own answer holds the panel with the new entry, the same as reading it again", async () => {
    const [source] = await db.select().from(s.leadSources).limit(1)
    const lead = async (leadType: "candidate" | "employer", name: string) => {
      const [stage] = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, leadType)).limit(1)
      const [row] = await db
        .insert(s.leads)
        .values({ organisationId: ORG, externalId: name, leadType, name, enquiryDate: today(), sourceRaw: source.name, sourceId: source.id, platform: source.platform, stageId: stage.id })
        .returning()
      return row
    }
    const candidate = await lead("candidate", "Anu")
    const employer = await lead("employer", "Acme")
    const r = await createSubmissionAction({
      candidateLeadId: candidate.id, vacancyId: "", employerLeadId: employer.id, sharedDate: today(), interviewStage: "cv_shared", outcome: "pending", interviewDate: "", notes: "",
    })
    if (!r.ok) throw new Error(r.error)
    expect(r.data.panel.submissions).toMatchObject([{ id: r.data.id, employerName: "Acme", sharedDate: today() }])
    const again = await getCandidateRecruitment(candidate.id)
    expect(again.ok && again.data).toEqual(r.data.panel)
  })
})

describe("R9-04 records kept by the browser after a save", () => {
  it("a closed record is not shown from its old copy; an open one keeps its content and is read again", async () => {
    const client = new QueryClient()
    client.setQueryData(["lead-detail", "closed"], "old history")
    const queryFn = vi.fn(async () => "new history")
    client.setQueryData(["lead-detail", "open"], "old history")
    const stop = new QueryObserver(client, { queryKey: ["lead-detail", "open"], queryFn, staleTime: 60_000 }).subscribe(() => {})
    recordsChanged(client)
    expect(client.getQueryData(["lead-detail", "closed"])).toBeUndefined()
    expect(client.getQueryData(["lead-detail", "open"])).toBe("old history")
    await vi.waitFor(() => expect(client.getQueryData(["lead-detail", "open"])).toBe("new history"))
    expect(queryFn).toHaveBeenCalledTimes(1)
    stop()
    client.clear()
  })
})

describe("R9-05 a save that stays on its page", () => {
  const here = { origin: "https://mis.test", pathname: "/dashboard/payments", search: "" }
  it("is confirmed at once instead of loading the page a second time", () => {
    expect(savedOnThisPage("/dashboard/payments?saved=reversed", here)).toBe("Payment reversed. A correcting entry was recorded.")
    expect(savedOnThisPage("/dashboard/payments?saved=allocated", here)).toBe("Payment allocated.")
  })
  it("anything else is still opened", () => {
    expect(savedOnThisPage("/dashboard/invoices/1?saved=created", here)).toBeNull()
    expect(savedOnThisPage("/dashboard/payments?saved=updated&duplicateOf=2", here)).toBeNull()
    expect(savedOnThisPage("/dashboard/payments?saved=reversed", { ...here, search: "?cursor=x" })).toBeNull()
    expect(savedOnThisPage("/dashboard/payments?saved=unheard-of", here)).toBeNull()
    expect(savedOnThisPage("/dashboard/payments", here)).toBeNull()
  })
  it("every action that returns to a page draws it again in its own answer", () => {
    const actions = read("src/app/(app)/dashboard/business-development/actions.ts")
    for (const fn of actions.split(/\nexport async function |\nasync function /).slice(1))
      if (/redirectTo: /.test(fn.replace(/Promise<[^{]*\{[^}]*\}[^{]*/, ""))) expect(fn.split("(")[0] + (/revalidate\w*\(/.test(fn) ? " ok" : " missing")).toMatch(/ ok$/)
  })
})

describe("R9-03 the sidebar's page list", () => {
  it("ends below the last whole link that fits", () => {
    expect(wholeRowsHeight([40, 72, 104, 136], 120)).toBe(104)
    expect(wholeRowsHeight([40, 72, 104, 136], 104)).toBe(104)
    expect(wholeRowsHeight([40], 20)).toBe(20)
    expect(wholeRowsHeight([], 300)).toBe(300)
  })
  it("the row under it and the organisation switcher never share its space", () => {
    const list = read("src/components/sidebar-scroll.tsx")
    expect(list).toContain("min-h-7 flex-1")
    expect(list).not.toMatch(/absolute|sticky|fixed/)
    expect(read("src/components/app-sidebar.tsx")).toContain("<SidebarScroll>{nav}</SidebarScroll>")
  })
})

describe("R9-06 pages that can be tried again", () => {
  it("Next hands error pages the retry function they call", () => {
    for (const f of ["error-boundary.js", "catch-error.js"]) expect(read(`node_modules/next/dist/client/components/${f}`)).toContain("retry: this.retry")
    for (const f of ["src/app/(app)/dashboard/error.tsx", "src/app/global-error.tsx"]) {
      expect(read(f)).toMatch(/\{ error, retry \}/)
      expect(read(f)).toContain("onClick={() => retry()}")
    }
  })
  it("a record that was not found can be asked for again", () => {
    expect(read("src/app/(app)/dashboard/not-found.tsx")).toContain("<ReloadButton />")
    expect(read("src/components/reload-button.tsx")).toContain("window.location.reload()")
  })
})
