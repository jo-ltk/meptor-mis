"use server"

import { randomBytes } from "node:crypto"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { requireCurrentOrgId } from "@/db/rls"
import { friendlyError, runAction, type ActionResult } from "@/lib/api"
import { audit } from "@/lib/audit"
import { advanceOnboarding, completeOnboarding, saveCompanyStep } from "@/lib/onboarding/service"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { requirePermission } from "@/lib/session"
import { addMemberWithSignIn } from "@/lib/team/add-member"
import { listTeam } from "@/lib/team/service"
import { seatUsage } from "@/lib/licence/enforcement"
import { withActiveOrganisationContext } from "@/lib/organisation-context"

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
    await audit(
      { userId: me.id, userEmail: me.email, action: "onboarding.company", entity: "settings", details: { company: r.company } },
      tx,
    )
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
    await audit(
      { userId: me.id, userEmail: me.email, action: "onboarding.complete", entity: "settings", details: { completedAt: done.completedAt } },
      tx,
    )
    revalidatePath("/dashboard", "layout")
    return done
  })
}

const teamMemberSchema = z.object({
  name: z.string().trim().min(2, "Enter a name.").max(100),
  email: z.email("Enter a valid email."),
  role: z.enum(["admin", "manager", "employee", "recruiter", "viewer"]),
})

/**
 * Setup "Add your team" step: adds one person to the workspace with a generated temporary password, so they can sign in straight
 * away. Same path as Settings → Users → Add user (addMemberWithSignIn). Not inside runAction: Better Auth cannot create the sign-in
 * inside an open transaction on the single-connection local database.
 */
export async function addTeamMemberAction(
  input: unknown,
): Promise<ActionResult<{ name: string; email: string; role: string; password: string }>> {
  try {
    const me = await requirePermission("users:manage")
    const v = teamMemberSchema.parse(input)
    const { membership } = await requireOrganisationPermission("org:members:manage")
    const password = randomBytes(12).toString("base64url")
    await addMemberWithSignIn(me, membership.organisationId, { ...v, password })
    revalidatePath("/dashboard/admin/users")
    return { ok: true, data: { name: v.name, email: v.email.toLowerCase(), role: v.role, password } }
  } catch (e) {
    return { ok: false, error: friendlyError(e) }
  }
}

export type SetupTeam = { members: { name: string; email: string; role: string }[]; used: number; max: number | null }

/** The setup Team step's starting state: people already in the workspace (not yourself, not role previews) and the seat count. */
export async function setupTeamAction(): Promise<ActionResult<SetupTeam>> {
  try {
    const me = await requirePermission("users:manage")
    const { membership } = await requireOrganisationPermission("org:members:view")
    const organisationId = membership.organisationId
    const data = await withActiveOrganisationContext(me.id, organisationId, async (tx) => {
      const { members } = await listTeam(tx, organisationId)
      const seats = await seatUsage(tx, me, organisationId)
      return { members: members.filter((m) => m.userId !== me.id).map((m) => ({ name: m.name, email: m.email, role: m.role })), ...seats }
    })
    return { ok: true, data }
  } catch (e) {
    return { ok: false, error: friendlyError(e) }
  }
}
