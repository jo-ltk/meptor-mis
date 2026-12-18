import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { ownerClient } from "./env"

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

const GLOBAL_TABLES = ["user", "session", "account", "verification", "two_factor", "rate_limit"] as const

describe("M2.1 organisation database foundation (real PostgreSQL)", () => {
  const owner = ownerClient(1)
  const testUserId = "m21-test-user-1"
  let orgId: string

  beforeAll(async () => {
    await owner`
      INSERT INTO "user" (id, name, email, role)
      VALUES (${testUserId}, 'M2.1 Test User', 'm21-test@example.com', 'admin')
      ON CONFLICT (id) DO NOTHING
    `
  })

  afterAll(async () => {
    if (orgId) {
      await owner`DELETE FROM organisations WHERE id = ${orgId}`
    }
    await owner`DELETE FROM "user" WHERE id = ${testUserId}`
    await owner.end({ timeout: 5 })
  })

  it("creates an organisation with defaults and enforces unique slugs", async () => {
    const [org] = await owner`
      INSERT INTO organisations (name, slug)
      VALUES ('Meptor Test Org', 'meptor-test-org')
      RETURNING id, name, slug, status, plan
    `
    orgId = org.id
    expect(org.name).toBe("Meptor Test Org")
    expect(org.slug).toBe("meptor-test-org")
    expect(org.status).toBe("active")
    expect(org.plan).toBe("free")

    await expect(owner`INSERT INTO organisations (name, slug) VALUES ('Duplicate Org', 'meptor-test-org')`).rejects.toMatchObject({
      code: "23505",
    })
  })

  it("creates organisation membership and rejects duplicate (organisation_id, user_id)", async () => {
    const [member] = await owner`
      INSERT INTO organisation_members (organisation_id, user_id, role, is_default)
      VALUES (${orgId}, ${testUserId}, 'admin', true)
      RETURNING id, organisation_id, user_id, role, is_default
    `
    expect(member.organisation_id).toBe(orgId)
    expect(member.user_id).toBe(testUserId)
    expect(member.role).toBe("admin")
    expect(member.is_default).toBe(true)

    await expect(
      owner`
        INSERT INTO organisation_members (organisation_id, user_id, role)
        VALUES (${orgId}, ${testUserId}, 'viewer')
      `,
    ).rejects.toMatchObject({ code: "23505" })
  })

  it("enforces foreign-key constraints on organisation_members and organisation_settings", async () => {
    const missingOrgId = "00000000-0000-0000-0000-000000000000"
    await expect(
      owner`
        INSERT INTO organisation_members (organisation_id, user_id, role)
        VALUES (${missingOrgId}, ${testUserId}, 'viewer')
      `,
    ).rejects.toMatchObject({ code: "23503" })

    await expect(
      owner`
        INSERT INTO organisation_members (organisation_id, user_id, role)
        VALUES (${orgId}, 'non-existent-user', 'viewer')
      `,
    ).rejects.toMatchObject({ code: "23503" })

    await expect(
      owner`
        INSERT INTO organisation_settings (organisation_id)
        VALUES (${missingOrgId})
      `,
    ).rejects.toMatchObject({ code: "23503" })
  })

  it("creates organisation_settings with defaults and enforces one row per organisation", async () => {
    const [settings] = await owner`
      INSERT INTO organisation_settings (organisation_id)
      VALUES (${orgId})
      RETURNING organisation_id, currency, fiscal_year_start, data_mode, ai_enabled
    `
    expect(settings.organisation_id).toBe(orgId)
    expect(settings.currency).toBe("INR")
    expect(settings.fiscal_year_start).toBe(4)
    expect(settings.data_mode).toBe("live")
    expect(settings.ai_enabled).toBe(true)

    await expect(owner`INSERT INTO organisation_settings (organisation_id) VALUES (${orgId})`).rejects.toMatchObject({ code: "23505" })
  })

  it("adds nullable organisation_id and index to all 35 tenant-owned tables", async () => {
    const cols = await owner<{ table_name: string; is_nullable: string; data_type: string }[]>`
      SELECT table_name, is_nullable, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND column_name = 'organisation_id'
        AND table_name = ANY(${[...TENANT_TABLES]})
    `
    expect(cols).toHaveLength(TENANT_TABLES.length)
    for (const c of cols) {
      expect(c.is_nullable).toBe(c.table_name === "audit_logs" ? "YES" : "NO")
      expect(c.data_type).toBe("uuid")
    }

    const idxs = await owner<{ tablename: string }[]>`
      SELECT tablename
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname LIKE '%_org_idx'
        AND tablename = ANY(${[...TENANT_TABLES]})
    `
    expect(idxs).toHaveLength(TENANT_TABLES.length)
  })

  it("keeps global authentication tables free of organisation_id (settings became organisation-scoped in migration 0038)", async () => {
    const cols = await owner<{ table_name: string }[]>`
      SELECT table_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND column_name = 'organisation_id'
        AND table_name = ANY(${[...GLOBAL_TABLES]})
    `
    expect(cols).toHaveLength(0)
  })
})
