/**
 * How tall a scrolling list may be so that, before it is scrolled, it ends below a whole row: the last row bottom that still fits in
 * `room`. All values in px from the top of the list; `room` itself when not even one row fits.
 */
export function wholeRowsHeight(rowBottoms: readonly number[], room: number): number {
  const fitting = rowBottoms.filter((bottom) => bottom <= room)
  return fitting.length ? Math.max(...fitting) : room
}
