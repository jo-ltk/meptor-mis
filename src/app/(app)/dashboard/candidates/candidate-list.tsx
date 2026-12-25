"use client"

import { BriefcaseIcon } from "lucide-react"
import { CvDrop } from "@/components/candidates/cv-drop"
import { FormDropToFill } from "@/components/drop-to-fill/form-drop-to-fill"
import { CandidateJobs } from "@/components/recruitment/candidate-jobs"
import { readCandidate } from "@/lib/drop-to-fill/readers"
import { CANDIDATE_VIEW_LABEL, CANDIDATE_VIEWS, type CandidateRow } from "@/lib/recruitment/candidate-view"
import { candidateNext } from "@/lib/recruitment/next-step"
import { LeadItem, LeadListShell, ReachLink } from "../leads/lead-list-shell"
import { LeadProfile } from "../leads/lead-profile"
import { rowOfDetail } from "../leads/lead-detail"
import { useLeadList, type LeadListData } from "../leads/use-lead-list"
import { CandidateFields, type CandidateSuggestions } from "./candidate-fields"

const GRID =
  "@4xl:grid @4xl:grid-cols-[minmax(0,1.6fr)_minmax(9.5rem,1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,1.4fr)_2.5rem] @4xl:items-center @4xl:gap-4"
const VIEWS = CANDIDATE_VIEWS.map((value) => ({ value, label: CANDIDATE_VIEW_LABEL[value] }))
const about = (x: { jobRole: string | null }) => x.jobRole || "No position added"

export function CandidateList(data: LeadListData<CandidateRow, CandidateSuggestions>) {
  const list = useLeadList(data, {
    type: "candidate",
    text: (r) => [r.jobRole],
    rowOf: (d, known) => ({ ...rowOfDetail(d, data.stages), jobRole: d.lead.jobRole, share: known?.share }),
  })
  const { opened } = list
  const dropCv = data.canEdit
  return (
    <LeadListShell
      list={list}
      label="Candidates"
      placeholder="Search by name, phone, position…"
      views={VIEWS}
      heads={["Candidate", "Phone", "Stage", "Assigned to", "Next step"]}
      grid={GRID}
      emptyHint={`${dropCv ? "Drop a CV anywhere on this page, enter" : "Enter"} one by hand, or bring in your existing list from Excel.`}
      tip={dropCv ? "Tip: drop a CV anywhere here to add a candidate." : undefined}
      item={(row, canEdit) => (
        <LeadItem
          key={row.id}
          list={list}
          row={row}
          canEdit={canEdit}
          grid={GRID}
          subtitle={about(row)}
          contact={<ReachLink row={row} />}
          editLabel="Edit, or fill from a CV"
          actions={[["View jobs", BriefcaseIcon, () => list.open(row, { tab: "jobs" })]]}
          next={{ step: candidateNext(row, list.isDue(row), list.today), run: () => list.open(row, { tab: "jobs" }) }}
        />
      )}
    >
      {dropCv && <CvDrop href={list.links.add} />}
      {opened && (
        <LeadProfile
          key={`${opened.id}:${opened.nonce}`}
          {...list.profile}
          id={opened.id}
          open={!list.quick}
          initialTab={opened.tab}
          startEditing={opened.edit}
          subtitle={about}
          facts={() => []}
          tabs={[
            {
              value: "jobs",
              label: "Jobs",
              panel: ({ lead, editable }) => <CandidateJobs candidateId={lead.id} name={lead.name} canEdit={editable} />,
            },
          ]}
          fields={(p) => (
            <>
              <FormDropToFill compact section="candidate" read={({ text }) => readCandidate(text)} choices={{ sourceId: p.sources }} />
              <CandidateFields {...p} suggestions={data.suggestions} />
            </>
          )}
        />
      )}
    </LeadListShell>
  )
}
