"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import type { Tx } from "@/db"
import { withUserContext } from "@/db/rls"
import { audit } from "@/lib/audit"
import { friendlyError, type ActionResult } from "@/lib/api"
import { LicenceError } from "@/lib/errors"
import { EDITIONS, FEATURES, LICENCE_STATUSES, type Feature } from "@/lib/licence/model"
import { changeLicenceStatus, platformCreateLicence, platformUpdateTerms } from "@/lib/licence/service"
import { requirePlatformAdmin } from "@/lib/platform-admin"

/**
 * Platform licence administration. EVERY action starts with requirePlatformAdmin(): an organisation owner or administrator is not a
 * platform administrator, and the database functions check platform_admins again. The organisation is the administrator's explicit,
 * validated choice here (this is the one place a caller names an organisation).
 */
const termsInput = z.object({
  customerName: z.string().trim().min(2, "Enter the customer name.").max(120),
  edition: z.enum(EDITIONS),
  features: z.array(z.enum(FEATURES as unknown as [Feature, ...Feature[]])).nullable(),
  maxUsers: z.number().int().min(1).max(100_000).nullable(),
  expiresAt: z.string().nullable(),
})
const orgId = z.string().uuid("Choose an organisation.")

function terms(v: z.infer<typeof termsInput>) {
  let expiresAt: Date | null = null
  if (v.expiresAt) {
    expiresAt = new Date(`${v.expiresAt}T23:59:59Z`)
    if (Number.isNaN(expiresAt.getTime())) throw new LicenceError("Enter a valid expiry date or leave it empty for a permanent licence.")
  }
  return { customerName: v.customerName, edition: v.edition, features: v.features, maxUsers: v.maxUsers, expiresAt }
}

async function run<T>(fn: (admin: Awaited<ReturnType<typeof requirePlatformAdmin>>, tx: Tx) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const admin = await requirePlatformAdmin()
    return { ok: true, data: await withUserContext(admin.id, (tx) => fn(admin, tx)) }
  } catch (e) {
    return { ok: false, error: friendlyError(e) }
  }
}

const note = (admin: { id: string; email: string }, organisationId: string, action: string, details: Record<string, unknown>) =>
  audit({ userId: admin.id, userEmail: admin.email, organisationId, action: `licence.${action}`, entity: "licence", details }).catch(
    () => {},
  )

export async function createLicenceAction(input: { organisationId: string; terms: z.infer<typeof termsInput> }) {
  return run(async (admin, tx) => {
    const organisationId = orgId.parse(input.organisationId)
    const r = await platformCreateLicence(tx, { adminUserId: admin.id, organisationId, terms: terms(termsInput.parse(input.terms)) })
    if (!r.ok) throw new LicenceError(r.message)
    await note(admin, organisationId, "created", { ref: r.licence.ref, edition: r.licence.edition })
    revalidatePath("/dashboard/admin/platform/licences")
    return { ref: r.licence.ref }
  })
}

export async function updateLicenceTermsAction(input: { organisationId: string; terms: z.infer<typeof termsInput> }) {
  return run(async (admin, tx) => {
    const organisationId = orgId.parse(input.organisationId)
    const r = await platformUpdateTerms(tx, { adminUserId: admin.id, organisationId, terms: terms(termsInput.parse(input.terms)) })
    if (!r.ok) throw new LicenceError(r.message)
    await note(admin, organisationId, "terms_changed", { ref: r.licence.ref, edition: r.licence.edition })
    revalidatePath("/dashboard/admin/platform/licences")
    return true
  })
}

export async function setLicenceStatusAction(input: { organisationId: string; to: string; reason?: string; renewUntil?: string | null }) {
  return run(async (admin, tx) => {
    const organisationId = orgId.parse(input.organisationId)
    const to = z.enum(LICENCE_STATUSES).parse(input.to)
    const renewUntil = input.renewUntil === undefined ? undefined : input.renewUntil ? new Date(`${input.renewUntil}T23:59:59Z`) : null
    const r = await changeLicenceStatus(tx, {
      actor: { kind: "platform", userId: admin.id },
      organisationId,
      to,
      reason: input.reason,
      renewUntil,
    })
    if (!r.ok) throw new LicenceError(r.message)
    await note(admin, organisationId, to, { ref: r.licence.ref, reason: input.reason?.slice(0, 300) ?? null })
    revalidatePath("/dashboard/admin/platform/licences")
    return true
  })
}
