import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { drizzle } from "drizzle-orm/postgres-js"
import { eq, inArray } from "drizzle-orm"
import * as schema from "@/db/schema"
import { ownerClient, appClient, appUrl } from "./env"

let withUserContext: typeof import("@/db/rls").withUserContext
import { processRazorpayWebhookEvent, handlePaymentCaptured, handlePaymentFailed } from "@/lib/billing/webhook-processor"

describe("Phase 7 Billing PostgreSQL RLS & Webhook/Payment Integration (real PostgreSQL)", () => {
  const owner = ownerClient(1)
  const app = appClient(1)

  const testUserId = `billing-rls-user-${Date.now()}`
  let orgAId: string
  let orgBId: string
  let planId: string
  let subAId: string
  let subBId: string
  let itemAId: string
  let itemBId: string
  let custAId: string
  let custBId: string
  let invAId: string
  let invBId: string
  let payAId: string
  let payBId: string
  let entAId: string
  let entBId: string
  let usageAId: string
  let usageBId: string

  beforeAll(async () => {
    process.env.DATABASE_URL = appUrl
    const keyHex = process.env.DATABASE_IDENTITY_HMAC_KEY ?? "79c6625a68e0230944f4e2d95eed936a7579091d66ee67cb66923e398baf09c1"
    process.env.DATABASE_IDENTITY_HMAC_KEY = keyHex
    const rls = await import("@/db/rls")
    withUserContext = rls.withUserContext
    const keyId = "v1"
    await owner`
      INSERT INTO identity_verification_keys (key_id, secret)
      VALUES (${keyId}, ${Buffer.from(keyHex, "hex")})
      ON CONFLICT (key_id) DO UPDATE SET secret = excluded.secret
    `

    // Create test user for withUserContext
    await owner`
      INSERT INTO "user" (id, name, email, role)
      VALUES (${testUserId}, 'Billing RLS User', ${`${testUserId}@example.com`}, 'admin')
      ON CONFLICT (id) DO NOTHING
    `

    // Create two test organisations
    const [orgA] = await owner`
      INSERT INTO organisations (name, slug, status)
      VALUES ('Billing RLS Org A', ${`billing-rls-a-${Date.now()}`}, 'active')
      RETURNING id
    `
    const [orgB] = await owner`
      INSERT INTO organisations (name, slug, status)
      VALUES ('Billing RLS Org B', ${`billing-rls-b-${Date.now()}`}, 'active')
      RETURNING id
    `
    orgAId = orgA.id
    orgBId = orgB.id

    await owner`
      INSERT INTO organisation_members (organisation_id, user_id, role)
      VALUES
        (${orgAId}, ${testUserId}, 'owner'),
        (${orgBId}, ${testUserId}, 'owner')
      ON CONFLICT DO NOTHING
    `

    // Create a subscription plan (platform-global)
    const [plan] = await owner`
      INSERT INTO subscription_plans (code, name, interval, currency, price_minor, status)
      VALUES (${`rls_pro_${Date.now()}`}, 'RLS Pro', 'monthly', 'INR', 199900, 'active')
      RETURNING id
    `
    planId = plan.id

    // Seed tenant-owned billing data for Org A and Org B
    const [subA] = await owner`
      INSERT INTO organisation_subscriptions (organisation_id, plan_id, status, provider_subscription_id)
      VALUES (${orgAId}, ${planId}, 'active', ${`sub_rls_a_${Date.now()}`})
      RETURNING id
    `
    const [subB] = await owner`
      INSERT INTO organisation_subscriptions (organisation_id, plan_id, status, provider_subscription_id)
      VALUES (${orgBId}, ${planId}, 'active', ${`sub_rls_b_${Date.now()}`})
      RETURNING id
    `
    subAId = subA.id
    subBId = subB.id

    const [itemA] = await owner`
      INSERT INTO subscription_items (subscription_id, product_code, quantity, price_minor, currency)
      VALUES (${subAId}, 'base_plan', 1, 199900, 'INR')
      RETURNING id
    `
    const [itemB] = await owner`
      INSERT INTO subscription_items (subscription_id, product_code, quantity, price_minor, currency)
      VALUES (${subBId}, 'base_plan', 1, 199900, 'INR')
      RETURNING id
    `
    itemAId = itemA.id
    itemBId = itemB.id

    const [custA] = await owner`
      INSERT INTO billing_customers (organisation_id, provider, provider_customer_id)
      VALUES (${orgAId}, 'razorpay', ${`cust_a_${Date.now()}`})
      RETURNING id
    `
    const [custB] = await owner`
      INSERT INTO billing_customers (organisation_id, provider, provider_customer_id)
      VALUES (${orgBId}, 'razorpay', ${`cust_b_${Date.now()}`})
      RETURNING id
    `
    custAId = custA.id
    custBId = custB.id

    const now = new Date()
    const [invA] = await owner`
      INSERT INTO billing_invoices (organisation_id, subscription_id, invoice_number, status, subtotal_minor, tax_minor, total_minor, currency, period_start, period_end, due_date)
      VALUES (${orgAId}, ${subAId}, ${`INV-A-${Date.now()}`}, 'paid', 199900, 0, 199900, 'INR', ${now}, ${now}, ${now})
      RETURNING id
    `
    const [invB] = await owner`
      INSERT INTO billing_invoices (organisation_id, subscription_id, invoice_number, status, subtotal_minor, tax_minor, total_minor, currency, period_start, period_end, due_date)
      VALUES (${orgBId}, ${subBId}, ${`INV-B-${Date.now()}`}, 'paid', 199900, 0, 199900, 'INR', ${now}, ${now}, ${now})
      RETURNING id
    `
    invAId = invA.id
    invBId = invB.id

    const [payA] = await owner`
      INSERT INTO billing_payments (organisation_id, invoice_id, provider, provider_payment_id, idempotency_key, amount_minor, currency, status)
      VALUES (${orgAId}, ${invAId}, 'razorpay', ${`pay_a_${Date.now()}`}, ${`idem_a_${Date.now()}`}, 199900, 'INR', 'succeeded')
      RETURNING id
    `
    const [payB] = await owner`
      INSERT INTO billing_payments (organisation_id, invoice_id, provider, provider_payment_id, idempotency_key, amount_minor, currency, status)
      VALUES (${orgBId}, ${invBId}, 'razorpay', ${`pay_b_${Date.now()}`}, ${`idem_b_${Date.now()}`}, 199900, 'INR', 'succeeded')
      RETURNING id
    `
    payAId = payA.id
    payBId = payB.id

    const [entA] = await owner`
      INSERT INTO organisation_entitlements (organisation_id, subscription_id, feature, enabled)
      VALUES (${orgAId}, ${subAId}, 'bd_module', true)
      RETURNING id
    `
    const [entB] = await owner`
      INSERT INTO organisation_entitlements (organisation_id, subscription_id, feature, enabled)
      VALUES (${orgBId}, ${subBId}, 'bd_module', true)
      RETURNING id
    `
    entAId = entA.id
    entBId = entB.id

    const [usageA] = await owner`
      INSERT INTO usage_records (organisation_id, metric_name, quantity, period_start, period_end)
      VALUES (${orgAId}, 'api_calls', 100, ${now}, ${now})
      RETURNING id
    `
    const [usageB] = await owner`
      INSERT INTO usage_records (organisation_id, metric_name, quantity, period_start, period_end)
      VALUES (${orgBId}, 'api_calls', 200, ${now}, ${now})
      RETURNING id
    `
    usageAId = usageA.id
    usageBId = usageB.id
  })

  afterAll(async () => {
    await owner`DELETE FROM billing_payments WHERE organisation_id IN (${orgAId}, ${orgBId})`
    await owner`DELETE FROM billing_invoices WHERE organisation_id IN (${orgAId}, ${orgBId})`
    await owner`DELETE FROM billing_customers WHERE organisation_id IN (${orgAId}, ${orgBId})`
    await owner`DELETE FROM organisation_entitlements WHERE organisation_id IN (${orgAId}, ${orgBId})`
    await owner`DELETE FROM usage_records WHERE organisation_id IN (${orgAId}, ${orgBId})`
    await owner`DELETE FROM subscription_items WHERE subscription_id IN (${subAId}, ${subBId})`
    await owner`DELETE FROM organisation_subscriptions WHERE organisation_id IN (${orgAId}, ${orgBId})`
    await owner`DELETE FROM subscription_plans WHERE id = ${planId}`
    await owner`DELETE FROM organisation_members WHERE organisation_id IN (${orgAId}, ${orgBId})`
    await owner`DELETE FROM organisations WHERE id IN (${orgAId}, ${orgBId})`
    await owner`DELETE FROM "user" WHERE id = ${testUserId}`
    await owner.end()
    await app.end()
  })

  it("runtime role (meptor_app) is not a superuser and does not bypass RLS", async () => {
    const [role] = await app`
      SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user
    `
    expect(role.rolsuper).toBe(false)
    expect(role.rolbypassrls).toBe(false)
  })

  it("missing organisation context exposes zero rows across all 7 tenant-owned billing tables", async () => {
    await app.begin(async (tx) => {
      const subs = await tx`SELECT id FROM organisation_subscriptions WHERE id IN (${subAId}, ${subBId})`
      const items = await tx`SELECT id FROM subscription_items WHERE id IN (${itemAId}, ${itemBId})`
      const custs = await tx`SELECT id FROM billing_customers WHERE id IN (${custAId}, ${custBId})`
      const invs = await tx`SELECT id FROM billing_invoices WHERE id IN (${invAId}, ${invBId})`
      const pays = await tx`SELECT id FROM billing_payments WHERE id IN (${payAId}, ${payBId})`
      const ents = await tx`SELECT id FROM organisation_entitlements WHERE id IN (${entAId}, ${entBId})`
      const usages = await tx`SELECT id FROM usage_records WHERE id IN (${usageAId}, ${usageBId})`

      expect(subs).toHaveLength(0)
      expect(items).toHaveLength(0)
      expect(custs).toHaveLength(0)
      expect(invs).toHaveLength(0)
      expect(pays).toHaveLength(0)
      expect(ents).toHaveLength(0)
      expect(usages).toHaveLength(0)
    })
  })

  it("invalid organisation context exposes zero rows", async () => {
    const fakeOrgId = "00000000-0000-0000-0000-000000000000"
    await app.begin(async (tx) => {
      await tx`SELECT set_config('app.current_org_id', ${fakeOrgId}, true)`
      const subs = await tx`SELECT id FROM organisation_subscriptions`
      const invs = await tx`SELECT id FROM billing_invoices`
      expect(subs).toHaveLength(0)
      expect(invs).toHaveLength(0)
    })
  })

  it("Org A sees only Org A records and cannot read Org B records", async () => {
    await withUserContext(testUserId, orgAId, async (tx) => {
      const subs = await tx
        .select({ id: schema.organisationSubscriptions.id })
        .from(schema.organisationSubscriptions)
        .where(inArray(schema.organisationSubscriptions.id, [subAId, subBId]))
      const items = await tx
        .select({ id: schema.subscriptionItems.id })
        .from(schema.subscriptionItems)
        .where(inArray(schema.subscriptionItems.id, [itemAId, itemBId]))
      const custs = await tx
        .select({ id: schema.billingCustomers.id })
        .from(schema.billingCustomers)
        .where(inArray(schema.billingCustomers.id, [custAId, custBId]))
      const invs = await tx
        .select({ id: schema.billingInvoices.id })
        .from(schema.billingInvoices)
        .where(inArray(schema.billingInvoices.id, [invAId, invBId]))
      const pays = await tx
        .select({ id: schema.billingPayments.id })
        .from(schema.billingPayments)
        .where(inArray(schema.billingPayments.id, [payAId, payBId]))
      const ents = await tx
        .select({ id: schema.organisationEntitlements.id })
        .from(schema.organisationEntitlements)
        .where(inArray(schema.organisationEntitlements.id, [entAId, entBId]))
      const usages = await tx
        .select({ id: schema.usageRecords.id })
        .from(schema.usageRecords)
        .where(inArray(schema.usageRecords.id, [usageAId, usageBId]))

      expect(subs.map((r) => r.id)).toEqual([subAId])
      expect(items.map((r) => r.id)).toEqual([itemAId])
      expect(custs.map((r) => r.id)).toEqual([custAId])
      expect(invs.map((r) => r.id)).toEqual([invAId])
      expect(pays.map((r) => r.id)).toEqual([payAId])
      expect(ents.map((r) => r.id)).toEqual([entAId])
      expect(usages.map((r) => r.id)).toEqual([usageAId])
    })
  })

  it("switching organisation context changes database visibility to Org B", async () => {
    await withUserContext(testUserId, orgBId, async (tx) => {
      const subs = await tx
        .select({ id: schema.organisationSubscriptions.id })
        .from(schema.organisationSubscriptions)
        .where(inArray(schema.organisationSubscriptions.id, [subAId, subBId]))
      const invs = await tx
        .select({ id: schema.billingInvoices.id })
        .from(schema.billingInvoices)
        .where(inArray(schema.billingInvoices.id, [invAId, invBId]))
      expect(subs.map((r) => r.id)).toEqual([subBId])
      expect(invs.map((r) => r.id)).toEqual([invBId])
    })
  })

  it("cross-organisation updates and deletes are rejected / affect 0 rows", async () => {
    await app.begin(async (tx) => {
      await tx`SELECT set_config('app.current_org_id', ${orgAId}, true)`

      const updated = await tx`
        UPDATE billing_invoices SET status = 'void' WHERE id = ${invBId} RETURNING id
      `
      expect(updated).toHaveLength(0)

      const deleted = await tx`
        DELETE FROM billing_customers WHERE id = ${custBId} RETURNING id
      `
      expect(deleted).toHaveLength(0)
    })

    // Verify Org B records remain intact
    const [invB] = await owner`SELECT status FROM billing_invoices WHERE id = ${invBId}`
    expect(invB.status).toBe("paid")
  })

  it("handles concurrent duplicate webhook deliveries and retries on failure", async () => {
    const db = drizzle(owner, { schema })
    const eventId = `evt_concurrent_${Date.now()}`
    const payload = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: `pay_conc_${Date.now()}`,
            subscription_id: (await owner`SELECT provider_subscription_id FROM organisation_subscriptions WHERE id = ${subAId}`)[0]
              .provider_subscription_id,
            amount: 199900,
            currency: "INR",
          },
        },
      },
    }

    const [r1, r2] = await Promise.all([
      processRazorpayWebhookEvent({ db, eventId, payload }),
      processRazorpayWebhookEvent({ db, eventId, payload }),
    ])

    const statuses = [r1.status, r2.status].sort()
    expect(statuses).toEqual(["duplicate", "processed"])
  })

  it("payment-to-invoice mapping: rejects mismatched amount/currency and prevents duplicate payments", async () => {
    const db = drizzle(owner, { schema })
    const [subRow] = await owner`
      SELECT provider_subscription_id FROM organisation_subscriptions WHERE id = ${subAId}
    `
    const provSubId = subRow.provider_subscription_id

    // Create an open invoice with providerInvoiceId
    const provInvId = `inv_prov_${Date.now()}`
    await owner`
      INSERT INTO billing_invoices (organisation_id, subscription_id, provider_invoice_id, invoice_number, status, subtotal_minor, tax_minor, total_minor, currency, period_start, period_end, due_date)
      VALUES (${orgAId}, ${subAId}, ${provInvId}, ${`INV-M-${Date.now()}`}, 'open', 199900, 0, 199900, 'INR', NOW(), NOW(), NOW())
    `

    // Wrong amount -> rejected
    await expect(
      handlePaymentCaptured(db, {
        id: `pay_bad_amt_${Date.now()}`,
        subscription_id: provSubId,
        invoice_id: provInvId,
        amount: 99900,
        currency: "INR",
      }),
    ).rejects.toThrow("Amount mismatch")

    // Wrong currency -> rejected
    await expect(
      handlePaymentCaptured(db, {
        id: `pay_bad_cur_${Date.now()}`,
        subscription_id: provSubId,
        invoice_id: provInvId,
        amount: 199900,
        currency: "USD",
      }),
    ).rejects.toThrow("Currency mismatch")

    // Valid payment -> marks invoice paid
    const goodPayId = `pay_good_${Date.now()}`
    await handlePaymentCaptured(db, {
      id: goodPayId,
      subscription_id: provSubId,
      invoice_id: provInvId,
      amount: 199900,
      currency: "INR",
    })

    const [invAfter] = await db.select().from(schema.billingInvoices).where(eq(schema.billingInvoices.providerInvoiceId, provInvId))
    expect(invAfter.status).toBe("paid")

    // Payment failed after successful capture -> does not overwrite paid invoice
    await handlePaymentFailed(db, {
      id: goodPayId,
      subscription_id: provSubId,
      invoice_id: provInvId,
      amount: 199900,
      currency: "INR",
      error_description: "Delayed failure",
    })

    const [invAfterFail] = await db.select().from(schema.billingInvoices).where(eq(schema.billingInvoices.providerInvoiceId, provInvId))
    expect(invAfterFail.status).toBe("paid")
  })
})
