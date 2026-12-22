/**
 * Reads a question about figures: which numbers are asked for, for which dates, split how. Pure: no database, no AI model.
 *
 * One question often asks for several figures ("candidates and employers in total and today, quotes sent and accepted"). One lookup plan
 * can only hold one of them, and the model then said the rest was "not available". Here every asked figure is found, and a question is
 * taken only when nothing in it is left unexplained: a name, a place, a stage or a "how do I…" leaves words over and goes the usual way.
 */
import { addDays, monthRange, type Range } from "@/lib/dates"
import type { LeadType, Platform } from "@/lib/domain"
import type { Preset } from "@/lib/period"
import { datesInQuestion } from "./date-range"
import { questionKind } from "./knowledge"

export type FigureMetric =
  | LeadType
  | "leads"
  | "joined"
  | "placements"
  | "conversion"
  | "income"
  | "invoiced"
  | "outstanding"
  | "target"
  | "ad_spend"
  | "followups"
  | "followups_overdue"
  | "followups_due"
  | "followups_completed"
  | "vacancies"
  | "vacancies_open"
  | "vacancies_closed"
  | "companies"
  | "bd_enquiries"
  | "quotes"
  | "quotes_created"
  | "quotes_sent"
  | "quotes_accepted"
  | "quotes_rejected"
  | "quotes_expired"
  | "quotes_draft"
  | "quotes_awaiting"
  | "quotes_value"
  | "work_orders"
  | "invoices"
  | "invoices_unpaid"
  | "invoices_overdue"
  | "payments"
  | "bd_outstanding"

export type FigureScope =
  | { kind: "total"; weak?: boolean }
  | { kind: "today" | "yesterday" | "last_quarter" | "last_year" | "next_7_days" }
  | { kind: "preset"; preset: Preset }
  | { kind: "days"; days: number }
  | { kind: "range"; range: Range }

export type AskedFigure = {
  metric: FigureMetric
  leadType?: LeadType
  /** Given as well because the word covers it ("enquiries", "money received"); left out without a word where it is not available. */
  extra?: boolean
}
export type FigureGroup = { asked: AskedFigure[]; scopes: FigureScope[] }
export type FigureQuestion = {
  groups: FigureGroup[]
  /** One source only ("from Google"). */
  platform?: Platform
  /** Figures per source as well. */
  byPlatform: boolean
  /** "Weekly MIS", "dashboard summary": the headline figures, not a list of asked ones. */
  overview: boolean
}

const LEAD_WORDS: [LeadType, string][] = [
  ["candidate", "(?:cand[a-z]*d?ates?|job ?seekers?|applicants?)"],
  ["employer", "(?:emplo(?:yers?|yrs?|ers?))(?:\\s+compan(?:y|ies))?"],
  ["hr_service", "(?:other\\s+)?(?:hr|human resources?)(?:\\s+services?)?"],
]
const ENQ = "(?:en|in)qui?r(?:y|ies|ys|es)"
const LEAD_NOUN = `(?:leads?|${ENQ}|records?)`
const QUOTE = /\bquot(?:ations?|aions?|es?|s)\b/
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
const MONTH = "(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)"

/** Words that change nothing about which figure is meant. Anything else left over makes the question something other than a plain figure. */
const FILLER = new Set(
  (
    "please kindly pls hi hello hey can could would will you u i we us me my our ours the a an of in on for from to at by with within is are was were be been being " +
    "do did does have has had get got gotten receive received recieved came come there it its this that these those what whats what's which " +
    "tell show give see know check display view want need like let say exactly number numbers no count counts counted value values figure figures amount amounts much many " +
    "and also only just all each every both respectively as per dated marked recorded registered entered added saved created issued raised made system app application " +
    "software mis meptor page screen dashboard report reports database data now current currently latest business organisation organization org " +
    "period day days date dates between week month quarter year far so compare compared comparison recruitment type types wise split breakdown " +
    "status any not yet same again about then well updated live actual real exact correct right moment generated achieved done new"
  ).split(" "),
)

const COUNTING = /\b(how many|hw many|how much|number of|no of|count|total|totals|sum|overall|altogether)\b/
const LISTING = /\b(list|show|find|which|who|display|view|details?)\b/
const OWN = /\b(our|my|we|current|currently|now|latest)\b/
const HEADLINE = /\b(kpis?|overview|summary|summari[sz]e|figures|numbers|stats|statistics|performance|dashboard|report|mis)\b/

type Piece = { asked: AskedFigure[]; scopes: FigureScope[]; left: string[] }

/** Lead, follow-up … whose adjectives may follow in the next part of the sentence ("vacancies open and closed"). */
type Entity = "quotes" | "vacancies" | "followups" | "other" | null

function scopesOf(text: string, dated: readonly Range[]): { rest: string; scopes: FigureScope[] } {
  const scopes: FigureScope[] = []
  let rest = text
  const take = (re: RegExp, make: (m: RegExpExecArray) => FigureScope | null) => {
    const m = re.exec(rest)
    if (!m) return
    const scope = make(m)
    if (scope) scopes.push(scope)
    rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`
  }
  const preset = (p: Preset) => () => ({ kind: "preset", preset: p }) as const
  for (let i = 0; i < 4; i++) take(/§(\d)/, (m) => ({ kind: "range", range: dated[Number(m[1])] }))
  take(/\b(?:as of|as on|till|until|up to|upto) (?:today|now|date)\b/, () => ({ kind: "total" }))
  take(/\b(?:last|previous) (?:financial |fiscal )?year(?:'s)?\b/, () => ({ kind: "last_year" }))
  take(/\b(?:(?:this |current )?(?:financial|fiscal) year(?: to date)?|this year(?:'s)?(?: to date)?|year to date|fytd|ytd|fy)\b/, preset("fytd"))
  take(/\b(?:last 12 months|past (?:12 months|year)|last twelve months)\b/, preset("last_12_months"))
  take(/\b(?:last|past|previous) (\d{1,3}) days\b/, (m) => (Number(m[1]) ? { kind: "days", days: Number(m[1]) } : null))
  take(/\b(?:next (?:7|seven) days|next week|coming week|coming days|upcoming)\b/, () => ({ kind: "next_7_days" }))
  take(/\b(?:last|previous) quarter(?:'s)?\b/, () => ({ kind: "last_quarter" }))
  take(/\b(?:this quarter(?:'s)?|current quarter|quarterly)\b/, preset("this_quarter"))
  take(/\b(?:last|previous) week(?:'s|ly)?\b/, preset("last_week"))
  take(/\b(?:this week(?:'s)?|current week|weekly)\b/, preset("this_week"))
  take(/\b(?:last|previous) month(?:'s|ly)?\b/, preset("last_month"))
  take(/\b(?:this month(?:'s)?|current month|monthly|mtd|month to date)\b/, preset("this_month"))
  take(/\byesterday(?:'s)?\b/, () => ({ kind: "yesterday" }))
  take(/\b(?:so far today|today's|todays|today)\b/, () => ({ kind: "today" }))
  take(/\b(?:in total|in all|overall|altogether|all[- ]time|ever|to date|so far|any date|all dates|grand total)\b/, () =>
    scopes.length ? null : { kind: "total" },
  )
  // "Total" in front of a figure is a way of counting; the dates named elsewhere still apply to it.
  take(/\btotals?\b/, () => (scopes.some((s) => s.kind === "total") ? null : { kind: "total", weak: true }))
  return { rest, scopes }
}

export function parseFigureQuestion(question: string, today: string): FigureQuestion | null {
  const read = readQuestion(question, today)
  if (!read || !read.complete) return null
  if (!read.groups.length || !read.answerable) return null
  return { groups: read.groups, platform: read.platform, byPlatform: read.byPlatform, overview: read.overview }
}

/** The question, read with the one before it: "what about today?" keeps the figures, "and employers?" keeps the dates. */
export function figureQuestion(question: string, previous: string | undefined, today: string): FigureQuestion | null {
  const before = previous ? parseFigureQuestion(previous, today) : null
  const opening = /^\s*(?:ok(?:ay)?,?\s+)?(?:and|what about|how about|also|same for)\b/i
  const follows = opening.test(question)
  let now = readQuestion(question, today)
  // "Quotes sent this month" → "and accepted?"
  if (before && follows && !now?.complete && QUOTE.test(previous!.toLowerCase())) now = readQuestion(question.replace(opening, "quotes "), today)
  if (!now || !now.complete) return null
  if (before && !now.groups.length && !now.overview && (now.looseScopes.length || now.platform || now.byPlatform))
    return {
      ...before,
      platform: now.platform ?? before.platform,
      byPlatform: now.byPlatform || before.byPlatform,
      groups: before.groups.map((g) => ({ ...g, scopes: now.looseScopes.length ? now.looseScopes : g.scopes })),
    }
  if (before && follows && now.groups.length && now.groups.every((g) => !g.scopes.length))
    return {
      groups: now.groups.map((g) => ({ ...g, scopes: before.groups.at(-1)!.scopes })),
      platform: now.platform ?? before.platform,
      byPlatform: now.byPlatform || before.byPlatform,
      overview: now.overview,
    }
  if (!now.groups.length || !now.answerable) return null
  return { groups: now.groups, platform: now.platform, byPlatform: now.byPlatform, overview: now.overview }
}

function readQuestion(question: string, today: string) {
  if (question.length > 400) return null
  let q = question.toLowerCase().replace(/[’`]/g, "'")
  const dated: Range[] = []
  for (let i = 0; i < 3; i++) {
    const d = datesInQuestion(q, today)
    if (!d) break
    dated.push({ from: d.from, to: d.to })
    q = q.replace(d.text, ` §${dated.length - 1} `)
  }
  q = q.replace(new RegExp(`\\b(?:(?:in|for|of|during)\\s+${MONTH}(?:\\s+(\\d{4}))?|${MONTH}\\s+(\\d{4}))\\b`, "g"), (all, m1, y1, m2, y2) => {
    const month = MONTHS.indexOf(String(m1 ?? m2).slice(0, 3)) + 1
    let year = Number(y1 ?? y2 ?? today.slice(0, 4))
    const start = () => `${year}-${String(month).padStart(2, "0")}-01`
    if (!(y1 ?? y2) && start() > addDays(today, 31)) year--
    if (dated.length > 8) return all
    dated.push(monthRange(start()))
    return ` §${dated.length - 1} `
  })
  const counting = COUNTING.test(q)
  const listing = LISTING.test(q)
  const headline = HEADLINE.test(q) || /\bhow (?:are|were|did|is|was) (?:we|our|the|business)\b/.test(q)
  const hasQuotes = QUOTE.test(q)

  q = q
    .replace(/\b(?:spend|spent|spending)\s+on\s+(?:(google|meta|facebook)\s+)?(?:ads?|advertising|marketing)\b/g, "$1 ad spend")
    .replace(/\bhow (?:are|were) we doing\b|\bhow did we do\b|\bhow (?:is|was) (?:the |our )?business(?: doing| going)?\b/g, "our summary")

  // Sources apply to the whole question.
  const sources = new Set<Platform>()
  q = q.replace(/\b(?:(?:from|via|on|through|by)\s+)?(google|meta|facebook|instagram)(?:'s)?(?=\s|[,;?.!&/]|$)(?:\s+ads?\b(?!\s+(?:spend|spends|spent|spending|costs?|budget)))?/g, (_, s: string) => {
    sources.add(s === "google" ? "google" : "meta")
    return " "
  })
  let byPlatform = false
  q = q.replace(/\b(?:(?:by|per|each|every|across|in each)\s+)?(?:lead\s+)?(?:platforms?|sources?|channels?)(?:[- ]?wise)?(?:\s+(?:split|breakdown|performance))?\b/g, () => {
    byPlatform = true
    return " "
  })
  if (sources.size > 1) byPlatform = true
  const platform = sources.size === 1 ? [...sources][0] : undefined

  // "Can I know…" and "how is…" ask for the figure; any other "how" stays over and is a how-to question.
  q = q
    .replace(/\b(?:how|hw) (?:many|much)\b/g, " ")
    .replace(/^\s*(?:and\s+)?(?:what about|how about|same for)\b/, " ")
    .replace(/\bas well as\b|\balong with\b|\btogether with\b|\bversus\b|\bvs\.?(?=\s)|\bplus\b/g, ",")

  const pieces: Piece[] = []
  let last: Entity = null
  for (const part of q.split(/[,;:?.!&+/\n()|]+|\s-\s|\band\b|\bor\b/)) {
    if (!part.trim()) continue
    const { rest, scopes } = scopesOf(part, dated)
    const asked: AskedFigure[] = []
    let s = ` ${rest.replace(/\s+/g, " ").trim()} `
    const add = (metric: FigureMetric, leadType?: LeadType, extra = false) => {
      if (!asked.some((a) => a.metric === metric && a.leadType === leadType)) asked.push({ metric, ...(leadType ? { leadType } : {}), ...(extra ? { extra } : {}) })
    }
    const take = (pattern: string, on: (m: RegExpExecArray) => void) => {
      const re = new RegExp(`\\b${pattern}(?![\\w-])`)
      for (let m = re.exec(s), i = 0; m && i < 6; m = re.exec(s), i++) {
        s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`
        on(m)
      }
    }
    let entity: Entity = null
    let bd = false
    take("(?:bd|business development|b2b)", () => (bd = true))

    take("(?:(google|meta|facebook)\\s+)?(?:ads?|marketing|advertising)\\s+(?:spend|spends|spent|spending|costs?|budget)", () => {
      add("ad_spend")
      entity = "other"
    })
    take("(?:cost per lead|cpl|spent on ads|spend on ads|ad ?spend)", () => {
      add("ad_spend")
      entity = "other"
    })

    // Money of one lead type ("candidate income") is not a count of that lead type.
    for (const [type, words] of LEAD_WORDS) {
      take(`${words}\\s+(?:income\\s+)?targets?(?:\\s+(?:achievement|progress))?`, () => add("target", type))
      take(`${words}\\s+(?:income|revenue|collections?)(?:\\s+(?:collected|received))?`, () => add("income", type))
      take(`(?:income|revenue|collections?)\\s+from\\s+${words}`, () => add("income", type))
    }
    take("(?:(?:income|revenue|collection)\\s+)?targets?(?:\\s+(?:achievement|achieved|progress))?", () => add("target"))
    take("(?:achievements?|shortfall)", () => add("target"))

    take(`(?:candidates?\\s+|applicants?\\s+)?(?:(?:who|that|have|has|were|got|been|are)\\s+)*(?:joined|joinings?|placed|hired)(?:\\s+candidates?)?`, () => add("joined"))
    take("(?:employers?\\s+)?placements?", () => add("placements"))
    take("(?:overall\\s+)?conversions?(?:\\s+(?:rates?|percentage))?", () => add("conversion"))

    const followUp = "follow[- ]?ups?"
    if (new RegExp(`\\b${followUp}\\b`).test(s)) entity = "followups"
    if (entity === "followups" || (last === "followups" && !asked.length)) {
      const before = asked.length
      take("(?:completed|done|closed)", () => add("followups_completed"))
      take("(?:overdue|missed|late)", () => add("followups_overdue"))
      take("due", () => add("followups_due"))
      take("(?:pending|open)", () => {})
      if (asked.length > before) entity = "followups"
      take(followUp, () => {
        if (asked.length === before) add("followups")
      })
    }

    const vacancy = "(?:vacanc(?:y|ies|ys)|job openings?|openings?|(?:open )?positions?|jobs?)"
    if (new RegExp(`\\b${vacancy}\\b`).test(s)) entity = "vacancies"
    if (entity === "vacancies" || (last === "vacancies" && !asked.length)) {
      const before = asked.length
      take("(?:open positions?|open|active)", () => add("vacancies_open"))
      take("(?:closed|filled|fulfilled)", () => add("vacancies_closed"))
      if (asked.length > before) entity = "vacancies"
      take(vacancy, () => {
        if (asked.length === before) add("vacancies")
      })
    }

    const quotes = QUOTE.test(s)
    const activityOnly = !asked.length && !entity && hasQuotes && !/\b(invoice|payment|work order|compan|client|lead)|quir|cand|emplo/.test(s)
    if (quotes || last === "quotes" || activityOnly) {
      const before = asked.length
      const taken = quotes || last === "quotes" || activityOnly
      if (taken && (quotes || !/\b(invoice|payment|work order|bill|lead)|quir|cand[a-z]*d?ate|emplo/.test(s))) {
        take("(?:marked\\s+(?:as\\s+)?)?(?:sent|shared)(?:\\s+out)?", () => add("quotes_sent"))
        if (counting) take("send", () => add("quotes_sent"))
        if (quotes) take("issued", () => add("quotes_sent"))
        take("(?:marked\\s+(?:as\\s+)?)?(?:accepted|approved|won)", () => add("quotes_accepted"))
        take("(?:marked\\s+(?:as\\s+)?)?(?:rejected|declined|refused|lost)", () => add("quotes_rejected"))
        take("(?:marked\\s+(?:as\\s+)?)?expired", () => add("quotes_expired"))
        take("(?:in\\s+)?drafts?", () => add("quotes_draft"))
        take("(?:awaiting|waiting(?:\\s+for)?|pending)(?:\\s+(?:approval|acceptance|decision|response|reply))?", () => add("quotes_awaiting"))
        take("(?:created|made|raised|prepared)", () => add("quotes_created"))
        if (quotes) take("(?:value|worth|amounts?)", () => add("quotes_value"))
        if (asked.length > before) entity = "quotes"
      }
      if (quotes) {
        entity = "quotes"
        take("quot(?:ations?|aions?|es?|s)", () => {})
        if (asked.length === before) add("quotes")
        take("(?:clients?|compan(?:y|ies))", () => {})
      }
    }

    take("work ?orders?", () => {
      add("work_orders")
      entity = "other"
    })
    take("(?:unpaid|outstanding|pending)\\s+(?:invoices?|bills?)", () => add("invoices_unpaid"))
    take("overdue\\s+(?:invoices?|bills?)", () => add("invoices_overdue"))
    take("(?:invoices?|bills?)\\s+(?:(?:that\\s+)?(?:are|is)\\s+)?overdue", () => add("invoices_overdue"))
    take("(?:invoices?|bills?)\\s+(?:(?:that\\s+)?(?:are|is)\\s+)?(?:unpaid|outstanding|pending)", () => add("invoices_unpaid"))
    take("(?:income\\s+|revenue\\s+)?(?:outstanding|receivables?|dues|unpaid)(?:\\s+(?:income|amounts?|balance|payments?|money))?", () =>
      add(bd ? "bd_outstanding" : "outstanding"),
    )
    take("(?:pending|awaiting)\\s+(?:payments?|collections?|amounts?)", () => add(bd ? "bd_outstanding" : "outstanding"))
    take("(?:invoiced)(?:\\s+(?:income|amounts?|revenue))?", () => add("invoiced"))
    take("(?:invoices?|bills?)", () => add("invoices"))
    take("payments?(?:\\s+(?:received|collected|recorded))?", () => add("payments"))
    take("(?:incomes?|revenue|collections?|collected|earnings?|earned|money received)(?:\\s+(?:amounts?|collected|received|generated|earned))*", () =>
      add(bd ? "payments" : "income"),
    )

    take("money", () => {
      if (asked.length) return
      if (!bd) add("income")
      add("payments", undefined, !bd)
    })

    take(`(?:compan(?:y|ies)|clients?|corporate)\\s+${ENQ}`, () => add("bd_enquiries"))
    take(`${ENQ}\\s+(?:from|by|of)\\s+(?:compan(?:y|ies)|clients?)`, () => add("bd_enquiries"))
    for (const [type, words] of LEAD_WORDS) {
      take(`${LEAD_NOUN}\\s+(?:from|by|of)\\s+${words}`, () => add(type))
      take(`${words}(?:\\s+${LEAD_NOUN})?`, () => add(type))
    }
    take("(?:compan(?:y|ies)|clients?)", () => {
      if (!asked.length || bd) add("companies")
    })
    take(ENQ, () => {
      if (bd) return add("bd_enquiries")
      // "Enquiries" on its own is said for both kinds; each is given under its own name.
      if (!asked.some((a) => a.metric === "bd_enquiries")) {
        add("leads")
        add("bd_enquiries", undefined, true)
      }
    })
    take("leads?", () => add("leads"))
    if (asked.length && !entity) entity = "other"
    if (entity) last = entity

    take("(?:kpis?|overview|summary|summari[sz]e|figures|numbers|stats|statistics|performance)", () => {})
    const left = s.split(/\s+/).filter((w) => w && !FILLER.has(w.replace(/'s?$/, "")) && !FILLER.has(w))
    // "BD" with nothing it could belong to is a question about the whole module.
    if (bd && !asked.length) left.push("bd")
    pieces.push({ asked, scopes, left })
  }

  const left = pieces.flatMap((p) => p.left)
  const complete = left.length === 0

  // Dates belong to the figures before them; a figure after dates starts a new group.
  const groups: FigureGroup[] = []
  let current: FigureGroup = { asked: [], scopes: [] }
  for (const p of pieces) {
    if (p.asked.length && current.asked.length && current.scopes.length) {
      groups.push(current)
      current = { asked: [], scopes: [] }
    }
    current.asked.push(...p.asked)
    for (const s of p.scopes) if (!current.scopes.some((x) => JSON.stringify({ ...x, weak: 0 }) === JSON.stringify({ ...s, weak: 0 }))) current.scopes.push(s)
  }
  if (current.asked.length || current.scopes.length) groups.push(current)
  // A figure without dates takes those named before it, else those named after it.
  let carried: FigureScope[] = []
  for (const g of groups) {
    if (g.scopes.length) carried = g.scopes
    else g.scopes = carried
  }
  const closing = groups.at(-1)?.scopes.filter((s) => s.kind !== "total") ?? []
  if (groups.length > 1)
    for (const g of groups.slice(0, -1)) if (g.scopes.every((s) => s.kind === "total" && s.weak)) g.scopes = [...g.scopes, ...closing]

  const named = groups.filter((g) => g.asked.length)
  const looseScopes = named.length ? [] : groups.flatMap((g) => g.scopes)
  const metrics = named.flatMap((g) => g.asked)

  let overview = false
  if (!metrics.length && byPlatform && complete) {
    named.push({ asked: [{ metric: "leads" }, { metric: "conversion" }], scopes: looseScopes })
  } else if (!metrics.length && complete && headline && (looseScopes.length || /\b(kpis?|dashboard|overview|summary|figures|stats|statistics)\b/.test(q))) {
    overview = true
    named.push({
      asked: (
        [
          "candidate", "employer", "hr_service", "joined", "placements", "conversion", "income", "outstanding", "target",
          "followups", "vacancies_open", "bd_enquiries", "quotes",
        ] as const
      ).map((metric) => ({ metric })),
      scopes: looseScopes,
    })
  }

  return {
    complete,
    groups: named,
    looseScopes,
    platform,
    byPlatform,
    overview,
    answerable: (overview && !asksMeaning(q)) || (byPlatform && !overview) || isFigureRequest(question, q, metrics, { counting, listing, scoped: groups.some((g) => g.scopes.length > 0) }),
  }
}

/** "What is weekly MIS?" wants the explanation in the help guide, not this week's figures. */
const asksMeaning = (q: string) =>
  /^\s*(?:what(?:'s| is| are| does)|explain|meaning|define)\b/.test(q) && !/§|\b(?:this|last|previous|today|yesterday|our|my|total)\b/.test(q)

const LISTED = new Set<FigureMetric>([
  "candidate", "employer", "hr_service", "leads", "companies", "bd_enquiries", "quotes", "quotes_draft", "quotes_awaiting", "work_orders",
  "invoices", "invoices_unpaid", "invoices_overdue", "payments",
])

function isFigureRequest(question: string, q: string, metrics: readonly AskedFigure[], said: { counting: boolean; listing: boolean; scoped: boolean }) {
  if (!metrics.length) return false
  const kinds = new Set(metrics.map((m) => m.metric))
  const only = (...m: FigureMetric[]) => [...kinds].every((k) => m.includes(k))
  // Answered word for word from the invoices themselves already (assistant/retrieve.ts), with the invoices listed.
  if (only("bd_outstanding", "invoices_unpaid", "invoices_overdue")) return false
  // "How many joined?" has its own answer that names the stage rule.
  if (only("joined")) return false
  // "Show today's candidates" wants the records.
  if (said.listing && !said.counting && metrics.length === 1 && LISTED.has(metrics[0].metric)) return false
  if (/\bnew\b/.test(q) && !said.counting && !said.scoped) return false
  // "What is conversion rate?" asks for the meaning.
  const meaning = questionKind(question) === "concept" && metrics.length === 1 && !said.counting && !said.scoped && !OWN.test(q)
  return !meaning
}
