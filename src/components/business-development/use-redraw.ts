import { useCallback } from "react"
import { useRecordsChanged } from "@/lib/query/records-changed"
import { useRedrawAfterSave } from "@/lib/page-drawn"

/** After a save: the bell, and this page if the save's own answer does not draw it (page-drawn.ts). */
export function useRedraw() {
  const redraw = useRedrawAfterSave()
  const recordsChanged = useRecordsChanged(["notifications"])
  return useCallback(() => {
    recordsChanged()
    redraw()
  }, [redraw, recordsChanged])
}
