/** Targeted local-only connection-pool burst. Run through `node scripts/with-env.mjs pg ...`. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { eq } from "drizzle-orm"
import { closeDb, getDb } from "@/db"
import { withUserContext } from "@/db/rls"
import * as s from "@/db/schema"
import { appUrl, ensureVerified, ownerClient } from "./env"

const identityId = "pg-pool-cap-admin"
const keyId = "pg-pool-cap"
const keyHex = "79c6625a68e0230944f4e2d95eed936a7579091d66ee67cb66923e398baf09c1"
const owner = ownerClient(1)
const run = Math.random().toString(36).slice(2, 8)
const stageKey = `pool_cap_${run}`
const sourceName = `Pool cap ${run}`
const leadName = `RLS action ${run}`
const settingStageLabel = `Pool Cap Stage ${run}`
let stageId = 0
let settingsStageId = 0
let sourceId = 0
let leadId: string | undefined

const { authState } = vi.hoisted(() => ({
  authState: { user: { id: "pg-pool-cap-admin", name: "Pool cap admin", email: "pool-cap-admin@example.test", role: "admin" } },
}))
vi.mock("@/lib/session", async () => {
  const { can } = await import("@/lib/permissions")
  class PermissionError extends Error {}
  return {
    PermissionError,
    SessionEndedError: class SessionEndedError extends PermissionError {},
    getCurrentUser: async () => authState.user,
    getRequestUser: () => undefined,
    withRequestUser: async (_user: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async (permission: Parameters<typeof can>[1]) => {
      if (!can(authState.user.role, permission)) throw new PermissionError("Forbidden")
      return authState.user
    },
    requireLeadTypeModule: async () => authState.user,
  }
})
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT:${url}`)
  },
}))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, unstable_cache: (fn: () => unknown) => fn }))

beforeAll(async () => {
  await ensureVerified()
  await closeDb()
  process.env.DATABASE_URL = appUrl
  process.env.DATABASE_POOL_MAX = "1"
  process.env.DATABASE_IDENTITY_HMAC_KEY = keyHex
  process.env.DATABASE_IDENTITY_KEY_ID = keyId
  await owner`insert into identity_verification_keys (key_id, secret) values (${keyId}, ${Buffer.from(keyHex, "hex")}) on conflict (key_id) do update set secret = excluded.secret`
  await owner`insert into "user" (id, name, email, role, banned) values (${identityId}, 'Pool cap admin', 'pool-cap-admin@example.test', 'admin', false) on conflict (id) do update set role = 'admin', banned = false`
  await owner`insert into organisations (id, name, slug, status) values ('00000000-0000-4000-8000-000000000001', 'Pool Cap Org', 'pool-cap-org', 'active') on conflict (id) do nothing`
  await owner`insert into organisation_members (organisation_id, user_id, role, is_default) values ('00000000-0000-4000-8000-000000000001', ${identityId}, 'admin', true) on conflict (organisation_id, user_id) do nothing`
  const [stage] =
    await owner`insert into stage_definitions (organisation_id, lead_type, key, label, rank, category) values ('00000000-0000-4000-8000-000000000001', 'candidate', ${stageKey}, ${stageKey}, 1, 'open') returning id`
  const [source] =
    await owner`insert into lead_sources (organisation_id, name, platform) values ('00000000-0000-4000-8000-000000000001', ${sourceName}, 'google') returning id`
  stageId = Number(stage.id)
  sourceId = Number(source.id)
  expect(getDb()).toBeDefined()
})

afterAll(async () => {
  await closeDb()
  if (leadId) {
    await owner`delete from audit_logs where entity_id = ${leadId}`
    await owner`delete from lead_stage_events where lead_id = ${leadId}`
    await owner`delete from leads where id = ${leadId}`
  }
  if (stageId) await owner`delete from stage_definitions where id = ${stageId}`
  if (settingsStageId) {
    await owner`delete from audit_logs where action in ('settings.stage_add', 'settings.stage_move') and (details->>'label' = ${settingStageLabel} or details->>'id' = ${String(settingsStageId)})`
    await owner`delete from stage_definitions where id = ${settingsStageId}`
  }
  if (sourceId) await owner`delete from lead_sources where id = ${sourceId}`
  await owner`delete from identity_verification_keys where key_id = ${keyId}`
  await owner`delete from "user" where id = ${identityId}`
  await owner.end()
})

describe("local PostgreSQL pool cap", () => {
  it("queues 30 simultaneous verified reads through one app connection without failures", async () => {
    expect((await import("@/db")).poolMax("app")).toBe(1)
    const results = await Promise.allSettled(
      Array.from({ length: 30 }, async () =>
        withUserContext(identityId, "00000000-0000-4000-8000-000000000001", async (tx) => {
          const rows = await tx.select({ key: s.settings.key }).from(s.settings).limit(1)
          return rows.length
        }),
      ),
    )
    expect(results.filter((r) => r.status === "rejected")).toEqual([])
    expect(results).toHaveLength(30)
    const failures = results.filter((r) => r.status === "rejected")
    expect(failures).toEqual([])
    const afterBurst = await withUserContext(identityId, "00000000-0000-4000-8000-000000000001", async (tx) =>
      tx.select({ id: s.user.id }).from(s.user).where(eq(s.user.id, identityId)),
    )
    expect(afterBurst).toHaveLength(1)
  })

  it("creates an audited candidate through the restricted role and denies a Viewer", async () => {
    process.env.DATABASE_POOL_MAX = "1"
    const candidates = await import("@/app/(app)/dashboard/candidate-actions")
    const form = new FormData()
    for (const [key, value] of Object.entries({
      name: leadName,
      enquiryDate: new Date().toISOString().slice(0, 10),
      sourceId: String(sourceId),
      stageId: String(stageId),
      phone: "9000000000",
      email: `candidate-${run}@example.test`,
      jobRole: "QA",
      location: "Local",
      assignedTo: "",
      notes: "RLS context check",
    }))
      form.set(key, value)
    let redirect = ""
    try {
      await candidates.createCandidateAction(form)
    } catch (error) {
      redirect = String((error as Error).message)
    }
    expect(redirect).toMatch(/^REDIRECT:\/dashboard\/candidates\?scope=all&lead=/)
    leadId = redirect.split("lead=")[1]
    const audits = await owner`select user_id, action from audit_logs where entity_id = ${leadId}`
    expect(audits).toEqual([{ user_id: identityId, action: "candidate.create.manual" }])

    authState.user = { ...authState.user, role: "viewer" }
    expect(await candidates.createCandidateAction(form)).toMatchObject({ error: "Forbidden" })
    authState.user = { ...authState.user, role: "admin" }
  })

  it("runs settings and import server actions inside the outer verified transaction", async () => {
    const transaction = vi.spyOn(getDb(), "transaction")
    const settings = await import("@/app/(app)/dashboard/admin/settings/actions")
    const added = await settings.addStage({ leadType: "candidate", label: settingStageLabel, category: "open", afterStageId: null })
    expect(added).toEqual({ ok: true, data: true })
    const [stage] = await owner`select id from stage_definitions where label = ${settingStageLabel}`
    settingsStageId = Number(stage.id)
    const moved = await settings.moveStage({ id: settingsStageId, direction: "up" })
    expect(moved).toEqual({ ok: true, data: true })
    expect(transaction).toHaveBeenCalledTimes(2)
    transaction.mockRestore()

    const imports = await import("@/app/(app)/dashboard/imports/actions")
    const upload = await imports.requestUpload({ filename: "local.csv", size: 12, contentType: "text/csv" })
    expect(upload.ok).toBe(true)
    authState.user = { ...authState.user, role: "viewer" }
    const forbidden = await imports.requestUpload({ filename: "local.csv", size: 12, contentType: "text/csv" })
    expect(forbidden).toMatchObject({ ok: false, error: "Forbidden" })
    authState.user = { ...authState.user, role: "admin" }
  })
})
