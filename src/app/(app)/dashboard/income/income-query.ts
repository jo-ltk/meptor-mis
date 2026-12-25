/** Income records sent to the page at a time; "Show more" asks for the next ones (`?show=`). */
export const INCOME_PAGE = 30

export const INCOME_SORTS = [
  { value: "", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
  { value: "highest", label: "Highest amount" },
  { value: "lowest", label: "Lowest amount" },
]
export type IncomeQuery = { search: string; status: string; type: string; sort: string; show: number }
