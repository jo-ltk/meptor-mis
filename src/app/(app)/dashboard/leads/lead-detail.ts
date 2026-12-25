import { queryOptions } from "@tanstack/react-query"
import type { LeadType } from "@/lib/domain"
import type { LeadRow, LeadStage } from "@/lib/recruitment/lead-view"
import { getLeadDetail } from "../leads-actions"

export type LeadDetail = Extract<Awaited<ReturnType<typeof getLeadDetail>>, { ok: true }>["data"]

/** One record, under the cache key that the CV sharing panel and every save already keep up to date. Null = no such record. */
export const leadDetailQuery = (id: string, type: LeadType) =>
  queryOptions({
    queryKey: ["lead-detail", id] as const,
    queryFn: async (): Promise<LeadDetail | null> => {
      const r = await getLeadDetail(id)
      if (r.ok) return r.data.lead.leadType === type ? r.data : null
      if (/could not be found/i.test(r.error)) return null
      throw new Error(r.error)
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  })

/** The shared part of a list row as just read, so the list shows a save before the page itself has been read again. */
export function rowOfDetail({ lead }: LeadDetail, stages: LeadStage[]): LeadRow {
  return {
    id: lead.id,
    externalId: lead.externalId,
    name: lead.name,
    phone: lead.phone,
    location: lead.location,
    assignedTo: lead.assignedTo,
    enquiryDate: lead.enquiryDate,
    stageId: lead.stageId,
    stage: lead.stage ?? "?",
    stageCategory: stages.find((x) => x.id === lead.stageId)?.category ?? "open",
    nextFollowUp: lead.nextFollowUp,
    version: lead.version,
  }
}
