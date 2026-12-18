import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { drizzle } from "drizzle-orm/postgres-js"
import * as schema from "@/db/schema"
import { ownerClient, appClient, webhookClient, ensureWebhookVerified, checkWebhookTarget, webhookUrl, ownerUrl } from "./env"
import { processRazorpayWebhookEvent, handlePaymentCaptured } from "@/lib/billing/webhook-processor"
import type { Db } from "@/db"

const webhookProblems = checkWebhookTarget(webhookUrl, ownerUrl)

describe("A-04 Razorpay webhook DB security (real PostgreSQL, meptor_webhook role)", () => {
  if (webhookProblems.length) {
    it(`BLOCKED - ${webhookProblems.join(" ")}`, () => {
      throw new Error(`BLOCKED (not run): ${webhookProblems.join(" ")}`)
    })
    return
  }

  const owner = ownerClient(1)
  const app = appClient(1)
  const webhook = webhookClient(1)
  const dbWebhook = drizzle(webhook, { schema })

  let orgAId = ""
  let orgBId = ""
  let planId = ""
  let subAId = ""
  let subBId = ""
  let provSubA = ""
  let provSubB = ""

  beforeAll(async () => {
    await ensureWebhookVerified()
    provSubA = `sub_a04_a_${Date.now()}`
    provSubB = `sub_a04_b_${Date.now()}`
    const [plan] =
      await owner`INSERT INTO subscription_plans (code, name, interval, currency, price_minor, status) VALUES (${`a04_${Date.now()}`}, 'A04', 'monthly', 'INR', 10000, 'active') RETURNING id`
    planId = plan.id
    const [orgA] =
      await owner`INSERT INTO organisations (name, slug, status) VALUES ('A04 A', ${`a04-a-${Date.now()}`}, 'active') RETURNING id`
    const [orgB] =
      await owner`INSERT INTO organisations (name, slug, status) VALUES ('A04 B', ${`a04-b-${Date.now()}`}, 'active') RETURNING id`
    orgAId = orgA.id
    orgBId = orgB.id
    const [sA] =
      await owner`INSERT INTO organisation_subscriptions (organisation_id, plan_id, status, provider_subscription_id) VALUES (${orgAId}, ${planId}, 'active', ${provSubA}) RETURNING id`
    const [sB] =
      await owner`INSERT INTO organisation_subscriptions (organisation_id, plan_id, status, provider_subscription_id) VALUES (${orgBId}, ${planId}, 'active', ${provSubB}) RETURNING id`
    subAId = sA.id
    subBId = sB.id
  })

  afterAll(async () => {
    await owner`DELETE FROM billing_payments WHERE organisation_id IN (${orgAId}, ${orgBId})`
    await owner`DELETE FROM billing_invoices WHERE organisation_id IN (${orgAId}, ${orgBId})`
    await owner`DELETE FROM billing_events WHERE organisation_id IN (${orgAId}, ${orgBId})`
    await owner`DELETE FROM billing_webhook_events WHERE provider = 'razorpay' AND provider_event_id LIKE 'evt_a04_%'`
    await owner`DELETE FROM organisation_subscriptions WHERE id IN (${subAId}, ${subBId})`
    await owner`DELETE FROM subscription_plans WHERE id = ${planId}`
    await owner`DELETE FROM organisations WHERE id IN (${orgAId}, ${orgBId})`
    await owner.end()
    await app.end()
    await webhook.end()
  })

  it("webhook role is not superuser and does not bypass RLS", async () => {
    const [r] = await webhook`SELECT rolsuper, rolbypassrls, current_user as role FROM pg_roles WHERE rolname = current_user`
    expect(r.rolsuper).toBe(false)
    expect(r.rolbypassrls).toBe(false)
    expect(r.role).toBe("meptor_webhook")
  })

  it("valid signed webhook processing (via webhook role) updates only the resolved organisation", async () => {
    const eventId = `evt_a04_valid_${Date.now()}`
    const payload = { event: "subscription.halted", payload: { subscription: { entity: { id: provSubA } } } }
    const res = await processRazorpayWebhookEvent({ db: dbWebhook, eventId, payload })
    expect(res.status).toBe("processed")
    const [a] = await owner`SELECT status FROM organisation_subscriptions WHERE id = ${subAId}`
    const [b] = await owner`SELECT status FROM organisation_subscriptions WHERE id = ${subBId}`
    expect(a.status).toBe("suspended")
    expect(b.status).toBe("active") // Org B untouched
  })

  it("duplicate event is idempotent", async () => {
    const eventId = `evt_a04_dup_${Date.now()}`
    const payload = { event: "subscription.activated", payload: { subscription: { entity: { id: provSubA } } } }
    const r1 = await processRazorpayWebhookEvent({ db: dbWebhook, eventId, payload })
    const r2 = await processRazorpayWebhookEvent({ db: dbWebhook, eventId, payload })
    expect(r1.status).toBe("processed")
    expect(r2.status).toBe("duplicate")
  })

  it("concurrent duplicate event processing is safe", async () => {
    const eventId = `evt_a04_conc_${Date.now()}`
    const payload = { event: "subscription.activated", payload: { subscription: { entity: { id: provSubA } } } }
    const [r1, r2] = await Promise.all([
      processRazorpayWebhookEvent({ db: dbWebhook, eventId, payload }),
      processRazorpayWebhookEvent({ db: dbWebhook, eventId, payload }),
    ])
    expect([r1.status, r2.status].sort()).toEqual(["duplicate", "processed"])
  })

  it("unknown provider reference does not modify tenant data", async () => {
    const eventId = `evt_a04_unknown_${Date.now()}`
    const payload = { event: "subscription.activated", payload: { subscription: { entity: { id: "sub_does_not_exist" } } } }
    const res = await processRazorpayWebhookEvent({ db: dbWebhook, eventId, payload })
    expect(res.status).toBe("processed") // acknowledged safely
    const [b] = await owner`SELECT status FROM organisation_subscriptions WHERE id = ${subBId}`
    expect(b.status).toBe("active")
  })

  it("payment captured maps to correct org and is atomic/idempotent; mismatch rejected", async () => {
    const providerInvoiceId = `inv_a04_${Date.now()}`
    await owner`INSERT INTO billing_invoices (organisation_id, subscription_id, provider_invoice_id, invoice_number, status, subtotal_minor, tax_minor, total_minor, currency, period_start, period_end, due_date)
      VALUES (${orgAId}, ${subAId}, ${providerInvoiceId}, ${`INV-A04-${Date.now()}`}, 'open', 10000, 0, 10000, 'INR', now(), now(), now())`
    await expect(
      handlePaymentCaptured(dbWebhook as unknown as Db, {
        id: `pay_a04_bad_${Date.now()}`,
        subscription_id: provSubA,
        invoice_id: providerInvoiceId,
        amount: 999,
        currency: "INR",
      }),
    ).rejects.toThrow(/Amount mismatch/)
    const payId = `pay_a04_ok_${Date.now()}`
    await handlePaymentCaptured(dbWebhook as unknown as Db, {
      id: payId,
      subscription_id: provSubA,
      invoice_id: providerInvoiceId,
      amount: 10000,
      currency: "INR",
    })
    await handlePaymentCaptured(dbWebhook as unknown as Db, {
      id: payId,
      subscription_id: provSubA,
      invoice_id: providerInvoiceId,
      amount: 10000,
      currency: "INR",
    }) // idempotent
    const pays = await owner`SELECT id FROM billing_payments WHERE provider='razorpay' AND provider_payment_id=${payId}`
    expect(pays).toHaveLength(1)
    const [inv] = await owner`SELECT status, organisation_id FROM billing_invoices WHERE provider_invoice_id=${providerInvoiceId}`
    expect(inv.status).toBe("paid")
    expect(inv.organisation_id).toBe(orgAId)
  })

  it("failed event can be retried after processing failure (claim retry path)", async () => {
    const eventId = `evt_a04_retry_${Date.now()}`
    // seed a failed event record
    await owner`INSERT INTO billing_webhook_events (provider, provider_event_id, event_type, payload_json, status, error_message) VALUES ('razorpay', ${eventId}, 'subscription.activated', '{}', 'failed', 'boom')`
    const payload = { event: "subscription.activated", payload: { subscription: { entity: { id: provSubA } } } }
    const res = await processRazorpayWebhookEvent({ db: dbWebhook, eventId, payload })
    expect(res.status).toBe("processed")
    const [row] =
      await owner`SELECT status, error_message FROM billing_webhook_events WHERE provider='razorpay' AND provider_event_id=${eventId}`
    expect(row.status).toBe("processed")
    expect(row.error_message).toBeNull()
  })

  it("out-of-order/stale event does not overwrite newer state (terminal protection)", async () => {
    // cancel B then try to activate with stale period
    await owner`UPDATE organisation_subscriptions SET status='cancelled', current_period_end=now() + interval '10 days', updated_at=now() WHERE id=${subBId}`
    const eventId = `evt_a04_stale_${Date.now()}`
    const staleStart = Math.floor(Date.now() / 1000) - 86400 * 30
    const staleEnd = Math.floor(Date.now() / 1000) - 86400 * 20
    const payload = {
      event: "subscription.activated",
      payload: { subscription: { entity: { id: provSubB, current_start: staleStart, current_end: staleEnd } } },
    }
    const res = await processRazorpayWebhookEvent({ db: dbWebhook, eventId, payload })
    expect(res.status).toBe("processed")
    const [b] = await owner`SELECT status FROM organisation_subscriptions WHERE id=${subBId}`
    expect(b.status).toBe("cancelled")
  })

  it("webhook role cannot read or modify arbitrary tenant tables directly", async () => {
    await expect(webhook`SELECT * FROM organisation_subscriptions`).rejects.toThrow()
    await expect(webhook`SELECT * FROM billing_invoices`).rejects.toThrow()
    await expect(webhook`SELECT * FROM billing_payments`).rejects.toThrow()
    await expect(webhook`INSERT INTO billing_events (event_type, entity_type, entity_id) VALUES ('x','x','x')`).rejects.toThrow()
  })

  it("ordinary meptor_app cannot execute webhook privileged functions", async () => {
    await expect(app`SELECT public.app_webhook_resolve_subscription('x')`).rejects.toThrow()
    await expect(app`SELECT public.app_webhook_mark_event(gen_random_uuid(), 'processed', null)`).rejects.toThrow()
    await expect(app`SELECT public.app_webhook_claim_event('razorpay','evt_nope','x','{}'::jsonb)`).rejects.toThrow()
  })
})
