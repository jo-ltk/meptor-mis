/** What a Business Development save says when it is done, by the `saved` key of the address it returns. */
export const SAVED: Record<string, string> = {
  created: "Saved. The record was created.",
  updated: "Changes saved and recorded in the history.",
  unchanged: "No changes to save.",
  followup: "Follow-up recorded.",
  reopened: "Enquiry reopened.",
  status: "Work status saved.",
  note: "Progress note added.",
  sent: "Quotation marked as sent.",
  rejected: "Quotation rejected.",
  expired: "Quotation marked as expired.",
  recorded: "Payment recorded.",
  allocated: "Payment allocated.",
  reversed: "Payment reversed. A correcting entry was recorded.",
  added: "Setting added.",
  archived: "Record archived. It no longer appears in lists, totals or reports.",
}

/**
 * The message to show when a save returns to the very page it was made on, or null when the page has to be opened.
 *
 * Such an address differs only in `?saved=…`. The save's own answer already carries this page freshly drawn (every action revalidates),
 * so opening it once more only loaded everything a second time before the user was told that the save had worked. A page with filters or a
 * cursor in its address, or a return address that carries more than the message (a duplicate notice), is still opened.
 */
export function savedOnThisPage(redirectTo: string, here: { pathname: string; search: string; origin: string }): string | null {
  const to = new URL(redirectTo, here.origin)
  if (to.origin !== here.origin || to.pathname !== here.pathname || here.search) return null
  const keys = [...to.searchParams.keys()]
  return keys.length === 1 && keys[0] === "saved" ? (SAVED[to.searchParams.get("saved")!] ?? null) : null
}
