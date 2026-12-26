/**
 * TEST12: quotation create false timeout (>60 s "Saving", record existed after refresh) and
 * archive enquiry 60-90 s then "Something went wrong".
 *
 * Root causes pinned here:
 *  - form-kit checked hasIdempotentSaveKey(data) BEFORE the action wrapper injected the
 *    submissionKey into the FormData, so the verify-retry never ran for BD creates;
 *  - createQuotationAction redirect()ed server-side, so the action response rendered the
 *    quotation detail page before the form stopped showing "Saving...";
 *  - archive had no client timeout, no stale-connection retry and no verify-before-error.
 * PGlite in-memory; no production data.
 */
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { authState } = vi.hoisted(() => ({
  authState: { currentUser: { id: "t12-admin", name: "Admin", email: "t12-admin@example.com", role: "admin" } },
}))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => authState.currentUser,
    getRequestUser: () => undefined,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (permission: Parameters<typeof can>[1]) => {
      if (!can(authState.currentUser.role, permission)) throw new PermissionError("Forbidden")
      return authState.currentUser
    },
  }
})
vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { ensureTestUserWithOrg } from "./helpers/tenant-fixture"
import {
  archiveBdRecord,
  bdArchiveStatus,
  createCompany,
  createEnquiry,
  createQuotation,
  quotationCreateStatus,
} from "@/lib/business-development/service"
import { hasIdempotentSaveKey, SaveTimeoutError, withVerifiedSaveTimeout } from "@/lib/save-timeout"

const read = (p: string) => readFileSync(p, "utf8")
let client: PGlite
let db: Db
let seq = 0

async function enquiry() {
  const { company } = await createCompany({ name: `T12 Co ${++seq}` })
  const e = await createEnquiry({ companyId: company.id, enquiryDate: "2026-12-01", description: "T12 enquiry" })
  return { company, enquiry: e }
}
const quoteInput = (enquiryId: string, key: string) => ({
  enquiryId,
  quoteDate: "2026-12-03",
  currency: "INR",
  items: [{ description: "Placement fee", quantity: "1", unitPrice: "10000" }],
  submissionKey: key,
})

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "t12-admin", name: "Admin", email: "t12-admin@example.com", role: "admin" })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("TEST12 quotation create: idempotent by submission key", () => {
  it("re-sending the same form returns the saved quotation, even at attempt 1 again", async () => {
    const { enquiry: e } = await enquiry()
    const first = await createQuotation({ ...quoteInput(e.id, "t12-key-1"), submissionAttempt: "1" })
    // Managers cannot read audit rows, so the second save must not depend on them.
    await db.delete(s.auditLogs)
    // Timeout verify-retry (attempt 2) and a remount that kept the key but reset the counter (attempt 1):
    const retry = await createQuotation({ ...quoteInput(e.id, "t12-key-1"), submissionAttempt: "2" })
    const remount = await createQuotation({ ...quoteInput(e.id, "t12-key-1"), submissionAttempt: "1" })
    expect(retry.id).toBe(first.id)
    expect(remount.id).toBe(first.id)
    expect(remount.quoteNumber).toBe(first.quoteNumber)
    const rows = await db.select().from(s.bdQuotations).where(eq(s.bdQuotations.enquiryId, e.id))
    expect(rows).toHaveLength(1)
    const items = await db.select().from(s.bdQuotationItems).where(eq(s.bdQuotationItems.quotationId, first.id))
    expect(items).toHaveLength(1)
  })

  it("a fresh form (different key) still creates a deliberate second identical quotation", async () => {
    const { enquiry: e } = await enquiry()
    const first = await createQuotation({ ...quoteInput(e.id, "t12-key-2"), submissionAttempt: "1" })
    const second = await createQuotation({ ...quoteInput(e.id, "t12-key-3"), submissionAttempt: "1" })
    expect(second.id).not.toBe(first.id)
  })

  it("verify read finds the landed save by key and nothing for an unknown key", async () => {
    const { enquiry: e } = await enquiry()
    expect(await quotationCreateStatus({ enquiryId: e.id, submissionKey: "t12-key-4" })).toBeNull()
    const first = await createQuotation({ ...quoteInput(e.id, "t12-key-4"), submissionAttempt: "1" })
    expect(await quotationCreateStatus({ enquiryId: e.id, submissionKey: "t12-key-4" })).toEqual({
      id: first.id,
      quoteNumber: first.quoteNumber,
    })
    expect(await quotationCreateStatus({ enquiryId: e.id, submissionKey: "nope" })).toBeNull()
  })

  it("archived enquiry/company still refuse a quotation (folded lock query)", async () => {
    const { company, enquiry: e } = await enquiry()
    await archiveBdRecord({ kind: "enquiry", id: e.id, reason: "T12 cleanup" })
    await expect(createQuotation({ ...quoteInput(e.id, "t12-key-5"), submissionAttempt: "1" })).rejects.toThrow(/archived/i)
    void company
  })
})

describe("TEST12 archive enquiry: fast-path cascade + verify read", () => {
  it("archives enquiry + quotation, keeps the company, and status verify reports it", async () => {
    const { company, enquiry: e } = await enquiry()
    await createQuotation({ ...quoteInput(e.id, "t12-key-6"), submissionAttempt: "1" })
    expect(await bdArchiveStatus({ kind: "enquiry", id: e.id })).toEqual({ archived: false, archivedAt: null })
    const result = await archiveBdRecord({ kind: "enquiry", id: e.id, reason: "T12 archive" })
    expect(result.archived).toEqual({ companies: 0, enquiries: 1, quotations: 1, workOrders: 0, invoices: 0, payments: 0 })
    const status = await bdArchiveStatus({ kind: "enquiry", id: e.id })
    expect(status.archived).toBe(true)
    expect(status.archivedAt).toBeTruthy()
    expect((await bdArchiveStatus({ kind: "company", id: company.id })).archived).toBe(false)
    // Service still refuses a direct second archive; the action layer turns that into success.
    await expect(archiveBdRecord({ kind: "enquiry", id: e.id, reason: "again" })).rejects.toThrow(/already archived/i)
  })
})

describe("TEST12 client verify-before-error wiring", () => {
  it("the dedupe key only exists after the action wrapper runs, so form-kit starts first, then checks", () => {
    const data = new FormData()
    expect(hasIdempotentSaveKey(data)).toBe(false) // before the wrapper: the old check always saw this
    data.set("submissionKey", "k") // useSubmissionKey injects it when the action is invoked
    expect(hasIdempotentSaveKey(data)).toBe(true)
    const kit = read("src/components/form/form-kit.tsx")
    expect(kit.indexOf("const first = action(data)")).toBeLessThan(kit.indexOf("const idempotent = hasIdempotentSaveKey(data)"))
    expect(kit).toContain("result?.redirectTo")
  })

  it("verify retry gets a longer budget than the first attempt", async () => {
    let attempts = 0
    const result = await withVerifiedSaveTimeout<string>(
      () => {
        attempts += 1
        return new Promise<never>(() => {})
      },
      () => new Promise((r) => setTimeout(() => r("saved"), 30)),
      5,
      1_000,
    )
    expect(result).toBe("saved")
    expect(attempts).toBe(1)
    await expect(withVerifiedSaveTimeout(() => new Promise<never>(() => {}), null, 5)).rejects.toBeInstanceOf(SaveTimeoutError)
  })

  it("quotation create returns redirectTo; archive action retries stale connections and verifies", () => {
    const actions = read("src/app/(app)/dashboard/business-development/actions.ts")
    expect(actions).toContain("return { redirectTo: `/dashboard/quotations/${result.data.id}?saved=created` }")
    expect(actions).toContain("archiveStatusAction")
    expect(actions).toContain('"BD archive"')
    expect(actions).toMatch(/already archived/)
    const client = read("src/components/business-development/archive-action.tsx")
    expect(client).toContain("archiveStatusAction")
    expect(client).toContain("attemptArchive")
  })
})
