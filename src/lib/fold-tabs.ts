/** At most five tabs in sight, always with the open one. The rest go behind the "⋯" beside them. */
export function foldTabs<T>(tabs: T[], isOpen: (tab: T) => boolean): { shown: T[]; rest: T[] } {
  const open = tabs.findIndex(isOpen)
  const shown = open < 5 ? tabs.slice(0, 5) : [...tabs.slice(0, 4), tabs[open]]
  return { shown, rest: tabs.filter((x) => !shown.includes(x)) }
}
