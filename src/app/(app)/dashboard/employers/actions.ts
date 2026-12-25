"use server"

import { z } from "zod"
import { requireCurrentOrgId } from "@/db/rls"
import { runAction } from "@/lib/api"
import { BusinessRuleError } from "@/lib/business-development/rules"
import { candidateChoices } from "@/lib/recruitment/service"
import { requireModule, requirePermission } from "@/lib/session"

const choicesInput = z.object({
  employerLeadId: z.uuid("This employer could not be found."),
  vacancyId: z.union([z.literal(""), z.uuid("This vacancy could not be found.")]),
  search: z.string().trim().max(200),
})

/** Candidates to connect to this employer: the best matches for a vacancy, or whoever is searched for. */
export async function findCandidatesForEmployer(input: { employerLeadId: string; vacancyId: string; search: string }) {
  return runAction(async (tx) => {
    await requirePermission("imports:manage")
    await requireModule("recruitment")
    const p = choicesInput.safeParse(input)
    if (!p.success) throw new BusinessRuleError(p.error.issues[0].message)
    return candidateChoices(tx, requireCurrentOrgId(), p.data)
  })
}
