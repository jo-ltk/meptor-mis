"use client"

import { Button } from "@ui-sdk/react/button"
import { ArrowRightIcon } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import { HR_VIEW_LABEL, HR_VIEWS, nextStep, type HrServiceRow } from "@/lib/recruitment/hr-service-view"
import { cn } from "@/lib/utils"
import { rowOfDetail } from "../leads/lead-detail"
import { ABOVE, LeadItem, LeadListShell, ReachLink } from "../leads/lead-list-shell"
import { LeadProfile } from "../leads/lead-profile"
import { useLeadList, type LeadListData } from "../leads/use-lead-list"
import { HrServiceFields, type HrServiceSuggestions } from "./hr-service-fields"

const GRID =
  "@4xl:grid @4xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1.05fr)_minmax(0,1.05fr)_minmax(0,1.5fr)_minmax(0,0.75fr)_minmax(0,0.85fr)_2.5rem] @4xl:items-center @4xl:gap-4"
const VIEWS = HR_VIEWS.map((value) => ({ value, label: HR_VIEW_LABEL[value] }))
const UNKNOWN = "Service not recorded"

export function HrServiceList(data: LeadListData<HrServiceRow, HrServiceSuggestions>) {
  const list = useLeadList(data, {
    type: "hr_service",
    text: (r) => [r.contactPerson, r.email, r.serviceType],
    rowOf: (d) => ({
      ...rowOfDetail(d, data.stages),
      contactPerson: d.lead.contactPerson,
      email: d.lead.email,
      serviceType: d.lead.hr?.serviceType ?? null,
    }),
  })
  const { opened } = list
  const step = (row: HrServiceRow, className: string) => {
    const next = nextStep(row, list.stages)
    return (
      next && (
        <Button
          aria-label={`${next.label}: ${row.name}`}
          className={className}
          onClick={() => list.setQuick({ kind: "stage", row, stageId: next.stage.id, step: next.label })}
        >
          <span className="truncate">{next.label}</span>
          <ArrowRightIcon />
        </Button>
      )
    )
  }

  return (
    <LeadListShell
      list={list}
      label="HR service enquiries"
      placeholder="Search by company, contact, phone, service…"
      views={VIEWS}
      heads={["Company", "Contact", "Stage", "Next step", "Assigned to", "Next follow-up"]}
      grid={GRID}
      emptyHint="Paste the message a company sent you, or bring in your existing list from Excel."
      item={(row, canEdit) => (
        <LeadItem
          key={row.id}
          list={list}
          row={row}
          canEdit={canEdit}
          grid={GRID}
          subtitle={row.serviceType || UNKNOWN}
          contact={
            <div className="@max-4xl:flex @max-4xl:flex-wrap @max-4xl:items-center @max-4xl:gap-x-3">
              <p className={cn("truncate", !row.contactPerson && "text-muted-foreground")}>{row.contactPerson || "No contact person"}</p>
              {(row.phone || row.email) && <ReachLink row={row} className="text-muted-foreground" />}
            </div>
          }
          after={
            (canEdit &&
              step(
                row,
                cn(ABOVE, buttonVariants({ size: "sm", variant: "outline" }), "max-w-full justify-between @max-4xl:h-10 @max-4xl:w-full"),
              )) || <span className="text-muted-foreground @max-4xl:hidden">—</span>
          }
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
          subtitle={(lead) => lead.hr?.serviceType || UNKNOWN}
          facts={({ hr }) => [
            { label: "Service", value: hr?.serviceType },
            { label: "Fees and terms", value: hr?.commercialDetails, wide: true },
            { label: "Consultation", value: hr?.consultationStatus },
            { label: "Proposal / agreement", value: hr?.proposalAgreementStatus },
            { label: "Follow-up status", value: hr?.followUpStatus },
            { label: "Conversion", value: hr?.conversionStatus },
          ]}
          tools={({ row }) => step(row, buttonVariants({ size: "sm" }))}
          fields={(p) => <HrServiceFields {...p} suggestions={data.suggestions} />}
        />
      )}
    </LeadListShell>
  )
}
