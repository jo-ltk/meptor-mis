/**
 * What to do after a key action, for example "Candidate added. Don't forget to set a follow-up." The one card that shows it is
 * components/next-step-tip.tsx. One at a time: a new tip replaces the one before.
 */
export type Tip = {
  flow: "import" | "candidate" | "shared" | "interview" | "quotation" | "invoice" | "payment"
  done: string
  next: string
  action: { label: string; href: string }
  /** The record it is about: once the step is done some other way, the tip goes. */
  about?: string
}

let tip: Tip | null = null
let user = ""
const listeners = new Set<() => void>()
const set = (next: Tip | null) => {
  tip = next
  for (const l of listeners) l()
}
const offKey = (flow: Tip["flow"]) => `meptor-mis:tip-off:${user}:${flow}`

export const currentTip = () => tip
export function onTip(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
/** Whose tips these are. They end with that person's session. */
export function tipsFor(email: string) {
  user = email.toLowerCase()
  return () => set(null)
}

/** Call it after the server has saved. False when this person does not want this tip, or is already where it leads: say "saved" as usual. */
export function showTip(next: Tip): boolean {
  let off = next.action.href === window.location.pathname
  try {
    off ||= window.localStorage.getItem(offKey(next.flow)) === "true"
  } catch {}
  set(off ? null : next)
  return !off
}
export function closeTip(about?: string) {
  if (tip && (about === undefined || tip.about === about)) set(null)
}
/** Opening the page a tip leads to in some other way is the same step. */
export function arrivedAt(pathname: string) {
  if (tip?.action.href === pathname) set(null)
}
export function neverAgain() {
  if (!tip) return
  try {
    window.localStorage.setItem(offKey(tip.flow), "true")
  } catch {}
  set(null)
}

export const candidateLink = (id: string, open: string) => `/dashboard/candidates?${new URLSearchParams({ scope: "all", lead: id, open })}`

/** The tip that belongs to a Business Development save, by the address the save returns. */
export function tipAfterSave(path: string, saved: string | null): Tip | null {
  const invoice = /^\/dashboard\/invoices\/([0-9a-f-]{36})$/.exec(path)?.[1]
  if (invoice && saved === "created")
    return {
      flow: "invoice",
      done: "Invoice created",
      next: "Record the payment when money arrives.",
      action: { label: "Record payment", href: `${path}?open=payment` },
      about: invoice,
    }
  if (path === "/dashboard/payments" && saved === "recorded")
    return {
      flow: "payment",
      done: "Payment recorded",
      next: "See your updated money goal.",
      action: { label: "See dashboard", href: "/dashboard" },
    }
  return null
}
