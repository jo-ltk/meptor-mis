"use client"

import type { HrServiceRow } from "@/lib/recruitment/hr-service-view"
import { LeadProfile } from "../leads/lead-profile"
import type { LeadListState } from "../leads/use-lead-list"
import { HrServiceFields, type HrServiceSuggestions } from "./hr-service-fields"

type List = LeadListState<HrServiceRow, HrServiceSuggestions>

/** One HR service enquiry, opened from the list. Downloaded on first use (hr-service-list.tsx). */
export function HrServiceProfile({
  list,
  opened,
  suggestions,
  unknown,
  tools,
}: {
  list: List
  opened: NonNullable<List["opened"]>
  suggestions: HrServiceSuggestions
  /** Shown when no service is recorded. */
  unknown: string
  tools: (row: HrServiceRow) => React.ReactNode
}) {
  return (
    <LeadProfile
      {...list.profile}
      id={opened.id}
      open={!list.quick}
      initialTab={opened.tab}
      startEditing={opened.edit}
      subtitle={(lead) => lead.hr?.serviceType || unknown}
      facts={({ hr }) => [
        { label: "Service", value: hr?.serviceType },
        { label: "Fees and terms", value: hr?.commercialDetails, wide: true },
        { label: "Consultation", value: hr?.consultationStatus },
        { label: "Proposal / agreement", value: hr?.proposalAgreementStatus },
        { label: "Follow-up status", value: hr?.followUpStatus },
        { label: "Conversion", value: hr?.conversionStatus },
      ]}
      tools={({ row }) => tools(row)}
      fields={(p) => <HrServiceFields {...p} suggestions={suggestions} />}
    />
  )
}
