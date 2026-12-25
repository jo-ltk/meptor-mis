/**
 * Plan payments end to end on in-memory PGlite: the real checkout service, the real webhook route with a real signature, the real licence.
 * Only Razorpay itself is faked. Keys are random per run; none is written here.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto"
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { NextRequest } from "next/server"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { rzp, secret } = vi.hoisted(() => {
  const random = () => globalThis.crypto.randomUUID().replaceAll("-", "")
  process.env.RAZORPAY_KEY_ID = `rzp_test_${random()}`
  process.env.RAZORPAY_KEY_SECRET = random()
  process.env.RAZORPAY_WEBHOOK_SECRET = random()
  return { rzp: { create: vi.fn(), fetchPayments: vi.fn() }, secret: process.env.RAZORPAY_WEBHOOK_SECRET }
})
vi.mock("server-only", () => ({}))
vi.mock("razorpay", () => ({
  default: class {
    orders = rzp
  },
}))

import { setDbForTests, type Db, type Transactions } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { POST } from "@/app/api/webhooks/razorpay/route"
import { planEndsSoon, PLANS } from "@/lib/billing/plan-catalogue"
import { readPlan, setPlanStopped, startPlanPayment } from "@/lib/billing/plan-payments"
import { renderPlanReceipt } from "@/lib/billing/plan-receipt"
import { razorpayKeys } from "@/lib/billing/razorpay-keys"
import { licenceAccessFor } from "@/lib/licence/enforcement"
import { can } from "@/lib/permissions"
import { grantDemoLicence, readLicence } from "@/lib/licence/service"

const ORG = "00000000-0000-4000-8000-0000000000c7"
const USER = "plan-owner"
const DAY = 86_400_000
const [starter, pro] = PLANS
let client: PGlite
let db: Db
const steps = { transaction: (fn: (tx: never) => Promise<unknown>) => fn(db as never) } as unknown as Transactions
const pay = (planCode = starter.code) => startPlanPayment(steps, { organisationId: ORG, userId: USER, planCode })
const licence = () => readLicence(db, ORG)
const plan = async (now?: Date) => readPlan(db, ORG, await licence(), now)
const rows = () => db.select().from(s.planPayments)

function send(event: string, payment: Record<string, unknown>, order?: Record<string, unknown>, opts: { id?: string; key?: string } = {}) {
  const body = JSON.stringify({ event, payload: { payment: { entity: payment }, ...(order && { order: { entity: order } }) } })
  return POST(
    new NextRequest("https://example.test/api/webhooks/razorpay", {
      method: "POST",
      body,
      headers: {
        "x-razorpay-signature": createHmac("sha256", opts.key ?? secret!).update(body).digest("hex"),
        "x-razorpay-event-id": opts.id ?? randomUUID(),
      },
    }),
  )
}
const payment = (o: { orderId: string; amountMinor: number }, over: Record<string, unknown> = {}) => ({
  id: `pay_${o.orderId}`,
  order_id: o.orderId,
  amount: o.amountMinor,
  currency: "INR",
  method: "upi",
  vpa: "someone@bank",
  email: "someone@example.com",
  ...over,
})
const paid = (o: { orderId: string; amountMinor: number; attemptId: string }, over = {}, opts = {}) =>
  send("order.paid", payment(o, over), { id: o.orderId, receipt: o.attemptId }, opts)
const near = (d: Date | null | undefined, ms: number, slackDays = 0.01) => expect(Math.abs(d!.getTime() - ms)).toBeLessThan(slackDays * DAY)

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await db.insert(s.organisations).values({ id: ORG, name: "Plan Co", slug: "plan-co", status: "active" })
  await db.insert(s.user).values({ id: USER, name: "Owner", email: "owner@example.com", emailVerified: true, role: "admin" })
  await db.insert(s.organisationMembers).values({ organisationId: ORG, userId: USER, role: "owner", isDefault: true })
}, 120_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  await db.delete(s.planPayments)
  await db.delete(s.licenceEvents)
  await db.delete(s.organisationLicences)
  let n = 0
  const run = randomBytes(4).toString("hex")
  rzp.create.mockReset().mockImplementation(async () => ({ id: `order_${run}_${++n}` }))
  rzp.fetchPayments.mockReset().mockResolvedValue({ items: [] })
  await grantDemoLicence(db, { organisationId: ORG, userId: USER, customerName: "Plan Co", now: new Date(Date.now() - 20 * DAY) }) // ended 6 days ago
})

describe("keys", () => {
  it("needs all three keys and refuses a live key", () => {
    const env = { RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET: "x", RAZORPAY_WEBHOOK_SECRET: "y" }
    expect(razorpayKeys(env)).not.toBeNull()
    expect(razorpayKeys({ ...env, RAZORPAY_WEBHOOK_SECRET: "" })).toBeNull()
    expect(razorpayKeys({ ...env, RAZORPAY_KEY_ID: env.RAZORPAY_KEY_ID!.replace("test", "live") })).toBeNull()
    expect(razorpayKeys({})).toBeNull()
  })
  it("only an administrator has the permission every payment action asks for", () => {
    expect((["admin", "manager", "employee", "recruiter", "viewer"] as const).filter((r) => can(r, "settings:manage"))).toEqual(["admin"])
  })
})

describe("paying", () => {
  it("charges the server's price, and only the signed webhook opens the workspace", async () => {
    const o = await pay()
    expect(rzp.create.mock.calls[0]![0]).toMatchObject({ amount: starter.priceInr * 100, currency: "INR", receipt: o.attemptId })
    expect(JSON.stringify(o)).not.toContain(process.env.RAZORPAY_KEY_SECRET)
    expect((await licence())!.status).toBe("expired")

    expect((await paid(o, {}, { key: "wrong" })).status).toBe(401)
    expect((await licence())!.status).toBe("expired")

    expect((await paid(o)).status).toBe(200)
    expect(await licence()).toMatchObject({ status: "active", edition: starter.edition, maxUsers: starter.maxUsers })
    const view = await plan()
    expect(view.state).toBe("active")
    near(view.current!.periodEnd, Date.now() + 30 * DAY, 2)
    near((await licence())!.expiresAt, view.current!.periodEnd!.getTime() + 3 * DAY)
    expect((await renderPlanReceipt(view.current!, "Plan Co")).subarray(0, 4).toString()).toBe("%PDF")
  })

  it("the same webhook twice, or a second event for the same order, adds nothing", async () => {
    const o = await pay()
    await paid(o, {}, { id: "evt_1" })
    const end = (await licence())!.expiresAt
    expect(await (await paid(o, {}, { id: "evt_1" })).json()).toEqual({ status: "duplicate" })
    expect((await paid(o, {}, { id: "evt_2" })).status).toBe(200)
    expect((await licence())!.expiresAt).toEqual(end)
  })

  it("does not store who paid", async () => {
    await paid(await pay(), {}, { id: "evt_private" })
    const [event] = await db.select().from(s.billingWebhookEvents).where(eq(s.billingWebhookEvents.providerEventId, "evt_private"))
    expect(event!.payloadJson).toContain("order_id")
    expect(event!.payloadJson).not.toMatch(/someone/)
  })

  it("a webhook that died half way is taken over by a later retry", async () => {
    const o = await pay()
    await db.insert(s.billingWebhookEvents).values({
      provider: "razorpay",
      providerEventId: "evt_stuck",
      eventType: "order.paid",
      payloadJson: "{}",
      status: "processing",
      receivedAt: new Date(Date.now() - 5 * 60_000),
    })
    expect(await (await paid(o, {}, { id: "evt_stuck" })).json()).toEqual({ status: "processed" })
    expect((await licence())!.status).toBe("active")
  })

  it("refuses a wrong amount", async () => {
    const o = await pay()
    expect((await paid(o, { amount: 100 })).status).toBe(500)
    expect((await licence())!.status).toBe("expired")
  })

  it("closing the window, or two clicks, reuses one order", async () => {
    const [a, b] = [await pay(), await pay()]
    expect(b.orderId).toBe(a.orderId)
    expect(rzp.create).toHaveBeenCalledTimes(1)
    expect(await rows()).toHaveLength(1)
  })

  it("asks for no second payment while the first waits for its webhook", async () => {
    await pay()
    rzp.fetchPayments.mockResolvedValue({ items: [{ status: "captured" }] })
    await expect(pay(pro.code)).rejects.toThrow(/Do not pay again/)
  })

  it("a failed payment changes nothing, and the same order can still be paid", async () => {
    const o = await pay()
    await send("payment.failed", payment(o, { error_description: "Bank said no" }))
    expect((await licence())!.status).toBe("expired")
    expect((await plan()).payments[0]).toMatchObject({ status: "created", failureReason: "Bank said no" })
    await paid(await pay())
    expect((await plan()).payments[0]).toMatchObject({ status: "paid", failureReason: null })
  })

  it("keeps the trial days that are left", async () => {
    await db.delete(s.organisationLicences)
    await grantDemoLicence(db, { organisationId: ORG, userId: USER, customerName: "Plan Co" })
    await paid(await pay())
    near((await plan()).current!.periodEnd, Date.now() + 44 * DAY, 3)
  })
})

describe("after paying", () => {
  it("renewing early adds one period to the end", async () => {
    await paid(await pay())
    const first = (await plan()).current!.periodEnd!
    await paid(await pay())
    const { current } = await plan()
    expect(current!.periodStart).toEqual(first)
    near(current!.periodEnd, first.getTime() + 30 * DAY, 2)
  })

  it("upgrading starts now and turns unused time into time at the new price", async () => {
    await paid(await pay())
    await paid(await pay(pro.code))
    expect(await licence()).toMatchObject({ edition: pro.edition, maxUsers: pro.maxUsers })
    near((await plan()).current!.periodEnd, Date.now() + (30 + 30 * (starter.priceInr / pro.priceInr)) * DAY, 2)
  })

  it("asks for payment during the grace days, then goes read-only even where licences are not enforced", async () => {
    await paid(await pay())
    const { periodEnd } = (await plan()).current!
    const ends = (await licence())!.expiresAt!
    expect(planEndsSoon(ends)).toBeNull()
    expect(planEndsSoon(ends, new Date(periodEnd!.getTime() - 6 * DAY))).toEqual(periodEnd)
    expect((await plan(new Date(periodEnd!.getTime() + DAY))).state).toBe("due")
    await db.update(s.organisationLicences).set({ expiresAt: new Date(Date.now() - 1000) })
    expect((await plan()).state).toBe("expired")
    vi.stubEnv("LICENCE_ENFORCEMENT", "")
    expect(await licenceAccessFor({ id: USER, activeOrganisationId: ORG })).toMatchObject({ enforced: true, writable: false })
    vi.unstubAllEnvs()
  })

  it("stopping keeps the paid time and can be undone", async () => {
    await paid(await pay())
    await setPlanStopped(db, ORG, true)
    expect(await licence()).toMatchObject({ status: "active" })
    expect((await plan()).state).toBe("stopped")
    await setPlanStopped(db, ORG, false)
    expect((await plan()).state).toBe("active")
  })

  it("a full refund ends the plan, a part refund does not", async () => {
    const o = await pay()
    await paid(o)
    await send("refund.processed", payment(o, { amount_refunded: 100 }))
    expect((await licence())!.status).toBe("active")
    await send("refund.processed", payment(o, { amount_refunded: o.amountMinor }))
    expect((await licence())!.status).toBe("expired")
    expect((await plan()).payments[0]).toMatchObject({ status: "refunded" })
  })

  it("refunding an upgrade gives the earlier plan back", async () => {
    await paid(await pay())
    const before = (await licence())!
    const up = await pay(pro.code)
    await paid(up)
    await send("refund.processed", payment(up, { amount_refunded: up.amountMinor }))
    expect(await licence()).toMatchObject({ edition: starter.edition, maxUsers: starter.maxUsers, expiresAt: before.expiresAt })
  })

  it("a refund that arrives before its payment blocks it", async () => {
    const o = await pay()
    await send("refund.processed", payment(o, { amount_refunded: o.amountMinor }))
    await paid(o)
    expect((await licence())!.status).toBe("expired")
  })

  it("paying never lifts a suspension", async () => {
    const o = await pay()
    await db.update(s.organisationLicences).set({ status: "suspended" })
    await paid(o)
    expect((await licence())!.status).toBe("suspended")
    await expect(pay()).rejects.toThrow(/does not need a plan/)
  })
})
