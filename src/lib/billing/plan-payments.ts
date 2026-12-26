/**
 * Paying for a plan with Razorpay (docs/PAYMENTS.md). Server only.
 * One payment buys one period. This file only opens a payment and reads the result: a workspace becomes active in
 * app_webhook_plan_payment() (migration 0067), after Razorpay's signed webhook. What the browser says about a payment is never used.
 */
import "server-only"
import { and, desc, eq, isNull } from "drizzle-orm"
import Razorpay from "razorpay"
import type { DbOrTx, Transactions } from "@/db"
import { planPayments } from "@/db/schema"
import { isDemoLicence } from "@/lib/demo/model"
import { LicenceError } from "@/lib/errors"
import { countSeats, licenceEnforced } from "@/lib/licence/enforcement"
import { isPlanLicence } from "@/lib/licence/model"
import { readLicence, type LicenceRecord } from "@/lib/licence/service"
import { planByCode, type Plan } from "./plan-catalogue"
import { razorpayKeys } from "./razorpay-keys"

/** A workspace with full access has nothing to buy, and paying cannot undo a suspension made by Meptor. */
export function canBuyPlan(licence: LicenceRecord | null, enforced = licenceEnforced()): boolean {
  if (!licence) return enforced
  if (licence.status === "suspended" || licence.status === "revoked") return false
  return isDemoLicence(licence) || isPlanLicence(licence) || (enforced && licence.status !== "active")
}

export type PlanState = "trial" | "active" | "due" | "stopped" | "expired" | "blocked" | "included"
type Row = typeof planPayments.$inferSelect

export async function readPlan(db: DbOrTx, organisationId: string, licence: LicenceRecord | null, now = new Date()) {
  const mine = eq(planPayments.organisationId, organisationId)
  const payments = await db.select().from(planPayments).where(mine).orderBy(desc(planPayments.createdAt)).limit(50)
  const [current] = await db
    .select()
    .from(planPayments)
    .where(and(mine, eq(planPayments.status, "paid")))
    .orderBy(desc(planPayments.periodEnd))
    .limit(1)
  return { current: licence && isPlanLicence(licence) ? (current ?? null) : null, payments, state: planState(licence, current, now) }
}

function planState(licence: LicenceRecord | null, current: Row | undefined, now: Date): PlanState {
  if (licence?.status === "suspended" || licence?.status === "revoked") return "blocked"
  if (!canBuyPlan(licence)) return "included"
  if (licence?.status !== "active") return "expired"
  if (isDemoLicence(licence)) return "trial"
  if (current?.cancelledAt) return "stopped"
  return current?.periodEnd && current.periodEnd <= now ? "due" : "active"
}

const razorpay = () => {
  const keys = razorpayKeys()
  if (!keys) throw new LicenceError("Payments are not set up yet.")
  return new Razorpay({ key_id: keys.keyId, key_secret: keys.keySecret })
}

const RAZORPAY_LIMIT_MS = 8_000

/** The Razorpay SDK waits without a limit, so the limit is here. Razorpay's error may carry the request; only its status code is logged. */
async function ask<T>(call: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), RAZORPAY_LIMIT_MS)
  })
  try {
    return await Promise.race([call, limit])
  } catch (e) {
    console.error("[plan-payments] Razorpay refused a request", (e as { statusCode?: unknown } | null)?.statusCode ?? "no answer")
    throw new LicenceError("Razorpay did not answer. No money was taken. Try again in a minute.")
  } finally {
    clearTimeout(timer)
  }
}

const sameOffer = (row: Row, plan: Plan) =>
  row.planCode === plan.code &&
  row.amountMinor === plan.priceInr * 100 &&
  row.months === plan.months &&
  row.maxUsers === plan.maxUsers &&
  row.edition === plan.edition

/**
 * Opens (or reopens) the workspace's one payment attempt. The attempt's row id is the key against paying twice: a second click, tab or retry
 * gets the same Razorpay order, and Razorpay lets an order be paid once.
 */
export async function startPlanPayment(steps: Transactions, p: { organisationId: string; userId: string; planCode: string }) {
  const plan = planByCode(p.planCode)
  if (!plan) throw new LicenceError("This plan is no longer available. Reload the page.")
  const client = razorpay()
  const isOpen = and(eq(planPayments.organisationId, p.organisationId), eq(planPayments.status, "created"))

  const open = await steps.transaction(async (tx) => {
    if (!canBuyPlan(await readLicence(tx, p.organisationId))) throw new LicenceError("This workspace does not need a plan.")
    const seats = await countSeats(tx, p.organisationId)
    if (plan.maxUsers !== null && seats.used > plan.maxUsers)
      throw new LicenceError(`You have ${seats.used} staff and this plan allows ${plan.maxUsers}. Choose a bigger plan.`)
    return (await tx.select().from(planPayments).where(isOpen))[0]
  })

  // Paid, but the webhook is not here yet: opening another order now could charge twice.
  if (open?.providerOrderId) {
    const { items } = await ask(client.orders.fetchPayments(open.providerOrderId))
    if (items.some((i) => i.status === "captured" || i.status === "authorized"))
      throw new LicenceError("Your last payment is still being checked. Wait a minute, then reload the page. Do not pay again.")
  }

  const attempt = await steps.transaction(async (tx) => {
    if (open && !sameOffer(open, plan)) await tx.update(planPayments).set({ status: "replaced" }).where(and(isOpen, eq(planPayments.id, open.id)))
    await tx
      .insert(planPayments)
      .values({
        organisationId: p.organisationId,
        planCode: plan.code,
        planName: plan.name,
        edition: plan.edition,
        maxUsers: plan.maxUsers,
        months: plan.months,
        amountMinor: plan.priceInr * 100,
        createdBy: p.userId,
      })
      .onConflictDoNothing()
    return (await tx.select().from(planPayments).where(isOpen))[0]
  })
  if (!attempt || !sameOffer(attempt, plan)) throw new LicenceError("Another payment was just started. Reload the page and try again.")

  let orderId = attempt.providerOrderId
  if (!orderId) {
    const order = await ask(
      client.orders.create({
        amount: attempt.amountMinor,
        currency: attempt.currency,
        receipt: attempt.id,
        payment: {
          capture: "automatic",
          capture_options: { automatic_expiry_period: 12, manual_expiry_period: 7200, refund_speed: "normal" },
        },
      }),
    )
    // Two clicks at the same moment: the first order saved is the one both use.
    orderId = await steps.transaction(async (tx) => {
      const byId = eq(planPayments.id, attempt.id)
      await tx.update(planPayments).set({ providerOrderId: order.id }).where(and(byId, isNull(planPayments.providerOrderId)))
      return (await tx.select({ id: planPayments.providerOrderId }).from(planPayments).where(byId))[0]?.id ?? null
    })
  }
  if (!orderId) throw new LicenceError("The payment could not be opened. Try again.")
  // The key id is the public half; Razorpay's checkout needs it in the browser. The secret never leaves this file.
  return { attemptId: attempt.id, orderId, keyId: razorpayKeys()!.keyId, amountMinor: attempt.amountMinor, currency: attempt.currency, planName: plan.name }
}

/** Nothing is ever charged by itself, so stopping a plan only stops the reminders. It works until the date it was paid for. */
export async function setPlanStopped(db: DbOrTx, organisationId: string, stopped: boolean) {
  const { current } = await readPlan(db, organisationId, await readLicence(db, organisationId))
  if (!current) throw new LicenceError("There is no plan to change.")
  await db
    .update(planPayments)
    .set({ cancelledAt: stopped ? new Date() : null })
    .where(eq(planPayments.id, current.id))
  return current
}

export async function readPlanPayment(db: DbOrTx, organisationId: string, id: string): Promise<Row | null> {
  const [row] = await db
    .select()
    .from(planPayments)
    .where(and(eq(planPayments.organisationId, organisationId), eq(planPayments.id, id)))
  return row ?? null
}
