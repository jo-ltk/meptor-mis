/** A value that Drop-to-Fill wrote. It counts only while the field still holds it: once staff change it, it is theirs. */
export type FillMark = { value: string; check: boolean }
export type FillMarks = Record<string, FillMark>

/** undefined: typed by staff, or empty. */
export function markOf(marks: FillMarks, name: string, value: string | undefined): "check" | "filled" | undefined {
  const mark = marks[name]
  if (!mark?.value || mark.value !== value?.trim()) return undefined
  return mark.check ? "check" : "filled"
}

export function FillTag({ mark }: { mark: "check" | "filled" }) {
  return mark === "check" ? (
    <span className="shrink-0 rounded-full bg-warning-soft px-2 text-caption font-medium text-warning">Please check</span>
  ) : (
    <span className="shrink-0 text-caption text-primary">Filled in</span>
  )
}
