import { revalidatePath } from "next/cache"

/** Pages whose figures and lists are counted from many records at once: every save that adds, changes or removes a record touches them. */
export const FIGURE_PATHS = [
  "/dashboard",
  "/dashboard/business-development",
  "/dashboard/follow-ups",
  "/dashboard/my-day",
  "/dashboard/weekly",
  "/dashboard/monthly",
  "/dashboard/reports",
] as const

/** Server actions only: the saved record's own pages, then the shared figures. */
export function revalidateFigures(...paths: string[]) {
  for (const path of new Set([...paths, ...FIGURE_PATHS])) revalidatePath(path)
}
