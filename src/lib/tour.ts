import { MY_DAY_PATH } from "@/lib/nav"

/** One stop of the guided tour. `target`: the first of these that is on screen; without one the stop is left out. */
export type TourStep = { target: string[]; title: string; text: string }

export const TOUR_STEPS: TourStep[] = [
  {
    target: ['[data-slot="sidebar-inner"] [data-sidebar="menu"]', '[aria-label="Open navigation"]'],
    title: "Your pages are here",
    text: "Open any part of your work from this menu. A red number means something is waiting for you.",
  },
  {
    target: ['[data-tour="next"]'],
    title: "Start here every day",
    text: "This is the most urgent thing to do now. Press its button and it takes you there.",
  },
  {
    target: ['[aria-label="Create new"]'],
    title: "Add something new",
    text: "One button for everything you can add: a candidate, a vacancy, an enquiry, an invoice or a payment.",
  },
  {
    target: ['[aria-label="Search and quick actions"]'],
    title: "Find anyone fast",
    text: "Type a name, a phone number or a company. It finds pages too.",
  },
  {
    target: ['header [aria-label^="Notifications"]'],
    title: "What is new",
    text: "Calls that are due and other news come here.",
  },
  {
    target: ['[aria-label="Account menu"]'],
    title: "See this again",
    text: "Your account is here. Press Show me around whenever you want this tour again.",
  },
]

/** The pages people start on: the only ones that offer the tour by themselves. */
export const offersTour = (pathname: string) => pathname === "/dashboard" || pathname === MY_DAY_PATH

const keyOf = (email: string) => `meptor-mis:tour:${email.toLowerCase()}`
const listeners = new Set<() => void>()
const starters = new Set<() => void>()

/** Seen or skipped by this person in this browser. A browser that keeps nothing is not asked again and again: counts as seen. */
export function tourSeen(email: string): boolean {
  try {
    return window.localStorage.getItem(keyOf(email)) !== null
  } catch {
    return true
  }
}
export function rememberTour(email: string) {
  try {
    window.localStorage.setItem(keyOf(email), "seen")
  } catch {}
  for (const l of listeners) l()
}
export function onTourSeen(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** "Show me around" in the account menus. */
export function startTour() {
  for (const start of starters) start()
}
export function onTourStart(start: () => void) {
  starters.add(start)
  return () => void starters.delete(start)
}

export type Box = { x: number; y: number; w: number; h: number }
/** The room around the target, kept inside the window. */
export function holeFor(r: { left: number; top: number; width: number; height: number }, width: number, height: number, room = 6): Box {
  const x = Math.max(r.left - room, 4)
  const y = Math.max(r.top - room, 4)
  return { x, y, w: Math.min(r.left + r.width + room, width - 4) - x, h: Math.min(r.top + r.height + room, height - 4) - y }
}
/** Everything but the hole, for clip-path. */
export function veilPath({ x, y, w, h }: Box, width: number, height: number, radius = 18): string {
  const r = Math.min(radius, w / 2, h / 2)
  return `path(evenodd, "M0 0H${width}V${height}H0Z M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${-(w - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${-r}v${-(h - 2 * r)}a${r} ${r} 0 0 1 ${r} ${-r}Z")`
}
/** Where the text goes: beside a tall target (the menu), else below it, else above it; always inside the window. */
export function cardAt(hole: Box, card: { w: number; h: number }, width: number, height: number, gap = 44): { left: number; top: number } {
  const clamp = (n: number, size: number, max: number) => Math.min(Math.max(n, 12), Math.max(max - size - 12, 12))
  const below = hole.y + hole.h + gap
  if (hole.h > height / 3 && hole.x + hole.w + 16 + card.w < width) return { left: hole.x + hole.w + 16, top: clamp(hole.y + 24, card.h, height) }
  const left = clamp(hole.x + hole.w / 2 - card.w / 2, card.w, width)
  return { left, top: below + card.h + 12 <= height ? below : clamp(hole.y - gap - card.h, card.h, height) }
}
