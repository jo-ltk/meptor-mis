"use client"

import { Button } from "@ui-sdk/react/button"
import { Share2Icon } from "lucide-react"
import { CvAutofill, type CvAutofillAvailability } from "@/components/candidates/cv-autofill"
import { buttonVariants } from "@/components/ui/button"
import { CANDIDATE_VIEW_LABEL, CANDIDATE_VIEWS, type CandidateRow } from "@/lib/recruitment/candidate-view"
import { LeadItem, LeadListShell, ReachLink } from "../leads/lead-list-shell"
import { LeadProfile } from "../leads/lead-profile"
import { rowOfDetail } from "../leads/lead-detail"
import { useLeadList, type LeadListData } from "../leads/use-lead-list"
import { CandidateRecruitmentPanel } from "../recruitment-panel"
import { CandidateFields, type CandidateSuggestions } from "./candidate-fields"

const GRID =
  "@4xl:grid @4xl:grid-cols-[minmax(0,1.6fr)_minmax(9.5rem,1fr)_minmax(0,1.1fr)_minmax(0,0.9fr)_minmax(0,1.2fr)_2.5rem] @4xl:items-center @4xl:gap-4"
const VIEWS = CANDIDATE_VIEWS.map((value) => ({ value, label: CANDIDATE_VIEW_LABEL[value] }))
const about = (x: { jobRole: string | null }) => x.jobRole || "No position added"

export function CandidateList({
  cvAutofill,
  ...data
}: LeadListData<CandidateRow, CandidateSuggestions> & { cvAutofill: CvAutofillAvailability }) {
  const list = useLeadList(data, {
    type: "candidate",
    text: (r) => [r.jobRole],
    rowOf: (d) => ({ ...rowOfDetail(d, data.stages), jobRole: d.lead.jobRole }),
  })
  const { opened } = list
  return (
    <LeadListShell
      list={list}
      label="Candidates"
      placeholder="Search by name, phone, position…"
      views={VIEWS}
      heads={["Candidate", "Phone", "Stage", "Assigned to", "Next follow-up"]}
      grid={GRID}
      emptyHint="Enter one by hand, or bring in your existing list from Excel."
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
          actions={canEdit ? [["Share CV", Share2Icon, () => list.open(row, { tab: "cvs" })]] : []}
        />
      )}
    >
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
              value: "cvs",
              label: "CVs & vacancies",
              panel: ({ lead, editable }) => <CandidateRecruitmentPanel candidateId={lead.id} canEdit={editable} />,
            },
          ]}
          tools={({ setTab }) => (
            <Button className={buttonVariants({ size: "sm", variant: "outline" })} onClick={() => setTab("cvs")}>
              <Share2Icon />
              Share CV
            </Button>
          )}
          fields={(p) => (
            <>
              <CvAutofill availability={cvAutofill} />
              <CandidateFields {...p} suggestions={data.suggestions} />
            </>
          )}
        />
      )}
    </LeadListShell>
  )
}
