/** The record to show: the copy being edited while it is the open one, else the latest one read. */
export function heldDetail<T extends { lead: { id: string } }>(held: T | null, latest: T | null, openId: string | undefined): T | null {
  return held && held.lead.id === openId ? held : latest
}
