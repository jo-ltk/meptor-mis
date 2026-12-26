"use client"

import { useState } from "react"
import { FormDropToFill } from "@/components/drop-to-fill/form-drop-to-fill"
import { teamOptions } from "@/components/records/assignee-field"
import { CandidateJobs } from "@/components/recruitment/candidate-jobs"
import { readCandidate } from "@/lib/drop-to-fill/readers"
import type { CandidateRow } from "@/lib/recruitment/candidate-view"
import { LeadProfile } from "../leads/lead-profile"
import type { LeadListState } from "../leads/use-lead-list"
import { CandidateFields, type CandidateSuggestions } from "./candidate-fields"

/** One candidate, opened from the list. Downloaded on first use (candidate-list.tsx). */
export function CandidateProfile({
  list,
  opened,
  about,
  suggestions,
}: {
  list: LeadListState<CandidateRow, CandidateSuggestions>
  opened: NonNullable<LeadListState<CandidateRow, CandidateSuggestions>["opened"]>
  about: (row: { jobRole: string | null }) => string
  suggestions: CandidateSuggestions
}) {
  const [shareId, setShareId] = useState(opened.goOn ?? null)
  return (
    <LeadProfile
      {...list.profile}
      id={opened.id}
      open={!list.quick}
      initialTab={opened.tab}
      startEditing={opened.edit}
      startFollowUp={opened.goOn === "follow-up"}
      subtitle={about}
      facts={() => []}
      tabs={[
        {
          value: "jobs",
          label: "Jobs",
          panel: ({ lead, editable }) => <CandidateJobs candidateId={lead.id} name={lead.name} canEdit={editable} detailsId={shareId} onDetails={setShareId} />,
        },
      ]}
      fields={(p) => (
        <>
          <FormDropToFill compact section="candidate" read={({ text }) => readCandidate(text)} choices={{ sourceId: p.sources, assignedTo: teamOptions(suggestions.team) }} />
          <CandidateFields {...p} suggestions={suggestions} />
        </>
      )}
    />
  )
}
