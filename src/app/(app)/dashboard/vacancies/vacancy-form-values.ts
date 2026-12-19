import { today } from "@/lib/dates"

/** Shared (non-client) vacancy form values: the server page builds the empty
 * initial value, so this must not live in the "use client" form module —
 * calling a client function from the server crashes the page render. */
export type VacancyFormValues = {
  id?: string
  employerLeadId: string
  title: string
  positions: number
  location: string
  status: string
  requirements: string
  openedDate: string
  closedDate: string
}

export const emptyVacancy = (employerLeadId = ""): VacancyFormValues => ({
  employerLeadId,
  title: "",
  positions: 1,
  location: "",
  status: "open",
  requirements: "",
  openedDate: today(),
  closedDate: "",
})
