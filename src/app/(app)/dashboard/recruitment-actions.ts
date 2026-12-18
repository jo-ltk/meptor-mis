"use server"

/**
 * Vacancies + CV sharing actions. Reads need reports:view (admin/manager/viewer, matching the
 * app_reads_all RLS policy); writes need imports:manage (admin/manager, matching app_is_staff and
 * lead editing). The recruitment module switch applies to both.
 */
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { requireCurrentOrgId } from "@/db/rls"
import { runAction } from "@/lib/api"
import { candidateRecruitment, createSubmission, employerRecruitment, saveVacancy, updateSubmission } from "@/lib/recruitment/service"
import { requireModule, requirePermission } from "@/lib/session"

function revalidateRecruitment() {
  for (const p of ["/dashboard/vacancies", "/dashboard/candidates", "/dashboard/employers", "/dashboard/weekly", "/dashboard/monthly"])
    revalidatePath(p)
}

export async function getCandidateRecruitment(candidateLeadId: string) {
  return runAction(async (tx) => {
    await requirePermission("reports:view")
    await requireModule("recruitment")
    return candidateRecruitment(tx, requireCurrentOrgId(), z.uuid().parse(candidateLeadId))
  })
}

export async function getEmployerRecruitment(employerLeadId: string) {
  return runAction(async (tx) => {
    await requirePermission("reports:view")
    await requireModule("recruitment")
    return employerRecruitment(tx, requireCurrentOrgId(), z.uuid().parse(employerLeadId))
  })
}

export async function saveVacancyAction(input: unknown) {
  return runAction(async (tx) => {
    const user = await requirePermission("imports:manage")
    await requireModule("recruitment")
    const row = await saveVacancy(tx, requireCurrentOrgId(), user, input)
    revalidateRecruitment()
    return { id: row.id }
  })
}

export async function createSubmissionAction(input: unknown) {
  return runAction(async (tx) => {
    const user = await requirePermission("imports:manage")
    await requireModule("recruitment")
    const row = await createSubmission(tx, requireCurrentOrgId(), user, input)
    revalidateRecruitment()
    return { id: row.id }
  })
}

export async function updateSubmissionAction(input: unknown) {
  return runAction(async (tx) => {
    const user = await requirePermission("imports:manage")
    await requireModule("recruitment")
    const row = await updateSubmission(tx, requireCurrentOrgId(), user, input)
    revalidateRecruitment()
    return { id: row.id }
  })
}
