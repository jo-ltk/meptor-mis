/** What a file being dragged over the import page is. Browser-safe: the server still checks every file (`parse.ts`). */

export type DragVerdict = { ok: true } | { ok: false; title: string; hint: string }

const ONLY = "Only Excel (.xlsx) or CSV files work here."
const MANY: DragVerdict = { ok: false, title: "One file at a time", hint: "Please drag just one Excel or CSV file." }

/**
 * Types that may be a good file. While dragging, the browser tells the type but not the name, and an empty type means it
 * does not know. Windows calls a CSV "vnd.ms-excel", the same as an old .xls, so that one is only settled on the drop.
 */
const MAYBE = new Set([
  "",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "application/octet-stream",
  "application/zip",
  "application/csv",
  "text/csv",
  "text/comma-separated-values",
  "text/plain",
])

function nameOfType(type: string) {
  if (type.startsWith("image/")) return "a picture"
  if (type.startsWith("video/")) return "a video"
  if (type.startsWith("audio/")) return "a sound file"
  if (type === "application/pdf") return "a PDF"
  if (type.includes("wordprocessingml") || type === "application/msword") return "a Word file"
  if (type.includes("presentationml") || type === "application/vnd.ms-powerpoint") return "a PowerPoint file"
  if (type.includes("macroenabled")) return "an Excel file with macros"
  return null
}

/** While dragging: from the types only. No types at all (some browsers hide them) counts as fine. */
export function checkDrag(types: string[]): DragVerdict {
  if (types.length > 1) return MANY
  const type = (types[0] ?? "").toLowerCase()
  if (MAYBE.has(type)) return { ok: true }
  const what = nameOfType(type)
  return { ok: false, title: "This file will not work", hint: what ? `This looks like ${what}. ${ONLY}` : ONLY }
}

/** After the drop: from the names, which are known by now. */
export function checkDrop(names: string[]): DragVerdict {
  if (names.length > 1) return MANY
  if (/\.(xlsx|csv)$/i.test(names[0] ?? "")) return { ok: true }
  const hint = /\.(xls|xlsm|xlsb)$/i.test(names[0] ?? "")
    ? "This is an older or macro Excel file. In Excel choose File → Save As → Excel Workbook (.xlsx), then drop that one."
    : ONLY
  return { ok: false, title: "This file will not work", hint }
}
