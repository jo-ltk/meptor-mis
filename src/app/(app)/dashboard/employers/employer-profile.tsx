"use client"

import { HoverLink as Link } from "@/components/hover-link"
import { useQuery } from "@tanstack/react-query"
import { MenuItem } from "@ui-sdk/react/menu"
import { Building2Icon } from "lucide-react"
import { EmployerJobs } from "@/components/recruitment/employer-jobs"
import { MENU_ITEM } from "@/components/sdk/styles"
import { SUBMISSION_OUTCOME_LABEL, type SubmissionOutcome } from "@/lib/domain"
import { employerHistory, industryOf, positionsNeeded, type EmployerRow } from "@/lib/recruitment/employer-view"
import type { LeadDetail } from "../leads/lead-detail"
import { LeadHistory, LeadProfile, stageHistory } from "../leads/lead-profile"
import type { LeadListState } from "../leads/use-lead-list"
import { employerRecruitmentQuery } from "./employer-detail"
import { EmployerFields, type EmployerSuggestions } from "./employer-fields"

type List = LeadListState<EmployerRow, EmployerSuggestions>

/** One employer, opened from the list. Downloaded on first use (employer-list.tsx). */
export function EmployerProfile({
  list,
  opened,
  suggestions,
  canArchive,
  adding,
  setAdding,
  showBusinessDevelopment,
}: {
  list: List
  opened: NonNullable<List["opened"]>
  suggestions: EmployerSuggestions
  canArchive: boolean
  adding: boolean
  setAdding: (adding: boolean) => void
  showBusinessDevelopment: boolean
}) {
  return (
    <LeadProfile
      {...list.profile}
      id={opened.id}
      open={!list.quick}
      initialTab={opened.tab}
      startEditing={opened.edit}
      subtitle={(lead) => [industryOf(lead.extra), lead.location].filter(Boolean).join(" · ")}
      hiddenExtra="industry"
      archiveNote=", and its open vacancies are closed"
      facts={(lead) => [
        { label: "Positions required", value: positionsNeeded(lead) },
        { label: "Industry", value: industryOf(lead.extra) },
        { label: "Payment model", value: lead.paymentModel },
        { label: "Fee discussion", value: lead.feeDiscussion },
        { label: "Recruitment status", value: lead.recruitmentStatus },
        { label: "Placement status", value: lead.placementStatus },
      ]}
      tabs={[
        {
          value: "jobs",
          label: "Vacancies",
          panel: ({ lead, editable }) =>
            lead.archived ? (
              <p className="text-muted-foreground">Restore this employer to see its vacancies.</p>
            ) : (
              <EmployerJobs
                employer={lead}
                canEdit={editable}
                canDelete={editable && canArchive}
                adding={adding}
                onAdding={setAdding}
                onChanged={list.refresh}
              />
            ),
        },
      ]}
      history={(detail) => <EmployerHistory detail={detail} />}
      menu={(lead) =>
        showBusinessDevelopment && (
          <MenuItem className={MENU_ITEM} render={<Link href={`/dashboard/companies?q=${encodeURIComponent(lead.name)}`} />}>
            <Building2Icon />
            Find in Business Development
          </MenuItem>
        )
      }
      fields={(p) => <EmployerFields {...p} suggestions={suggestions} />}
    />
  )
}

function EmployerHistory({ detail }: { detail: LeadDetail }) {
  const { lead } = detail
  const recruitment = useQuery({ ...employerRecruitmentQuery(lead.id), enabled: !lead.archived })
  return (
    <>
      {recruitment.isError && (
        <p className="mb-4 text-muted-foreground">Vacancies and candidates could not be loaded, so they are missing here.</p>
      )}
      <LeadHistory
        detail={detail}
        items={employerHistory({
          notes: lead.notes,
          stages: stageHistory(detail),
          vacancies: recruitment.data?.vacancies ?? [],
          submissions: (recruitment.data?.submissions ?? []).map((x) => ({
            ...x,
            outcome: SUBMISSION_OUTCOME_LABEL[x.outcome as SubmissionOutcome] ?? x.outcome,
          })),
        })}
      />
    </>
  )
}
