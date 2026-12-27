"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { serverEnv } from "@/config/server"
import { runAction, runLongAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { readPlanPayment, setPlanStopped, startPlanPayment } from "@/lib/billing/plan-payments"
import { LicenceError } from "@/lib/errors"
import { activateLicenceToken, changeLicenceStatus } from "@/lib/licence/service"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { RateLimitedError, enforceRateLimit } from "@/lib/rate-limit"
import { requirePermission } from "@/lib/session"

const tokenSchema = z.object({ token: z.string().trim().min(20, "Paste the full licence key.").max(4000, "That is not a licence key.") })

/**
 * Activates a licence key for the signed-in user's ORGANISATION. The organisation is the verified membership, never an input; the key's
 * own organisation claim must match it. Attempts are rate limited per person and per organisation. The key is never logged or audited.
 */
export async function activateLicenceAction(input: { token: string }) {
  return runAction(async (tx) => {
    const me = await requirePermission("settings:manage")
    const { membership } = await requireOrganisationPermission("org:settings:manage")
    const { token } = tokenSchema.parse(input)
    try {
      await enforceRateLimit(`licence:activate:user:${me.id}`, 5, 600)
      await enforceRateLimit(`licence:activate:org:${membership.organisationId}`, 20, 3600)
    } catch (e) {
      if (e instanceof RateLimitedError) throw new LicenceError("Too many attempts. Wait a few minutes and try again.")
      throw e
    }
    const result = await activateLicenceToken(tx, {
      organisationId: membership.organisationId,
      userId: me.id,
      token,
      publicKey: serverEnv.LICENCE_PUBLIC_KEY,
    })
    if (!result.ok) throw new LicenceError(result.message)
    await audit(
      {
        userId: me.id,
        userEmail: me.email,
        organisationId: membership.organisationId,
        action: "licence.activated",
        entity: "licence",
        entityId: result.licence.id,
        details: { ref: result.licence.ref, edition: result.licence.edition },
      },
      tx,
    )
    revalidatePath("/dashboard", "layout")
    return { status: result.licence.status }
  })
}

/** Deactivates the organisation's own active licence (data is untouched; the organisation becomes read-only until it is activated again). */
export async function deactivateLicenceAction() {
  return runAction(async (tx) => {
    const me = await requirePermission("settings:manage")
    const { membership } = await requireOrganisationPermission("org:settings:manage")
    const result = await changeLicenceStatus(tx, {
      actor: { kind: "organisation", userId: me.id },
      organisationId: membership.organisationId,
      to: "deactivated",
    })
    if (!result.ok) throw new LicenceError(result.message)
    await audit(
      {
        userId: me.id,
        userEmail: me.email,
        organisationId: membership.organisationId,
        action: "licence.deactivated",
        entity: "licence",
        entityId: result.licence.id,
        details: { ref: result.licence.ref },
      },
      tx,
    )
    revalidatePath("/dashboard", "layout")
    return true
  })
}

/** Plan payments: administrators of the organisation only, like every other licence change. */
async function requirePayer() {
  const me = await requirePermission("settings:manage")
  const { membership } = await requireOrganisationPermission("org:settings:manage")
  return { me, organisationId: membership.organisationId }
}

export async function startPlanPaymentAction(input: { planCode: string }) {
  return runLongAction(async (steps) => {
    const { me, organisationId } = await requirePayer()
    const { planCode } = z.object({ planCode: z.string().max(64) }).parse(input)
    await enforceRateLimit(`plan:pay:${organisationId}`, 15, 600)
    const opened = await startPlanPayment(steps, { organisationId, userId: me.id, planCode })
    await steps.transaction((tx) =>
      audit(
        {
          userId: me.id,
          userEmail: me.email,
          organisationId,
          action: "plan.payment_started",
          entity: "licence",
          entityId: opened.attemptId,
          details: { planCode, amountMinor: opened.amountMinor },
        },
        tx,
      ),
    )
    return opened
  })
}

/** Asked every few seconds after the payment window closes; answers from what the signed webhook wrote. */
export async function planPaymentStatusAction(input: { id: string }) {
  return runAction(async (tx) => {
    const { organisationId } = await requirePayer()
    const { id } = z.object({ id: z.uuid() }).parse(input)
    return { paid: (await readPlanPayment(tx, organisationId, id))?.status === "paid" }
  })
}

export async function setPlanStoppedAction(input: { stopped: boolean }) {
  return runAction(async (tx) => {
    const { me, organisationId } = await requirePayer()
    const { stopped } = z.object({ stopped: z.boolean() }).parse(input)
    const plan = await setPlanStopped(tx, organisationId, stopped)
    await audit(
      {
        userId: me.id,
        userEmail: me.email,
        organisationId,
        action: stopped ? "plan.stopped" : "plan.kept",
        entity: "licence",
        entityId: plan.id,
        details: { planCode: plan.planCode },
      },
      tx,
    )
    revalidatePath("/dashboard", "layout")
    return true
  })
}
