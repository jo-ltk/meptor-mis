/** R6-01 / R6-03 (22 Dec 2026): every create answers within 10 s, stores one record and never says "not saved" about a stored one. */
import { once } from "node:events"
import { connect, createServer, type AddressInfo } from "node:net"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import fs from "node:fs"
import path from "node:path"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { auth, slow } = vi.hoisted(() => ({
  auth: { user: { id: "r6-admin", name: "Admin", email: "r6-admin@example.com", role: "admin", activeOrganisationId: null as string | null } },
  /** "reply": the work commits but its answer never arrives. "commit": the work itself outlives the limit. */
  slow: { next: null as null | "reply" | "commit" },
}))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => auth.user,
    getRequestUser: () => auth.user,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (permission: Parameters<typeof can>[1]) => {
      if (!can(auth.user.role, permission)) throw new PermissionError("You do not have permission to do this.")
      return auth.user
    },
    requireLeadTypeModule: async () => {},
    requireModule: async () => {},
  }
})
const never = () => new Promise<never>(() => {})
vi.mock("@/lib/organisation-context", async (original) => {
  const real = await original<typeof import("@/lib/organisation-context")>()
  return {
    ...real,
    withActiveOrganisationContext: async (...args: Parameters<typeof real.withActiveOrganisationContext>) => {
      const mode = slow.next
      slow.next = null
      const [user, org, fn] = args
      if (mode === "commit")
        return real.withActiveOrganisationContext(user, org, async (tx) => {
          const result = await fn(tx)
          await new Promise((r) => setTimeout(r, 4_700))
          return result
        })
      const result = await real.withActiveOrganisationContext(...args)
      return mode === "reply" ? never() : result
    },
  }
})
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: (fn: unknown) => fn }))
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;push;${url};307;` })
  },
}))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/modules/access", async (original) => ({
  ...(await original<typeof import("@/lib/modules/access")>()),
  isModuleEnabledFor: async () => true,
}))

import { createCandidateAction, createRecruitmentLeadAction } from "@/app/(app)/dashboard/candidate-actions"
import {
  createCompanyAction,
  createInvoiceAction,
  createPaymentAction,
  createQuotationAction,
} from "@/app/(app)/dashboard/business-development/actions"
import { createEnquiryForCompanyAction } from "@/app/(app)/dashboard/business-development/flow-actions"
import { saveIncomeRecord } from "@/app/(app)/dashboard/income/actions"
import { saveVacancyAction } from "@/app/(app)/dashboard/recruitment-actions"
import { PageSkeleton } from "@/components/page-skeleton"
import { Skeleton } from "@/components/ui/skeleton"
import { ConnectionStalledError, currentAuthDb, firstAnswer, getDb, setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import { withUserContext } from "@/db/rls"
import * as s from "@/db/schema"
import { createCompany, createEnquiry, createQuotation, decideQuotation, updateWorkStatus } from "@/lib/business-development/service"
import { today } from "@/lib/dates"
import { withSaveDeadline } from "@/lib/save-deadline"
import { isUnconfirmedSave, SAVE_UNCONFIRMED_MESSAGE } from "@/lib/save-timeout"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
let stage: Record<string, number>
let source: number
beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: auth.user.id, name: "Admin", email: auth.user.email, role: "admin" })
  stage = {}
  for (const type of ["candidate", "employer", "hr_service"]) {
    const [row] = await db
      .insert(s.stageDefinitions)
      .values({ organisationId: TEST_ORG_ID, leadType: type, key: `r6_${type}`, label: `r6 ${type}`, rank: 1, category: "open" })
      .returning()
    stage[type] = row.id
  }
  source = (await db.insert(s.leadSources).values({ organisationId: TEST_ORG_ID, name: "r6" }).returning())[0].id
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(() => {
  slow.next = null
})

const fd = (values: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries({ submissionKey: crypto.randomUUID(), submissionAttempt: "1", ...values })) f.set(k, v)
  return f
}
const copy = (form: FormData) => {
  const f = new FormData()
  form.forEach((v, k) => f.append(k, v))
  return f
}
const resend = (f: FormData) => ({
  again: (attempt = 2) => f.set("submissionAttempt", String(attempt)),
  /** The same details typed into a new form. */
  fresh: () => {
    for (const key of ["submissionKey", "idempotencyKey"]) f.set(key, crypto.randomUUID())
    f.set("submissionAttempt", "1")
  },
})
/** A form action's answer; a redirect means it was saved. */
const answer = async (run: () => Promise<{ error?: string } | undefined | void>) => {
  try {
    return (await run())?.error ?? "saved"
  } catch (e) {
    if (String((e as { digest?: string }).digest).startsWith("NEXT_REDIRECT")) return "saved"
    throw e
  }
}
const act = (fn: () => Promise<{ ok: boolean; error?: string }>) => async () => {
  const r = await fn()
  return r.ok ? undefined : { error: r.error }
}
const asAdmin = <T,>(fn: () => Promise<T>) => withUserContext(auth.user.id, TEST_ORG_ID, () => fn())
const company = async (name: string) => (await asAdmin(() => createCompany({ name }))).company.id
const enquiry = async (name: string) =>
  (await asAdmin(async () => createEnquiry({ companyId: await company(name), enquiryDate: today(), description: name }))).id
const count = async (table: Parameters<Db["$count"]>[0], where: Parameters<Db["$count"]>[1]) => db.$count(table, where)

type Case = { form: string; prepare: (tag: string) => Promise<{ again?: (attempt?: number) => void; fresh?: () => void; send: () => Promise<{ error?: string } | undefined | void>; stored: () => Promise<number> }> }
const lead = (type: "candidate" | "employer" | "hr_service"): Case => ({
  form: type,
  prepare: async (tag) => {
    const f = fd({ leadType: type, name: tag, enquiryDate: today(), sourceId: String(source), stageId: String(stage[type]), phone: `+91 9${String(Math.random()).slice(2, 11)}` })
    const action = type === "candidate" ? createCandidateAction : createRecruitmentLeadAction
    return { ...resend(f), send: () => action(copy(f)), stored: () => count(s.leads, eq(s.leads.name, tag)) }
  },
})
const CASES: Case[] = [
  lead("candidate"),
  lead("employer"),
  lead("hr_service"),
  {
    form: "company",
    prepare: async (tag) => {
      const f = fd({ name: tag })
      return { ...resend(f), send: () => createCompanyAction(copy(f)), stored: () => count(s.bdCompanies, eq(s.bdCompanies.name, tag)) }
    },
  },
  {
    form: "enquiry",
    prepare: async (tag) => {
      const f = fd({ companyId: await company(tag), enquiryDate: today(), description: tag, priority: "normal" })
      return { ...resend(f), send: () => createEnquiryForCompanyAction(copy(f)), stored: () => count(s.bdEnquiries, eq(s.bdEnquiries.description, tag)) }
    },
  },
  {
    form: "enquiry of a new company",
    prepare: async (tag) => {
      const f = fd({ company: tag, enquiryDate: today(), description: tag, priority: "normal" })
      return {
        ...resend(f),
        send: () => createEnquiryForCompanyAction(copy(f)),
        stored: async () => Math.max(await count(s.bdEnquiries, eq(s.bdEnquiries.description, tag)), await count(s.bdCompanies, eq(s.bdCompanies.name, tag))),
      }
    },
  },
  {
    form: "quotation",
    prepare: async (tag) => {
      const enquiryId = await enquiry(tag)
      const f = fd({ enquiryId, quoteDate: today(), amount: "1000", currency: "INR", description: tag })
      return { ...resend(f), send: () => createQuotationAction(copy(f)), stored: () => count(s.bdQuotations, eq(s.bdQuotations.enquiryId, enquiryId)) }
    },
  },
  {
    form: "invoice",
    prepare: async (tag) => {
      const enquiryId = await enquiry(tag)
      const q = await asAdmin(() => createQuotation({ enquiryId, quoteDate: today(), amount: "1000", currency: "INR" }))
      await asAdmin(() => decideQuotation({ quotationId: q.id, status: "Sent" }))
      const { order } = await asAdmin(() => decideQuotation({ quotationId: q.id, status: "Accepted" }))
      await asAdmin(() => updateWorkStatus({ workOrderId: order!.id, status: "In Progress" }))
      const f = fd({ workOrderId: order!.id, invoiceNumber: `INV-${tag}`, invoiceDate: today(), amount: "400" })
      return { ...resend(f), send: () => createInvoiceAction(copy(f)), stored: () => count(s.bdInvoices, eq(s.bdInvoices.workOrderId, order!.id)) }
    },
  },
  {
    form: "payment",
    prepare: async (tag) => {
      const companyId = await company(tag)
      const f = fd({ companyId, paymentDate: today(), amount: "250", currency: "INR", method: "Cash", idempotencyKey: crypto.randomUUID() })
      return { ...resend(f), send: () => createPaymentAction(copy(f)), stored: () => count(s.bdPayments, eq(s.bdPayments.companyId, companyId)) }
    },
  },
  {
    form: "income",
    prepare: async (tag) => {
      const input = {
        submissionKey: crypto.randomUUID(),
        externalId: tag,
        incomeDate: today(),
        incomeType: "candidate" as const,
        status: "expected" as const,
        amount: 100.25,
        currency: "INR",
        invoiceDate: "",
        relatedExternalId: "",
        notes: "",
      }
      return { send: act(() => saveIncomeRecord(input)), stored: () => count(s.incomeEntries, eq(s.incomeEntries.externalId, tag)) }
    },
  },
  {
    form: "vacancy",
    prepare: async (tag) => {
      const [employer] = await db
        .insert(s.leads)
        .values({ organisationId: TEST_ORG_ID, leadType: "employer", name: `${tag} employer`, stageId: stage.employer, enquiryDate: today(), platform: "other" })
        .returning()
      const input = { submissionKey: crypto.randomUUID(), employerLeadId: employer.id, title: tag, positions: 1, status: "open", openedDate: today() }
      return { send: act(() => saveVacancyAction(input)), stored: () => count(s.vacancies, eq(s.vacancies.title, tag)) }
    },
  },
]

describe.each(CASES)("R6-01 create $form", ({ form, prepare }) => {
  it("sent twice at once stores one record and both clicks hear it was saved", async () => {
    const { send, stored, again } = await prepare(`twice-${form}`)
    // The form numbers its sends (submission-sender.ts), so the second one arrives as attempt 2.
    const first = answer(send)
    again?.()
    expect(await Promise.all([first, answer(send)])).toEqual(["saved", "saved"])
    expect(await stored()).toBe(1)
  })
  it("sent twice, and the second request gets there first: still one record", async () => {
    const { send, stored, again } = await prepare(`swapped-${form}`)
    // Two requests travel on their own: the one numbered 2 can reach the database before the one numbered 1.
    again?.(2)
    const second = answer(send)
    again?.(1)
    expect(await Promise.all([second, answer(send)])).toEqual(["saved", "saved"])
    expect(await stored()).toBe(1)
  })
  it("stored, but the answer got lost: says saved within 10 s, one record", async () => {
    const { send, stored } = await prepare(`lost-${form}`)
    slow.next = "reply"
    const started = Date.now()
    expect(await answer(send)).toBe("saved")
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(await stored()).toBe(1)
  }, 20_000)
})

describe("R6-01 two forms filled in with the same details", () => {
  it.each(["enquiry", "quotation", "payment"])("%s: both are saved", async (form) => {
    const { send, stored, fresh } = await CASES.find((c) => c.form === form)!.prepare(`two-${form}`)
    const first = await answer(send)
    fresh!()
    expect([first, await answer(send)]).toEqual(["saved", "saved"])
    expect(await stored()).toBe(2)
  })
})

describe("R6-01 a save that missed its limit", () => {
  it("is rolled back, so the second run stores the only copy", async () => {
    const { send, stored } = await CASES[0].prepare("late-commit")
    slow.next = "commit"
    expect(await answer(send)).toBe("saved")
    await new Promise((r) => setTimeout(r, 400))
    expect(await stored()).toBe(1)
  }, 20_000)
  it("cannot commit after the form was told it failed", async () => {
    const late = withSaveDeadline(
      () =>
        withUserContext(auth.user.id, TEST_ORG_ID, async (tx) => {
          await tx.insert(s.leadSources).values({ organisationId: TEST_ORG_ID, name: "too late" })
          await new Promise((r) => setTimeout(r, 300))
        }),
      { ms: 150 },
    )
    await expect(late).rejects.toThrow(SAVE_UNCONFIRMED_MESSAGE)
    await new Promise((r) => setTimeout(r, 400))
    expect(await count(s.leadSources, eq(s.leadSources.name, "too late"))).toBe(0)
  })
  it("is headed 'not confirmed', not 'not saved'", () => {
    expect(isUnconfirmedSave(SAVE_UNCONFIRMED_MESSAGE)).toBe(true)
    expect(isUnconfirmedSave("Enter the candidate's name.")).toBe(false)
  })
})

describe("R6-03 a database connection that died while the server slept", () => {
  type Slot = { __misDb?: unknown }
  const slot = globalThis as Slot
  const holderOf = (over: Record<string, unknown>) => ({
    db: { old: true },
    kind: "postgres",
    close: async () => {},
    discard: vi.fn(),
    ready: Promise.resolve(),
    lastUsed: Date.now(),
    staleAfterMs: 4_000,
    ...over,
  })
  const withHolder = async (holder: unknown, run: () => Promise<void> | void) => {
    const kept = slot.__misDb
    slot.__misDb = holder
    vi.stubEnv("DATABASE_URL", "postgres://nobody@127.0.0.1:1/none")
    try {
      await run()
    } finally {
      slot.__misDb = kept
      vi.unstubAllEnvs()
    }
  }
  it("is replaced before use, and kept while it is in use", async () => {
    const stale = holderOf({ lastUsed: Date.now() - 60_000 })
    await withHolder(stale, () => {
      expect(getDb()).not.toBe(stale.db)
      expect(stale.discard).toHaveBeenCalledTimes(1)
    })
    const busy = holderOf({})
    await withHolder(busy, () => {
      expect(getDb()).toBe(busy.db)
      expect(busy.discard).not.toHaveBeenCalled()
    })
  })
  it("gives a retryable error instead of hanging when it does not answer", async () => {
    const dead = holderOf({})
    await withHolder(dead, async () => {
      await expect(firstAnswer("app", never, 50)).rejects.toBeInstanceOf(ConnectionStalledError)
      expect(dead.discard).toHaveBeenCalledTimes(1)
      expect(getDb()).not.toBe(dead.db)
    })
  })
  it("lets a page wait behind work that is moving, and gives up once that stops; a save does not wait", async () => {
    vi.useFakeTimers()
    try {
      const start = Date.now()
      const busy = holderOf({ movedAt: () => Math.min(Date.now(), start + 9_000) })
      await withHolder(busy, async () => {
        const page = expect(firstAnswer("app", never)).rejects.toBeInstanceOf(ConnectionStalledError)
        await vi.advanceTimersByTimeAsync(12_900)
        expect(busy.discard).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(200)
        await page
        expect(busy.discard).toHaveBeenCalledTimes(1)
      })
      const saving = holderOf({ movedAt: () => Date.now() })
      await withHolder(saving, async () => {
        const save = expect(firstAnswer("app", never, 2_000)).rejects.toBeInstanceOf(ConnectionStalledError)
        await vi.advanceTimersByTimeAsync(2_000)
        await save
      })
    } finally {
      vi.useRealTimers()
    }
  })
  it("is kept when this thread was too busy to read an answer that had arrived", async () => {
    const alive = holderOf({})
    await withHolder(alive, async () => {
      // A real answer over a socket, and a report that keeps the thread busy past the limit.
      const server = createServer((socket) => socket.end("ok")).listen(0, "127.0.0.1")
      await once(server, "listening")
      const answer = firstAnswer("app", async () => String((await once(connect((server.address() as AddressInfo).port, "127.0.0.1"), "data"))[0]), 60)
      await new Promise((resolve) => setImmediate(resolve))
      for (const until = performance.now() + 250; performance.now() < until; );
      expect(await answer).toBe("ok")
      expect(alive.discard).not.toHaveBeenCalled()
      server.close()
    })
  })
  it("runs the query it watches once", async () => {
    let runs = 0
    // Like a Drizzle query: every time somebody waits for it, it runs.
    const query = { then: (ok: (n: number) => void) => ok(++runs), catch: () => ++runs }
    await withHolder(holderOf({}), async () => {
      expect(await firstAnswer("app", () => query as unknown as Promise<number>, 50)).toBe(1)
      expect(runs).toBe(1)
    })
  })
  it("sign-in keeps working after its connection was replaced", async () => {
    const first = holderOf({ db: { name: "first", who() { return (this as { name: string }).name } } })
    await withHolder(first, () => {
      const kept = currentAuthDb() as unknown as { who(): string }
      expect(kept.who()).toBe("first")
      slot.__misDb = holderOf({ db: { name: "second", who() { return (this as { name: string }).name } } })
      expect(kept.who()).toBe("second")
    })
  })
})

describe("R6-03 every page placeholder is watched", () => {
  it("the skeleton is marked and the watch sits in the layout, outside every fallback", () => {
    expect(renderToStaticMarkup(createElement(PageSkeleton))).toContain("data-page-loading")
    const layout = fs.readFileSync("src/app/(app)/dashboard/layout.tsx", "utf8")
    expect(layout).toMatch(/^\s*<LoadingWatch \/>$/m)
    // A plain Skeleton is seen by its slot, so a part of a page may use one.
    expect(renderToStaticMarkup(createElement(Skeleton))).toContain('data-slot="skeleton"')
    expect(fs.readFileSync("src/components/loading-timeout.tsx", "utf8")).toContain('[data-slot="skeleton"]')
  })
  it("no dashboard page has a loading text the watch cannot see", () => {
    const files = fs.readdirSync("src/app/(app)/dashboard", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("page.tsx"))
    expect(files.length).toBeGreaterThan(40)
    const blind = files.filter((f) => {
      const text = fs.readFileSync(path.join("src/app/(app)/dashboard", f), "utf8")
      const shows = /fallback=\{<(?!PageSkeleton|Skeleton|BrandedLoader|CandidateFormSkeleton)/.test(text) || /Loading [a-z ]+(\.\.\.|…)/.test(text)
      return shows && !text.includes("PAGE_LOADING") && !text.includes("BrandedLoader")
    })
    expect(blind).toEqual([])
  })
})
