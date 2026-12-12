"use server"

import { revalidatePath } from "next/cache"
import { requireCurrentOrgId } from "@/db/rls"
import { runAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { advanceOnboarding, completeOnboarding, saveCompanyStep } from "@/lib/onboarding/service"
import { requirePermission } from "@/lib/session"

/*
 * Onboarding actions. Each one needs `settings:manage`, takes the organisation from the verified session context (never from
 * the request; the schemas are strict, so an organisation id in the input is rejected) and runs in one transaction. Branding
 * and module choices are saved by the existing saveBrandingAction and saveModulesAction, not by a second implementation.
 */

export async function saveCompanyAction(input: unknown) {
  return runAction(async (tx) => {
    const me = await requirePermission("settings:manage")
    const organisationId = requireCurrentOrgId()
    const r = await saveCompanyStep(tx, { organisationId, userId: me.id, input })
    await audit({ userId: me.id, userEmail: me.email, action: "onboarding.company", entity: "settings", details: { company: r.company } }, tx)
    revalidatePath("/dashboard", "layout")
    return r
  })
}

export async function advanceOnboardingAction(step: unknown) {
  return runAction(async (tx) => {
    const me = await requirePermission("settings:manage")
    return advanceOnboarding(tx, { organisationId: requireCurrentOrgId(), userId: me.id, step })
  })
}

export async function completeOnboardingAction() {
  return runAction(async (tx) => {
    const me = await requirePermission("settings:manage")
    const done = await completeOnboarding(tx, { organisationId: requireCurrentOrgId(), userId: me.id })
    await audit({ userId: me.id, userEmail: me.email, action: "onboarding.complete", entity: "settings", details: { completedAt: done.completedAt } }, tx)
    revalidatePath("/dashboard", "layout")
    return done
  })
}
