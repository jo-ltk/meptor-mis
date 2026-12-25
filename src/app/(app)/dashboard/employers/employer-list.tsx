"use client"

import { useState } from "react"
import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import { Button } from "@ui-sdk/react/button"
import { MenuItem } from "@ui-sdk/react/menu"
import { BriefcaseIcon, Building2Icon, ContactIcon, PlusIcon, UserPlusIcon } from "lucide-react"
import { MENU_ITEM } from "@/components/sdk/styles"
import { buttonVariants } from "@/components/ui/button"
import { SUBMISSION_OUTCOME_LABEL, type SubmissionOutcome } from "@/lib/domain"
import {
  EMPLOYER_VIEW_LABEL,
  EMPLOYER_VIEWS,
  employerHistory,
  hiringSummary,
  industryOf,
  type EmployerRow,
} from "@/lib/recruitment/employer-view"
import { isFinished } from "@/lib/recruitment/lead-view"
import { cn } from "@/lib/utils"
import type { LeadDetail } from "../leads/lead-detail"
import { rowOfDetail } from "../leads/lead-detail"
import { ABOVE, LeadItem, LeadListShell, LINK, ReachLink, type RowAction } from "../leads/lead-list-shell"
import { LeadHistory, LeadProfile, stageHistory } from "../leads/lead-profile"
import { useLeadList, type LeadListData } from "../leads/use-lead-list"
import type { VacancyFormValues } from "../vacancies/vacancy-form-values"
import { employerRecruitmentQuery } from "./employer-detail"
import { EmployerFields, type EmployerSuggestions } from "./employer-fields"
import { ConnectDialog, VacancyDialog } from "./employer-quick-dialogs"
import { EmployerVacancies } from "./employer-vacancies"

const GRID =
  "@4xl:grid @4xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1.15fr)_minmax(0,1.15fr)_minmax(0,1.15fr)_minmax(0,0.8fr)_minmax(0,0.9fr)_2.5rem] @4xl:items-center @4xl:gap-4"
type Hiring = { kind: "vacancy"; row: EmployerRow; vacancy?: VacancyFormValues } | { kind: "connect"; row: EmployerRow; vacancyId?: string }

export function EmployerList({
  withVacancies,
  showBusinessDevelopment,
  ...data
}: LeadListData<EmployerRow, EmployerSuggestions> & { withVacancies: boolean; showBusinessDevelopment: boolean }) {
  const list = useLeadList(data, {
    type: "employer",
    text: (r) => [r.contactPerson, r.email, r.industry, r.topVacancy],
    // What an employer is hiring for is not part of the record: it comes from the row already on screen.
    rowOf: (d, known) => ({
      ...rowOfDetail(d, data.stages),
      contactPerson: d.lead.contactPerson,
      email: d.lead.email,
      industry: industryOf(d.lead.extra),
      positionsRequired: d.lead.positionsRequired,
      openVacancies: known?.openVacancies ?? 0,
      openPositions: known?.openPositions ?? 0,
      topVacancy: known?.topVacancy ?? null,
    }),
  })
  const [hiring, setHiring] = useState<Hiring | null>(null)
  const { opened } = list
  const hiringDialog = {
    today: data.today,
    onClose: () => setHiring(null),
    onSaved: () => {
      list.refresh()
      // Show the result where it now lives.
      if (hiring) list.open(hiring.row, { tab: "vacancies" })
    },
  }

  const actions = (row: EmployerRow, canEdit: boolean): RowAction[] => [
    ["View vacancies", BriefcaseIcon, () => list.open(row, { tab: "vacancies" })],
    ...(canEdit && !row.contactPerson
      ? [["Add contact person", ContactIcon, () => list.open(row, { edit: "contactPerson" })] satisfies RowAction]
      : []),
    ...(canEdit && withVacancies
      ? ([
          ["Add vacancy", PlusIcon, () => setHiring({ kind: "vacancy", row })],
          ["Connect candidate", UserPlusIcon, () => setHiring({ kind: "connect", row })],
        ] satisfies RowAction[])
      : []),
  ]

  return (
    <LeadListShell
      list={list}
      label="Employers"
      placeholder="Search by company, contact, phone, role…"
      views={EMPLOYER_VIEWS.filter((v) => v !== "hiring" || withVacancies).map((value) => ({ value, label: EMPLOYER_VIEW_LABEL[value] }))}
      heads={["Employer", "Contact", "Hiring for", "Stage", "Assigned to", "Next follow-up"]}
      grid={GRID}
      emptyHint="Enter one by hand, or bring in your existing list from Excel."
      stageNote={(row) =>
        row.openVacancies > 0 && (
          <p className="text-muted-foreground">
            {row.openVacancies === 1
              ? "The open vacancy stays open. Close it"
              : `The ${row.openVacancies} open vacancies stay open. Close them`}{" "}
            under Vacancies if they stopped hiring.
          </p>
        )
      }
      item={(row, canEdit) => (
        <LeadItem
          key={row.id}
          list={list}
          row={row}
          canEdit={canEdit}
          grid={GRID}
          subtitle={[row.industry, row.location].filter(Boolean).join(" · ") || "No location added"}
          contact={
            <div className="@max-4xl:flex @max-4xl:flex-wrap @max-4xl:items-center @max-4xl:gap-x-3">
              <p className={cn("truncate", !row.contactPerson && "text-muted-foreground")}>{row.contactPerson || "No contact person"}</p>
              {(row.phone || row.email) && <ReachLink row={row} className="text-muted-foreground" />}
            </div>
          }
          before={
            <HiringCell
              row={row}
              onAdd={canEdit && withVacancies && !isFinished(row.stageCategory) ? () => setHiring({ kind: "vacancy", row }) : undefined}
            />
          }
          actions={actions(row, canEdit)}
        />
      )}
    >
      {opened && (
        <LeadProfile
          key={`${opened.id}:${opened.nonce}`}
          {...list.profile}
          id={opened.id}
          open={!list.quick && !hiring}
          initialTab={opened.tab}
          startEditing={opened.edit}
          subtitle={(lead) => [industryOf(lead.extra), lead.location].filter(Boolean).join(" · ")}
          hiddenExtra="industry"
          archiveNote=", and its open vacancies are closed"
          facts={(lead) => [
            { label: "Positions required", value: lead.positionsRequired },
            { label: "Industry", value: industryOf(lead.extra) },
            { label: "Payment model", value: lead.paymentModel },
            { label: "Fee discussion", value: lead.feeDiscussion },
            { label: "Recruitment status", value: lead.recruitmentStatus },
            { label: "Placement status", value: lead.placementStatus },
          ]}
          tabs={[
            {
              value: "vacancies",
              label: "Vacancies",
              panel: ({ row, lead, editable }) =>
                lead.archived ? (
                  <p className="text-muted-foreground">Restore this employer to see its vacancies.</p>
                ) : (
                  <EmployerVacancies
                    employerId={lead.id}
                    canEdit={editable}
                    canDelete={editable && data.canArchive}
                    onVacancy={(vacancy) => setHiring({ kind: "vacancy", row, vacancy })}
                    onConnect={(vacancyId) => setHiring({ kind: "connect", row, vacancyId })}
                    onChanged={list.refresh}
                  />
                ),
            },
          ]}
          history={(detail) => <EmployerHistory detail={detail} />}
          tools={({ row }) =>
            withVacancies && (
              <Button className={buttonVariants({ size: "sm", variant: "outline" })} onClick={() => setHiring({ kind: "connect", row })}>
                <UserPlusIcon />
                Connect candidate
              </Button>
            )
          }
          menu={(lead) =>
            showBusinessDevelopment && (
              <MenuItem className={MENU_ITEM} render={<Link href={`/dashboard/companies?q=${encodeURIComponent(lead.name)}`} />}>
                <Building2Icon />
                Find in Business Development
              </MenuItem>
            )
          }
          fields={(p) => <EmployerFields {...p} suggestions={data.suggestions} />}
        />
      )}
      {hiring?.kind === "vacancy" && <VacancyDialog employer={hiring.row} vacancy={hiring.vacancy} {...hiringDialog} />}
      {hiring?.kind === "connect" && <ConnectDialog employer={hiring.row} vacancyId={hiring.vacancyId} {...hiringDialog} />}
    </LeadListShell>
  )
}

function HiringCell({ row, onAdd }: { row: EmployerRow; onAdd?: () => void }) {
  const hiring = hiringSummary(row)
  if (hiring)
    return (
      <span className="flex items-start gap-2">
        <BriefcaseIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <span className="sr-only">Hiring for </span>
        <span className="line-clamp-2 [overflow-wrap:anywhere]">{hiring}</span>
      </span>
    )
  if (!onAdd) return <span className="text-muted-foreground">No vacancies</span>
  return (
    <Button
      aria-label={`Add a vacancy for ${row.name}`}
      onClick={onAdd}
      className={cn(
        ABOVE,
        LINK,
        "inline-flex cursor-pointer items-center gap-2 text-primary underline-offset-4 hover:underline @max-4xl:min-h-9",
      )}
    >
      <BriefcaseIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      Add vacancy
    </Button>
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
