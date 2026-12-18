import { afterAll, describe, expect, it } from "vitest"
import { ownerClient } from "./env"

const MEPTOR_ORG_ID = "00000000-0000-4000-8000-000000000001"

const BUSINESS_TABLES = [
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

describe("M2.3 original organisation backfill & constraint enforcement (real PostgreSQL)", () => {
  const owner = ownerClient(1)

  afterAll(async () => {
    await owner.end({ timeout: 5 })
  })

  it("provisions the deterministic original Meptor organisation and settings", async () => {
    const [org] = await owner`
      SELECT id, name, slug, status, plan
      FROM organisations
      WHERE slug = 'meptor'
    `
    expect(org).toBeDefined()
    expect(org.id).toBe(MEPTOR_ORG_ID)
    expect(org.name).toBe("Meptor")
    expect(org.status).toBe("active")

    const [settings] = await owner`
      SELECT organisation_id, currency, fiscal_year_start, data_mode, ai_enabled
      FROM organisation_settings
      WHERE organisation_id = ${MEPTOR_ORG_ID}
    `
    expect(settings).toBeDefined()
    expect(settings.currency).toBe("INR")
  })

  it("enforces NOT NULL on all 34 business tenant-owned tables and has zero NULL rows across all 35 tables", async () => {
    const cols = await owner<{ table_name: string; is_nullable: string }[]>`
      SELECT table_name, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND column_name = 'organisation_id'
        AND table_name = ANY(${[...BUSINESS_TABLES]})
    `
    expect(cols).toHaveLength(BUSINESS_TABLES.length)
    for (const c of cols) {
      expect(c.is_nullable).toBe("NO")
    }

    for (const tbl of BUSINESS_TABLES) {
      const [{ nulls }] = await owner.unsafe<{ nulls: number }[]>(
        `SELECT count(*)::int AS nulls FROM "${tbl}" WHERE "organisation_id" IS NULL`,
      )
      expect(nulls).toBe(0)
    }
  })

  it("rejects inserting a NULL organisation_id or invalid foreign-key organisation_id", async () => {
    await expect(owner`INSERT INTO bd_companies (name, organisation_id) VALUES ('Invalid Null Org Co', NULL)`).rejects.toMatchObject({
      code: "23502",
    })

    await expect(
      owner`
        INSERT INTO bd_companies (name, organisation_id)
        VALUES ('Invalid FK Org Co', '00000000-0000-0000-0000-000000000099')
      `,
    ).rejects.toMatchObject({ code: "23503" })
  })
})
