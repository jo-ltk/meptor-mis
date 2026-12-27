/** At most `most` tabs in sight, always with the open one. The rest go behind the "⋯" beside them. */
export function foldTabs<T>(tabs: T[], isOpen: (tab: T) => boolean, most = 5): { shown: T[]; rest: T[] } {
  const open = tabs.findIndex(isOpen)
  const shown = open < most ? tabs.slice(0, most) : [...tabs.slice(0, most - 1), tabs[open]]
  return { shown, rest: tabs.filter((x) => !shown.includes(x)) }
}

/** The tabs of a list page: five on a small screen, eight on a wide one, where there is room for them. */
export function foldTabsByWidth<T>(tabs: T[], isOpen: (tab: T) => boolean) {
  const small = foldTabs(tabs, isOpen)
  const wide = foldTabs(tabs, isOpen, 8)
  return {
    shown: wide.shown.map((tab) => ({ tab, className: small.rest.includes(tab) ? "max-xl:hidden" : undefined })),
    menus: [
      { rest: small.rest, className: "xl:hidden" },
      { rest: wide.rest, className: "max-xl:hidden" },
    ],
  }
}
