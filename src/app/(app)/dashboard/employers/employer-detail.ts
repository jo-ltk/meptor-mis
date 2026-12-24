import { queryOptions } from "@tanstack/react-query"
import { industryOf, type EmployerRow, type EmployerStage } from "@/lib/recruitment/employer-view"
import { getLeadDetail } from "../leads-actions"
import { getEmployerRecruitment } from "../recruitment-actions"

export type EmployerDetail = Extract<Awaited<ReturnType<typeof getLeadDetail>>, { ok: true }>["data"]
export type EmployerRecruitment = Extract<Awaited<ReturnType<typeof getEmployerRecruitment>>, { ok: true }>["data"]

/** One employer, under the cache key that every save already keeps up to date. Null = no such employer. */
export const employerDetailQuery = (id: string) =>
  queryOptions({
    queryKey: ["lead-detail", id] as const,
    queryFn: async (): Promise<EmployerDetail | null> => {
      const r = await getLeadDetail(id)
      if (r.ok) return r.data.lead.leadType === "employer" ? r.data : null
      if (/could not be found/i.test(r.error)) return null
      throw new Error(r.error)
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  })

/** The employer's vacancies and the CVs shared with it. */
export const employerRecruitmentQuery = (id: string) =>
  queryOptions({
    queryKey: ["employer-recruitment", id] as const,
    queryFn: async (): Promise<EmployerRecruitment> => {
      const r = await getEmployerRecruitment(id)
      if (r.ok) return r.data
      throw new Error(r.error)
    },
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  })

/**
 * The list row of an employer as just read, so the list shows a save before the page itself has been read again. What it is
 * hiring for is not part of the record: it comes from the row already on screen.
 */
export function rowOfDetail({ lead }: EmployerDetail, stages: EmployerStage[], known?: EmployerRow): EmployerRow {
  return {
    id: lead.id,
    externalId: lead.externalId,
    name: lead.name,
    contactPerson: lead.contactPerson,
    phone: lead.phone,
    email: lead.email,
    location: lead.location,
    industry: industryOf(lead.extra),
    assignedTo: lead.assignedTo,
    enquiryDate: lead.enquiryDate,
    positionsRequired: lead.positionsRequired,
    openVacancies: known?.openVacancies ?? 0,
    openPositions: known?.openPositions ?? 0,
    topVacancy: known?.topVacancy ?? null,
    stageId: lead.stageId,
    stage: lead.stage ?? "?",
    stageCategory: stages.find((x) => x.id === lead.stageId)?.category ?? "open",
    nextFollowUp: lead.nextFollowUp,
    version: lead.version,
  }
}
