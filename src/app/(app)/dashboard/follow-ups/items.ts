import type { followUpsOverview } from "@/lib/business-development/service"
import { LEAD_PATH } from "@/lib/assistant/links"
import { LEAD_TYPE_LABEL, PLATFORM_LABEL } from "@/lib/domain"
import { bdFollowUpKey, leadFollowUpKey } from "@/lib/follow-up-figures"
import type { RLead } from "@/lib/reporting/engine"
import type { FollowUpItem } from "./day-list"

export type BdTask = NonNullable<Awaited<ReturnType<typeof followUpsOverview>>["dueList"]>["rows"][number]

export const byFollowUpDate = (a: RLead, b: RLead) =>
  a.nextFollowUp! < b.nextFollowUp! ? -1 : a.nextFollowUp! > b.nextFollowUp! ? 1 : a.id < b.id ? -1 : 1

/** The rows of the call lists (Follow-ups, My day): one shape for a recruitment lead and a Business Development task. */
export const leadItem = (l: RLead, stage: { label: string; category?: string | null } | undefined, canComplete: boolean): FollowUpItem => ({
  key: leadFollowUpKey(l.id, l.nextFollowUp!),
  date: l.nextFollowUp!,
  name: l.name,
  phone: l.phone,
  href: `${LEAD_PATH[l.type]}?scope=all&lead=${l.id}`,
  about: [LEAD_TYPE_LABEL[l.type], l.jobRole, l.sourceName ?? PLATFORM_LABEL[l.platform]].filter(Boolean).join(" · "),
  stage: { label: stage?.label ?? "?", category: stage?.category },
  owner: l.assignedTo,
  target: canComplete && { kind: "lead", id: l.id, date: l.nextFollowUp! },
})

export const bdItem = ({ task, enquiry, company, assignee }: BdTask, canComplete: boolean): FollowUpItem => ({
  key: bdFollowUpKey(task.id),
  date: task.scheduledDate,
  name: company.name,
  phone: company.phone,
  href: `/dashboard/enquiries/${enquiry.id}`,
  about: task.nextAction || "No next action written",
  status: enquiry.status,
  owner: assignee,
  target: canComplete && { kind: "bd", enquiryId: enquiry.id, taskId: task.id, date: task.scheduledDate },
})
