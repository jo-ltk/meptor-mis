"use client"

import { lazy, Suspense, useEffect, useState } from "react"
import { BriefcaseIcon, ContactIcon, PlusIcon } from "lucide-react"
import type { MenuAction } from "@/components/records/action-menu"
import { EMPLOYER_VIEW_LABEL, EMPLOYER_VIEWS, hiringSummary, industryOf, type EmployerRow } from "@/lib/recruitment/employer-view"
import { employerNext } from "@/lib/recruitment/next-step"
import { cn } from "@/lib/utils"
import { rowOfDetail } from "../leads/lead-detail"
import { LeadItem, LeadListShell, ReachLink } from "../leads/lead-list-shell"
import { useLeadList, type LeadListData } from "../leads/use-lead-list"
import type { EmployerSuggestions } from "./employer-fields"

const loadProfile = () => import("./employer-profile")
const EmployerProfile = lazy(() => loadProfile().then((m) => ({ default: m.EmployerProfile })))

const GRID =
  "@4xl:grid @4xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1.15fr)_minmax(0,1.15fr)_minmax(0,1.15fr)_minmax(8rem,0.8fr)_minmax(0,1.3fr)_2.5rem] @4xl:items-center @4xl:gap-4"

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
      vacancyPositions: d.lead.vacancyPositions,
      openVacancies: known?.openVacancies ?? 0,
      openPositions: known?.openPositions ?? 0,
      topVacancy: known?.topVacancy ?? null,
    }),
  })
  // The vacancy form over the open employer; asked for from a row, it opens together with the record.
  const [adding, setAdding] = useState(false)
  const { opened } = list
  // After the page itself, so that the first employer opens at once.
  useEffect(() => void loadProfile(), [])
  const jobs = (row: EmployerRow, add = false) => {
    setAdding(add)
    list.open(row, { tab: "jobs" })
  }
  const actions = (row: EmployerRow, canEdit: boolean): MenuAction[] => [
    ["View vacancies", BriefcaseIcon, () => jobs(row)],
    ...(canEdit && withVacancies ? ([["Add vacancy", PlusIcon, () => jobs(row, true)]] satisfies MenuAction[]) : []),
    ...(canEdit && !row.contactPerson
      ? ([["Add contact person", ContactIcon, () => list.open(row, { edit: "contactPerson" })]] satisfies MenuAction[])
      : []),
  ]
  const next = (row: EmployerRow) => {
    const step = employerNext(row, list.isDue(row), list.today, withVacancies)
    return { step, run: () => jobs(row, step.kind === "add-vacancy") }
  }

  return (
    <LeadListShell
      list={list}
      label="Employers"
      placeholder="Search by company, contact, phone, role…"
      views={EMPLOYER_VIEWS.filter((v) => v !== "hiring" || withVacancies).map((value) => ({ value, label: EMPLOYER_VIEW_LABEL[value] }))}
      heads={["Employer", "Contact", "Hiring for", "Stage", "Assigned to", "Next step"]}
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
              <p className={cn("truncate", !row.contactPerson && "text-muted-foreground @max-4xl:hidden")}>
                {row.contactPerson || "No contact person"}
              </p>
              {(row.phone || row.email) && <ReachLink row={row} className="text-muted-foreground" />}
            </div>
          }
          before={<HiringCell row={row} />}
          next={next(row)}
          actions={actions(row, canEdit)}
        />
      )}
    >
      {opened && (
        <Suspense fallback={null}>
          <EmployerProfile
            key={`${opened.id}:${opened.nonce}`}
            list={list}
            opened={opened}
            suggestions={data.suggestions}
            canArchive={data.canArchive}
            adding={adding}
            setAdding={setAdding}
            showBusinessDevelopment={showBusinessDevelopment}
          />
        </Suspense>
      )}
    </LeadListShell>
  )
}

function HiringCell({ row }: { row: EmployerRow }) {
  const hiring = hiringSummary(row)
  if (!hiring) return <span className="text-muted-foreground @max-4xl:hidden">No vacancies</span>
  return (
    <span className="flex items-start gap-2">
      <BriefcaseIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <span className="sr-only">Hiring for </span>
      <span className="line-clamp-2 [overflow-wrap:anywhere]">{hiring}</span>
    </span>
  )
}
