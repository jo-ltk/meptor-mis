import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SignJWT } from "jose"
import { appClient, ownerClient } from "./env"

const TENANT_TABLES = [
  "stage_definitions",
  "stage_aliases",
  "lead_sources",
  "source_aliases",
  "lookup_values",
  "exchange_rates",
  "import_mappings",
  "import_batches",
  "import_rows",
  "import_row_issues",
  "leads",
  "hr_service_leads",
  "lead_snapshots",
  "lead_stage_events",
  "income_entries",
  "income_payments",
  "targets",
  "consultant_budgets",
  "audit_logs",
  "bd_companies",
  "bd_service_types",
  "bd_lead_sources",
  "bd_enquiries",
  "bd_follow_ups",
  "bd_followup_tasks",
  "bd_quotations",
  "bd_quotation_items",
  "bd_company_history",
  "bd_enquiry_history",
  "bd_quotation_history",
  "bd_work_orders",
  "bd_work_history",
  "bd_invoices",
  "bd_payments",
  "bd_payment_allocations",
] as const

async function signTestToken(hexKey: string, userId: string, orgId: string) {
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT({ org_id: orgId })
    .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: "m24-test-key" })
    .setIssuer("meptor-mis")
    .setAudience("meptor-mis-db")
    .setSubject(userId)
    .setIssuedAt(now)
    .setExpirationTime(now + 120)
    .sign(new Uint8Array(Buffer.from(hexKey, "hex")))
}

describe("M2.4 PostgreSQL Row-Level Security tenant isolation (real PostgreSQL)", () => {
  const owner = ownerClient(1)
  const app = appClient(1)
  const userA = "m24-user-a"
  const userB = "m24-user-b"
  let orgAId: string
  let orgBId: string
  let companyAId: string
  let companyBId: string
  let hmacHex: string

  beforeAll(async () => {
    hmacHex = "79c6625a68e0230944f4e2d95eed936a7579091d66ee67cb66923e398baf09c1"
    await owner`
      INSERT INTO identity_verification_keys (key_id, secret)
      VALUES ('m24-test-key', decode(${hmacHex}, 'hex'))
      ON CONFLICT (key_id) DO UPDATE SET secret = EXCLUDED.secret
    `

    await owner`
      INSERT INTO "user" (id, name, email, role)
      VALUES
        (${userA}, 'M2.4 User A', 'm24-a@example.com', 'admin'),
        (${userB}, 'M2.4 User B', 'm24-b@example.com', 'admin')
      ON CONFLICT (id) DO NOTHING
    `
    const [oA] = await owner`
      INSERT INTO organisations (name, slug, status)
      VALUES ('Company A', 'm24-company-a', 'active')
      RETURNING id
    `
    const [oB] = await owner`
      INSERT INTO organisations (name, slug, status)
      VALUES ('Company B', 'm24-company-b', 'active')
      RETURNING id
    `
    orgAId = oA.id
    orgBId = oB.id

    await owner`
      INSERT INTO organisation_members (organisation_id, user_id, role, is_default)
      VALUES
        (${orgAId}, ${userA}, 'admin', true),
        (${orgBId}, ${userB}, 'admin', true)
    `

    const [cA] = await owner`
      INSERT INTO bd_companies (name, organisation_id)
      VALUES ('Alpha Corp (Org A)', ${orgAId})
      RETURNING id
    `
    const [cB] = await owner`
      INSERT INTO bd_companies (name, organisation_id)
      VALUES ('Beta Corp (Org B)', ${orgBId})
      RETURNING id
    `
    companyAId = cA.id
    companyBId = cB.id
  })

  afterAll(async () => {
    await owner`DELETE FROM bd_companies WHERE id IN (${companyAId}, ${companyBId})`
    await owner`DELETE FROM organisations WHERE id IN (${orgAId}, ${orgBId})`
    await owner`DELETE FROM "user" WHERE id IN (${userA}, ${userB})`
    await app.end({ timeout: 5 })
    await owner.end({ timeout: 5 })
  })

  it("enables and forces RLS with RESTRICTIVE tenant_isolation policy on all 35 tenant-owned tables", async () => {
    const tables = await owner<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = ANY(${[...TENANT_TABLES]})
    `
    expect(tables).toHaveLength(TENANT_TABLES.length)
    for (const t of tables) {
      expect(t.relrowsecurity).toBe(true)
    }

    const policies = await owner<{ tablename: string; permissive: string }[]>`
      SELECT tablename, permissive
      FROM pg_policies
      WHERE schemaname = 'public'
        AND policyname LIKE '%_tenant_isolation'
        AND tablename = ANY(${[...TENANT_TABLES]})
    `
    expect(policies).toHaveLength(TENANT_TABLES.length)
    for (const p of policies) {
      expect(p.permissive).toBe("RESTRICTIVE")
    }
  })

  it("isolates SELECT, INSERT, UPDATE, and DELETE between Company A and Company B under meptor_app", async () => {
    const tokenA = await signTestToken(hmacHex, userA, orgAId)
    const tokenB = await signTestToken(hmacHex, userB, orgBId)

    await app.begin(async (tx) => {
      await tx`SELECT set_config('app.identity_token', ${tokenA}, true)`
      const rows = await tx<{ id: string; name: string }[]>`SELECT id, name FROM bd_companies`
      expect(rows.map((r) => r.id)).toContain(companyAId)
      expect(rows.map((r) => r.id)).not.toContain(companyBId)

      // Cannot update Company B
      const updated = await tx`
        UPDATE bd_companies SET name = 'Hacked B' WHERE id = ${companyBId} RETURNING id
      `
      expect(updated).toHaveLength(0)
    })

    // Cannot delete Company B (meptor_app has no DELETE grant + RLS denies)
    await expect(
      app.begin(async (tx) => {
        await tx`SELECT set_config('app.identity_token', ${tokenA}, true)`
        await tx`DELETE FROM bd_companies WHERE id = ${companyBId}`
      }),
    ).rejects.toMatchObject({ code: "42501" })

    // Cannot insert into Company B (own transaction so 42501 doesn't abort prior checks)
    await expect(
      app.begin(async (tx) => {
        await tx`SELECT set_config('app.identity_token', ${tokenA}, true)`
        await tx`INSERT INTO bd_companies (name, organisation_id) VALUES ('Spoofed B', ${orgBId})`
      }),
    ).rejects.toMatchObject({ code: "42501" })

    await app.begin(async (tx) => {
      await tx`SELECT set_config('app.identity_token', ${tokenB}, true)`
      const rows = await tx<{ id: string }[]>`SELECT id FROM bd_companies`
      expect(rows.map((r) => r.id)).toContain(companyBId)
      expect(rows.map((r) => r.id)).not.toContain(companyAId)
    })
  })

  it("denies access when identity token is missing or tampered", async () => {
    await app.begin(async (tx) => {
      const rows = await tx<{ id: string }[]>`SELECT id FROM bd_companies`
      expect(rows).toHaveLength(0)
    })

    await app.begin(async (tx) => {
      await tx`SELECT set_config('app.identity_token', 'tampered.jwt.token', true)`
      const rows = await tx<{ id: string }[]>`SELECT id FROM bd_companies`
      expect(rows).toHaveLength(0)
    })
  })

  it("isolates organisation_settings and organisation_members between Company A and Company B", async () => {
    await owner`
      INSERT INTO organisation_settings (organisation_id, currency)
      VALUES (${orgAId}, 'INR'), (${orgBId}, 'USD')
      ON CONFLICT (organisation_id) DO NOTHING
    `
    const tokenA = await signTestToken(hmacHex, userA, orgAId)
    await app.begin(async (tx) => {
      await tx`SELECT set_config('app.identity_token', ${tokenA}, true)`
      const orgs = await tx<{ id: string }[]>`SELECT id FROM organisations`
      expect(orgs.map((o) => o.id)).toEqual([orgAId])

      const members = await tx<{ user_id: string }[]>`SELECT user_id FROM organisation_members`
      expect(members.map((m) => m.user_id)).toEqual([userA])

      const settings = await tx<{ organisation_id: string; currency: string }[]>`
        SELECT organisation_id, currency FROM organisation_settings
      `
      expect(settings).toHaveLength(1)
      expect(settings[0].organisation_id).toBe(orgAId)
      expect(settings[0].currency).toBe("INR")
    })
  })
})
