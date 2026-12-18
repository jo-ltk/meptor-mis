import { randomUUID } from "node:crypto"
import { and, eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import * as s from "@/db/schema"
import { appUrl, authUrl, ensureVerified, ownerClient } from "./env"

// Modules read DATABASE_URL lazily; tests/pg/setup-env.ts points them at the disposable database (restricted roles).
let getAuthDb: typeof import("@/db").getAuthDb
let closeDb: typeof import("@/db").closeDb
let withUserContext: typeof import("@/db/rls").withUserContext
let audit: typeof import("@/lib/audit").audit
let createOrganisationForUser: typeof import("@/lib/organisation-context").createOrganisationForUser
let getSettings: typeof import("@/lib/settings").getSettings
let setSetting: typeof import("@/lib/settings").setSetting
let loadEngine: typeof import("@/lib/reporting/load").loadEngine
let loadAuditPageData: typeof import("@/lib/page-data").loadAuditPageData
let loadImportHistoryData: typeof import("@/lib/page-data").loadImportHistoryData

/**
 * Milestone 2 acceptance: two organisations on the real restricted runtime role (RLS enforced, no superuser).
 * Both organisations deliberately use IDENTICAL business keys (quote / order / invoice numbers, payment idempotency key,
 * recruitment record ID) to prove those keys are per organisation (migration 0038), then prove that recruitment,
 * quotations, orders, invoices, payments, reports, settings, audit logs and paginated lists never cross the boundary.
 */
describe("M2 two-organisation acceptance (real PostgreSQL, restricted role)", () => {
  const ua = `m28_a_${randomUUID()}`
  const ub = `m28_b_${randomUUID()}`
  const run = randomUUID().slice(0, 8)
  const SAME = {
    quote: `QT-SAME-${run}`,
    order: `WO-SAME-${run}`,
    invoice: `INV-SAME-${run}`,
    idem: `idem-same-${run}`,
    ext: `EXT-SAME-${run}`,
  }
  let orgA = ""
  let orgB = ""
  let owner: ReturnType<typeof ownerClient>
  const ids: Record<
    "a" | "b",
    { company: string; enquiry: string; quote: string; order: string; invoice: string; payment: string; lead: string }
  > = {
    a: {} as never,
    b: {} as never,
  }

  async function seed(userId: string, org: string, label: string) {
    return withUserContext(userId, org, async (tx) => {
      const [company] = await tx
        .insert(s.bdCompanies)
        .values({ organisationId: org, name: `Company ${label} ${run}` })
        .returning()
      const [enquiry] = await tx
        .insert(s.bdEnquiries)
        .values({ organisationId: org, companyId: company.id, enquiryDate: "2026-12-01" })
        .returning()
      const [quote] = await tx
        .insert(s.bdQuotations)
        .values({
          organisationId: org,
          quoteNumber: SAME.quote,
          companyId: company.id,
          enquiryId: enquiry.id,
          quoteDate: "2026-12-01",
          amountMinor: 100000,
          subtotalMinor: 100000,
          currency: "INR",
        })
        .returning()
      const [order] = await tx
        .insert(s.bdWorkOrders)
        .values({
          organisationId: org,
          orderNumber: SAME.order,
          companyId: company.id,
          enquiryId: enquiry.id,
          quotationId: quote.id,
          agreedAmountMinor: 100000,
          currency: "INR",
        })
        .returning()
      const [invoice] = await tx
        .insert(s.bdInvoices)
        .values({
          organisationId: org,
          invoiceNumber: SAME.invoice,
          companyId: company.id,
          workOrderId: order.id,
          invoiceDate: "2026-12-02",
          amountMinor: 100000,
          currency: "INR",
        })
        .returning()
      const [payment] = await tx
        .insert(s.bdPayments)
        .values({
          organisationId: org,
          companyId: company.id,
          paymentDate: "2026-12-03",
          amountMinor: 50000,
          currency: "INR",
          idempotencyKey: SAME.idem,
        })
        .returning()
      const [stage] = await tx
        .select()
        .from(s.stageDefinitions)
        .where(and(eq(s.stageDefinitions.organisationId, org), eq(s.stageDefinitions.leadType, "candidate")))
        .limit(1)
      const [lead] = await tx
        .insert(s.leads)
        .values({
          organisationId: org,
          leadType: "candidate",
          name: `Candidate ${label} ${run}`,
          enquiryDate: "2026-12-01",
          stageId: stage.id,
          externalId: SAME.ext,
        })
        .returning()
      return {
        company: company.id,
        enquiry: enquiry.id,
        quote: quote.id,
        order: order.id,
        invoice: invoice.id,
        payment: payment.id,
        lead: lead.id,
      }
    })
  }

  beforeAll(async () => {
    await ensureVerified()
    process.env.DATABASE_URL = appUrl
    process.env.AUTH_DATABASE_URL = authUrl
    ;({ getAuthDb, closeDb } = await import("@/db"))
    ;({ withUserContext } = await import("@/db/rls"))
    ;({ audit } = await import("@/lib/audit"))
    ;({ createOrganisationForUser } = await import("@/lib/organisation-context"))
    ;({ getSettings, setSetting } = await import("@/lib/settings"))
    ;({ loadEngine } = await import("@/lib/reporting/load"))
    ;({ loadAuditPageData, loadImportHistoryData } = await import("@/lib/page-data"))
    const now = new Date()
    await getAuthDb()
      .insert(s.user)
      .values(
        [ua, ub].map((id) => ({
          id,
          name: id,
          email: `${id}@example.com`,
          emailVerified: true,
          role: "admin",
          createdAt: now,
          updatedAt: now,
        })),
      )
    owner = ownerClient(1)
    const hex = process.env.DATABASE_IDENTITY_HMAC_KEY
    if (!hex) throw new Error("DATABASE_IDENTITY_HMAC_KEY is required for PostgreSQL tests.")
    await owner`INSERT INTO identity_verification_keys (key_id, secret) VALUES ('v1', ${Buffer.from(hex, "hex")}) ON CONFLICT (key_id) DO UPDATE SET secret = excluded.secret`
    orgA = (await createOrganisationForUser({ userId: ua, name: "M28 A", slug: `m28-a-${run}` })).organisationId
    orgB = (await createOrganisationForUser({ userId: ub, name: "M28 B", slug: `m28-b-${run}` })).organisationId
  })

  afterAll(async () => {
    for (const o of [orgA, orgB].filter(Boolean)) {
      // Children first: the BD foreign keys are RESTRICT.
      for (const t of [
        "bd_payment_allocations",
        "bd_payments",
        "bd_invoices",
        "bd_work_history",
        "bd_work_orders",
        "bd_quotation_items",
        "bd_quotation_history",
        "bd_quotations",
        "bd_followup_tasks",
        "bd_follow_ups",
        "bd_enquiry_history",
        "bd_enquiries",
        "bd_company_history",
        "bd_companies",
        "lead_stage_events",
        "leads",
        "settings",
        "audit_logs",
      ]) {
        await owner.unsafe(`DELETE FROM ${t} WHERE organisation_id = $1`, [o]).catch(() => undefined)
      }
      await owner`DELETE FROM organisations WHERE id = ${o}`.catch(() => undefined)
    }
    for (const id of [ua, ub])
      await getAuthDb()
        .delete(s.user)
        .where(eq(s.user.id, id))
        .catch(() => undefined)
    await owner.end({ timeout: 5 })
    await closeDb()
  })

  it("identical quote, order and invoice numbers, payment idempotency keys and recruitment IDs can exist in two organisations", async () => {
    ids.a = await seed(ua, orgA, "A")
    ids.b = await seed(ub, orgB, "B") // would have failed with a unique violation before migration 0038
    const rows = await owner`select organisation_id from bd_invoices where invoice_number = ${SAME.invoice}`
    expect(rows.map((r) => r.organisation_id).sort()).toEqual([orgA, orgB].sort())
  })

  it("keys are still unique inside one organisation", async () => {
    type Tx = Parameters<Parameters<typeof withUserContext>[2]>[0]
    const dup = (fn: (tx: Tx) => Promise<unknown>) => expect(withUserContext(ua, orgA, fn)).rejects.toThrow()
    await dup((tx) =>
      tx.insert(s.bdInvoices).values({
        organisationId: orgA,
        invoiceNumber: SAME.invoice,
        companyId: ids.a.company,
        workOrderId: ids.a.order,
        invoiceDate: "2026-12-04",
        amountMinor: 1,
        currency: "INR",
      }),
    )
    await dup((tx) =>
      tx.insert(s.bdPayments).values({
        organisationId: orgA,
        companyId: ids.a.company,
        paymentDate: "2026-12-04",
        amountMinor: 1,
        currency: "INR",
        idempotencyKey: SAME.idem,
      }),
    )
    await dup((tx) =>
      tx.insert(s.bdQuotations).values({
        organisationId: orgA,
        quoteNumber: SAME.quote,
        companyId: ids.a.company,
        enquiryId: ids.a.enquiry,
        quoteDate: "2026-12-04",
        amountMinor: 1,
        subtotalMinor: 1,
        currency: "INR",
      }),
    )
  })

  it("each organisation sees only its own recruitment records, quotations, orders, invoices and payments", async () => {
    const tables = [
      ["leads", s.leads, "lead"],
      ["quotations", s.bdQuotations, "quote"],
      ["work orders", s.bdWorkOrders, "order"],
      ["invoices", s.bdInvoices, "invoice"],
      ["payments", s.bdPayments, "payment"],
      ["companies", s.bdCompanies, "company"],
    ] as const
    for (const [label, table, key] of tables) {
      for (const [u, o, mine, theirs] of [
        [ua, orgA, ids.a, ids.b],
        [ub, orgB, ids.b, ids.a],
      ] as const) {
        const rows = await withUserContext(u, o, (tx) => tx.select({ id: table.id, org: table.organisationId }).from(table))
        expect(
          rows.map((r) => r.id),
          `${label}: own row visible`,
        ).toContain(mine[key])
        expect(
          rows.map((r) => r.id),
          `${label}: other organisation's row hidden`,
        ).not.toContain(theirs[key])
        expect(
          rows.every((r) => r.org === o),
          `${label}: only own organisation`,
        ).toBe(true)
      }
    }
  })

  it("an organisation cannot update, delete or insert into the other organisation", async () => {
    const upd = await withUserContext(ua, orgA, (tx) =>
      tx.update(s.bdInvoices).set({ amountMinor: 1 }).where(eq(s.bdInvoices.id, ids.b.invoice)).returning({ id: s.bdInvoices.id }),
    )
    expect(upd).toEqual([])
    // Payments are append-only for the runtime role (DELETE is revoked), so a delete is either refused outright or matches nothing.
    const del = await withUserContext(ua, orgA, (tx) =>
      tx.delete(s.bdPayments).where(eq(s.bdPayments.id, ids.b.payment)).returning({ id: s.bdPayments.id }),
    ).catch(() => "denied" as const)
    expect(del === "denied" || del.length === 0).toBe(true)
    const [pay] = await owner`select id from bd_payments where id = ${ids.b.payment}`
    expect(pay).toBeTruthy()
    await expect(
      withUserContext(ua, orgA, (tx) => tx.insert(s.bdCompanies).values({ organisationId: orgB, name: "smuggled" })),
    ).rejects.toThrow()
    const [inv] = await owner`select amount_minor from bd_invoices where id = ${ids.b.invoice}`
    expect(Number(inv.amount_minor)).toBe(100000)
  })

  it("settings are per organisation: changing one organisation's settings does not change the other's", async () => {
    await withUserContext(ua, orgA, (tx) => setSetting("baseCurrency", "USD", ua, tx, orgA))
    await withUserContext(ub, orgB, (tx) => setSetting("baseCurrency", "EUR", ub, tx, orgB))
    expect((await withUserContext(ua, orgA, (tx) => getSettings(tx))).baseCurrency).toBe("USD")
    expect((await withUserContext(ub, orgB, (tx) => getSettings(tx))).baseCurrency).toBe("EUR")
    // The restricted role cannot even see the other organisation's rows, and cannot write them.
    const seen = await withUserContext(ua, orgA, (tx) => tx.select().from(s.settings).where(eq(s.settings.organisationId, orgB)))
    expect(seen).toEqual([])
    await expect(withUserContext(ua, orgA, (tx) => setSetting("baseCurrency", "GBP", ua, tx, orgB))).rejects.toThrow()
    expect((await withUserContext(ub, orgB, (tx) => getSettings(tx))).baseCurrency).toBe("EUR")
    const rows =
      await owner`select organisation_id, value from settings where key = 'baseCurrency' and organisation_id in (${orgA}, ${orgB})`
    expect(rows).toHaveLength(2)
  })

  it("reports are built from the active organisation only", async () => {
    for (const [u, o, mine, theirs] of [
      [ua, orgA, ids.a, ids.b],
      [ub, orgB, ids.b, ids.a],
    ] as const) {
      const leadIds = await withUserContext(u, o, async (tx) => {
        const settings = await getSettings(tx)
        const engine = await loadEngine(tx, { today: "2026-12-06", settings, dataMode: "live" })
        return engine.leadsOf({ type: "candidate" }).map((l) => l.id)
      })
      expect(leadIds).toContain(mine.lead)
      expect(leadIds).not.toContain(theirs.lead)
    }
  })

  it("audit logs are written inside, and only visible to, their own organisation (including paged views)", async () => {
    await audit({
      organisationId: orgA,
      userId: ua,
      userEmail: `${ua}@example.com`,
      action: "m28.probe",
      entity: "probe",
      entityId: `a-${run}`,
    })
    await audit({
      organisationId: orgB,
      userId: ub,
      userEmail: `${ub}@example.com`,
      action: "m28.probe",
      entity: "probe",
      entityId: `b-${run}`,
    })
    const seenByA = await withUserContext(ua, orgA, (tx) => tx.select().from(s.auditLogs).where(eq(s.auditLogs.action, "m28.probe")))
    expect(seenByA.map((r) => r.entityId)).toEqual([`a-${run}`])
    // A cursor taken from organisation A's data cannot be used to read organisation B's neighbours (or vice versa).
    const [aRow] = await owner`select id, created_at::text as ck from audit_logs where organisation_id = ${orgA} and action = 'm28.probe'`
    const { encodeDirCursor } = await import("@/lib/pagination")
    const cursor = encodeDirCursor("next", { k: aRow.ck, id: String(aRow.id) })
    const page = await loadAuditPageData(ub, cursor, orgB)
    expect(page.rows.every((r) => r.organisationId === orgB)).toBe(true)
    const pageA = await loadAuditPageData(ua, null, orgA)
    expect(pageA.rows.every((r) => r.organisationId === orgA)).toBe(true)
    const imports = await loadImportHistoryData(ub, null, orgB)
    expect(imports.rows.every((r) => r.b.organisationId === orgB)).toBe(true)
  })

  it("keyset pagination never leaks the other organisation: an invoice cursor from A applied in B returns only B's rows", async () => {
    const { keysetPredicate, queryDescending } = await import("@/lib/pagination")
    const rows = await withUserContext(ub, orgB, (tx) =>
      tx
        .select({ id: s.bdInvoices.id, org: s.bdInvoices.organisationId })
        .from(s.bdInvoices)
        .where(keysetPredicate(s.bdInvoices.invoiceDate, s.bdInvoices.id, { k: "2999-01-01", id: ids.a.invoice }, "next", true, "date"))
        .orderBy(queryDescending(true, "next") ? sql`${s.bdInvoices.invoiceDate} desc` : sql`${s.bdInvoices.invoiceDate} asc`),
    )
    expect(rows.every((r) => r.org === orgB)).toBe(true)
    expect(rows.map((r) => r.id)).not.toContain(ids.a.invoice)
  })
})
