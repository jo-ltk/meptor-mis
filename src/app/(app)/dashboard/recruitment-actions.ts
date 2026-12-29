"use server"

/**
 * Vacancies + CV sharing actions. Reads need reports:view (admin/manager/viewer, matching the
 * app_reads_all RLS policy); writes need imports:manage (admin/manager, matching app_is_staff and
 * lead editing). The recruitment module switch applies to both.
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { requireCurrentOrgId } from "@/db/rls"
import { runAction, runCreateAction, type ActionResult } from "@/lib/api"
import {
  candidateChoices,
  candidateRecruitment,
  createSubmission,
  deleteVacancy,
  employerChoices,
  employerRecruitment,
  saveVacancy,
  setVacancyStatus,
  undoSubmission,
  updateSubmission,
} from "@/lib/recruitment/service"
import { requireModule, requirePermission } from "@/lib/session"

function revalidateRecruitment() {
  for (const p of [
    "/dashboard",
    "/dashboard/vacancies",
    "/dashboard/candidates",
    "/dashboard/employers",
    "/dashboard/weekly",
    "/dashboard/monthly",
    "/dashboard/reports",
    "/dashboard/admin/audit",
  ])
    revalidatePath(p)
}

export async function getCandidateRecruitment(candidateLeadId: string) {
  return runAction(async (tx) => {
    await requirePermission("leads:view")
    await requireModule("recruitment")
    return candidateRecruitment(tx, requireCurrentOrgId(), z.uuid().parse(candidateLeadId))
  })
}

export async function getEmployerRecruitment(employerLeadId: string) {
  return runAction(async (tx) => {
    await requirePermission("leads:view")
    await requireModule("recruitment")
    return employerRecruitment(tx, requireCurrentOrgId(), z.uuid().parse(employerLeadId))
  })
}

export async function saveVacancyAction(input: unknown) {
  // An edit finds its own values already stored; a create carries its form's submission key: both are safe to repeat.
  const { id, submissionKey } = (input ?? {}) as { id?: string; submissionKey?: string }
  return runCreateAction(id || submissionKey, async (tx) => {
    const user = await requirePermission("leads:edit")
    await requireModule("recruitment")
    const row = await saveVacancy(tx, requireCurrentOrgId(), user, input)
    revalidateRecruitment()
    return { id: row.id, updatedAt: row.updatedAt.toISOString() }
  })
}

/** Close or reopen one vacancy (the quick action on the vacancy card and the employer record). */
export async function setVacancyStatusAction(input: unknown) {
  return runAction(async (tx) => {
    const user = await requirePermission("leads:edit")
    await requireModule("recruitment")
    const row = await setVacancyStatus(tx, requireCurrentOrgId(), user, input)
    revalidateRecruitment()
    return { id: row.id, updatedAt: row.updatedAt.toISOString() }
  })
}

/** Delete a closed vacancy for good. Administrators only, like every other permanent delete. */
export async function deleteVacancyAction(input: unknown) {
  return runAction(async (tx) => {
    const user = await requirePermission("records:archive")
    await requireModule("recruitment")
    const row = await deleteVacancy(tx, requireCurrentOrgId(), user, input)
    revalidateRecruitment()
    return { id: row.id }
  })
}

/** The save before it may take 12 s and the browser waits 15 s for both. */
const PANEL_DEADLINE_MS = 2_500

/**
 * The panel as it is now, in the same answer as the save: reading it again afterwards waited behind the page's own refresh. Read after the
 * save is stored, so a slow panel cannot undo it: the answer is then "saved" without a panel, and the browser reads it again.
 */
async function withPanel(saved: ActionResult<{ id: string; candidateLeadId: string }>) {
  if (!saved.ok) return saved
  const { id, candidateLeadId } = saved.data
  const read = await runAction((tx) => candidateRecruitment(tx, requireCurrentOrgId(), candidateLeadId), { deadlineMs: PANEL_DEADLINE_MS })
  return { ok: true as const, data: { id, panel: read.ok ? read.data : null } }
}

export async function createSubmissionAction(input: unknown) {
  const { submissionKey } = (input ?? {}) as { submissionKey?: string }
  const saved = await runCreateAction(submissionKey, async (tx) => {
    const user = await requirePermission("leads:edit")
    await requireModule("recruitment")
    const row = await createSubmission(tx, requireCurrentOrgId(), user, input)
    revalidateRecruitment()
    return { id: row.id, candidateLeadId: row.candidateLeadId }
  })
  return withPanel(saved)
}

export async function updateSubmissionAction(input: unknown) {
  const saved = await runAction(async (tx) => {
    const user = await requirePermission("leads:edit")
    await requireModule("recruitment")
    const row = await updateSubmission(tx, requireCurrentOrgId(), user, input)
    revalidateRecruitment()
    return { id: row.id, candidateLeadId: row.candidateLeadId }
  })
  return withPanel(saved)
}

/** "Undo share": a CV shared by mistake. The same permission as sharing it. */
export async function undoShareAction(input: unknown) {
  const saved = await runAction(async (tx) => {
    const user = await requirePermission("leads:edit")
    await requireModule("recruitment")
    const row = await undoSubmission(tx, requireCurrentOrgId(), user, input)
    revalidateRecruitment()
    return { id: row.id, candidateLeadId: row.candidateLeadId }
  })
  return withPanel(saved)
}

const employerInput = z.object({ search: z.string().trim().max(200).optional(), text: z.string().max(20_000).optional() })
/** Employers for the vacancy form and filter: those that match a search, or those named in a pasted message. */
export async function findEmployersAction(input: z.input<typeof employerInput>) {
  return runAction(async (tx) => {
    await requirePermission("leads:view")
    await requireModule("recruitment")
    return (await employerChoices(tx, requireCurrentOrgId(), employerInput.parse(input))).employers
  })
}

const searchInput = z.object({
  employerLeadId: z.uuid("This employer could not be found."),
  vacancyId: z.union([z.literal(""), z.uuid("This vacancy could not be found.")]),
  search: z.string().trim().max(200),
})
/** Candidates to share with an employer: the best matches for a vacancy, or whoever is searched for. Readers of the page may see them too. */
export async function findCandidatesAction(input: unknown) {
  return runAction(async (tx) => {
    await requirePermission("leads:view")
    await requireModule("recruitment")
    return candidateChoices(tx, requireCurrentOrgId(), searchInput.parse(input))
  })
}
