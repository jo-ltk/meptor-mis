/** Making a formatter takes about a hundred times longer than using one, and a page shows hundreds of amounts and dates: each kind is made once. */
const kept = new Map<string, unknown>()
function keep<T>(key: string, make: () => T): T {
  if (!kept.has(key)) kept.set(key, make())
  return kept.get(key) as T
}

/** Indian digit grouping, like every number in the app. Throws for an unknown currency. */
export const numberFormat = (options: Intl.NumberFormatOptions = {}) =>
  keep(`n${JSON.stringify(options)}`, () => new Intl.NumberFormat("en-IN", options))

/** Throws for an unknown time zone. */
export const dateFormat = (locale: "en-IN" | "en-CA", options: Intl.DateTimeFormatOptions) =>
  keep(locale + JSON.stringify(options), () => new Intl.DateTimeFormat(locale, options))
