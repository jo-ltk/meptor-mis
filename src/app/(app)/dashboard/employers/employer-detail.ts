import { queryOptions } from "@tanstack/react-query"
import { getEmployerRecruitment } from "../recruitment-actions"

export type EmployerRecruitment = Extract<Awaited<ReturnType<typeof getEmployerRecruitment>>, { ok: true }>["data"]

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
