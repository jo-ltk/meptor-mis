/** Income records sent to the page at a time; "Show more" asks for the next ones (`?show=`). */
export const INCOME_PAGE = 30

export const INCOME_SORTS = [
  { value: "", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "highest", label: "Highest amount" },
  { value: "lowest", label: "Lowest amount" },
]
export type IncomeQuery = { search: string; status: string; type: string; sort: string; show: number }

/** A Business Development payment in the combined list. A reversal is its own line with a negative amount, as the totals count it. */
export type BdRow = {
  id: string
  companyId: string
  company: string
  date: string
  amount: number
  currency: string
  method: string | null
  reference: string | null
  reversal: boolean
}

/** The order of the combined list, the same as the order each half is read in. */
export function listOrder(sort: string) {
  const byAmount = sort === "highest" || sort === "lowest"
  const direction = sort === "oldest" || sort === "lowest" ? 1 : -1
  type Line = { id: string; date: string; amount: number }
  return (a: Line, b: Line) => {
    const [x, y] = byAmount ? [a.amount, b.amount] : [a.date, b.date]
    return x === y ? (a.id < b.id ? 1 : -1) : (x < y ? -1 : 1) * direction
  }
}
