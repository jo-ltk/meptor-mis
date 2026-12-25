/** A file dropped on one page and read by the next one. Kept in memory for that one step: a file cannot travel in an address. */
type Goal = "candidate" | "import"
let waiting: { goal: Goal; file: File } | null = null

export const handOver = (goal: Goal, file: File) => void (waiting = { goal, file })
export function takeOver(goal: Goal): File | null {
  if (waiting?.goal !== goal) return null
  const { file } = waiting
  waiting = null
  return file
}
