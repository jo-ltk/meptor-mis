import { today } from "@/lib/dates"

/** Shared (non-client) vacancy form values: the server page builds the empty
 * initial value, so this must not live in the "use client" form module —
 * calling a client function from the server crashes the page render. */
export type VacancyFormValues = {
  id?: string
  /** updatedAt of the copy being edited: the server refuses the save when somebody changed the vacancy meanwhile. */
  version?: string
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

/** Only the form's own fields of a listed vacancy. */
export const editValues = ({
  id,
  employerLeadId,
  title,
  positions,
  location,
  status,
  requirements,
  openedDate,
  closedDate,
  updatedAt,
}: VacancyFormValues & { updatedAt?: string }): VacancyFormValues => ({
  id,
  version: updatedAt,
  employerLeadId,
  title,
  positions,
  location,
  status,
  requirements,
  openedDate,
  closedDate,
})

/** The note under Positions, for the number in the box right now; null when there is nothing to check. */
export const positionsWarning = (positions: number) =>
  positions > 1000 ? "That is a very large number of positions. Check it before saving." : null
