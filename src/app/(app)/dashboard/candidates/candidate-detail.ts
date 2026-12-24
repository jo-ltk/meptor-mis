import { queryOptions } from "@tanstack/react-query"
import type { CandidateRow, CandidateStage } from "@/lib/recruitment/candidate-view"
import { getLeadDetail } from "../leads-actions"

export type CandidateDetail = Extract<Awaited<ReturnType<typeof getLeadDetail>>, { ok: true }>["data"]

/** One candidate, under the cache key that the CV sharing panel and every save already keep up to date. Null = no such candidate. */
export const candidateDetailQuery = (id: string) =>
  queryOptions({
    queryKey: ["lead-detail", id] as const,
    queryFn: async (): Promise<CandidateDetail | null> => {
      const r = await getLeadDetail(id)
      if (r.ok) return r.data.lead.leadType === "candidate" ? r.data : null
      if (/could not be found/i.test(r.error)) return null
      throw new Error(r.error)
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  })

/** The list row of a candidate as just read, so the list shows a save before the page itself has been read again. */
export function rowOfDetail({ lead }: CandidateDetail, stages: CandidateStage[]): CandidateRow {
  return {
    id: lead.id,
    externalId: lead.externalId,
    name: lead.name,
    phone: lead.phone,
    jobRole: lead.jobRole,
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
