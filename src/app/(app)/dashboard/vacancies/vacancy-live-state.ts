import type { VacancyView } from "@/lib/recruitment/vacancy-view"

/** What the vacancy list shows between a save and the refreshed page: the server's rows with the saved changes on top. */
export type VacancySummary = {
  id: string
  employerLeadId: string
  employerName: string
  title: string
  positions: number
  location: string
  status: string
  requirements: string
  openedDate: string
  closedDate: string
  updatedAt?: string
}

/** The vacancies the page does not send one by one, already counted. */
export type VacancyRest = { open: number; positions: number; views: Record<VacancyView, number> }
export const NO_REST: VacancyRest = { open: 0, positions: 0, views: { open: 0, needs: 0, closed: 0, all: 0 } }

export const mergeVacancies = (server: readonly VacancySummary[], changes: readonly VacancySummary[]): VacancySummary[] => [
  ...changes.filter((c) => !server.some((v) => v.id === c.id)),
  ...server.map((v) => changes.find((c) => c.id === v.id) ?? v),
]

export const openFigures = (list: readonly Pick<VacancySummary, "status" | "positions">[]) => {
  const open = list.filter((v) => v.status === "open")
  return { open: open.length, positions: open.reduce((n, v) => n + v.positions, 0) }
}

const COMPARED = ["employerLeadId", "title", "positions", "location", "status", "requirements", "openedDate", "closedDate"] as const
const same = (a: VacancySummary, b: VacancySummary) => COMPARED.every((k) => String(a[k]).trim() === String(b[k]).trim())

/** Changes the server's rows do not show yet. Pages rendered before the save keep the change on screen. */
export const unconfirmedChanges = (server: readonly VacancySummary[], changes: readonly VacancySummary[]) =>
  changes.filter((c) => !server.some((v) => v.id === c.id && same(v, c)))

/** An employer record's own copy of its vacancies, without the one just deleted. */
export const withoutVacancy = <V extends { id: string }, D extends { vacancies: V[] }>(data: D, id: string): D => ({
  ...data,
  vacancies: data.vacancies.filter((v) => v.id !== id),
})

/** An employer record's own copy of its vacancies, with one status changed. */
export const withVacancyStatus = <V extends { id: string; status: string; closedDate: string | null }, D extends { vacancies: V[] }>(
  data: D,
  id: string,
  status: "open" | "closed",
  day: string,
): D => ({ ...data, vacancies: data.vacancies.map((v) => (v.id === id ? { ...v, status, closedDate: status === "closed" ? day : null } : v)) })
