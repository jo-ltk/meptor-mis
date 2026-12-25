"use server"

import { saveLeadFollowUp, saveLeadStage, type FollowUpInput, type StageInput } from "@/lib/recruitment/lead-changes"

/** Moves a candidate, employer or HR service enquiry to another stage. */
export async function changeLeadStage(input: StageInput) {
  return saveLeadStage(input)
}

/** Plans, moves or completes a follow-up, with a note of what was said. */
export async function changeLeadFollowUp(input: FollowUpInput) {
  return saveLeadFollowUp(input)
}
