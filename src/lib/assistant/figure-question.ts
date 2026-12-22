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
  /** Recruitment income plus Business Development payments; said with "income", never asked by itself. */
  | "income_combined"
  | "invoiced"
  | "expected"
  | "proposed"
  | "outstanding"
  | "target"
  | "bd_target"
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
  | "quotes_accepted_value"
  | "work_orders"
  | "invoices"
  | "invoices_unpaid"
  | "invoices_overdue"
  | "invoices_paid"
  | "payments"
  | "payments_reversed"
  | "bd_outstanding"

export type FigureScope =
  | { kind: "total"; weak?: boolean }
  | { kind: "today" | "yesterday" | "tomorrow" | "last_quarter" | "last_year" | "next_7_days" }
  | { kind: "preset"; preset: Preset }
  | { kind: "days"; days: number }
  | { kind: "months"; months: number }
  /** A financial year by the calendar year it starts in ("FY 2025-26"), or one of its quarters ("Q2"). */
  | { kind: "fy"; start: number }
  | { kind: "fy_quarter"; quarter: number }
  | { kind: "range"; range: Range }

export type AskedFigure = {
  metric: FigureMetric
  leadType?: LeadType
  /** Given as well because the word covers it ("enquiries", "money received"); left out without a word where it is not available. */
  extra?: boolean
}
/** Which money is meant: recruitment income, Business Development payments, or both with their sum. Left out when the question does not say. */
export type Ledger = "all" | "recruitment" | "bd"
export type FigureGroup = { asked: AskedFigure[]; scopes: FigureScope[] }
export type FigureQuestion = {
  groups: FigureGroup[]
  /** One source only ("from Google"). */
  platform?: Platform
  /** Figures per source as well. */
  byPlatform: boolean
  /** Income per income type (candidate, employer, HR services) as well. */
  byType?: boolean
  ledger?: Ledger
  /** The question asks for archived records as well, which no figure counts. */
  archived?: boolean
  /** Words of an income question that no figure depends on; the answer says they were not used. */
  unused?: string[]
  /** Several figures were asked for and part of the question was not understood (`unused`): what was is answered, the rest is named. */
  partial?: boolean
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
    "including include includes included inclusive incl label labels labelled labeled mention mentioned mentioning clearly separately separate both together combined whole entire their them " +
    "status any not yet same again about then well updated live actual real exact correct right moment generated achieved done new"
  ).split(" "),
)

/**
 * More words that change nothing in a question about money. "How much income … including recruitment and BD, dates labelled?" was sent to
 * the AI model for "including" and "labelled" alone, and the model had no Business Development figure.
 */
const INCOME_FILLER = new Set(
  (
    "including include includes included inclusive incl label labels labelled labeled labelling mention mentioned mentioning clearly clear separately separate " +
    "individually individual specify specified stated state respective along detail details detailed full complete entire whole company both together combined " +
    "combine consolidated grand across side sides ledger ledgers department departments module modules paid pay in-hand bank cash make making made earn earning " +
    "gross net actual actually altogether overall basis based per breakup break down broken up out list wise format proper properly correctly accurate accurately also " +
    "rupees rupee rs rs. inr money tally tallies match matching add adding sum has into plus with everything anything something total totals totalled till quick quickly " +
    "wise-split type-wise date-wise datewise typewise per-type if possible entry entries transactions transaction one line short simple simply just only alone brief briefly today's its it's"
  ).split(" "),
)
/** Words that turn an income question into another question. With one of them left over the figures below would answer something else. */
const NOT_A_PLAIN_AMOUNT =
  /^(how|why|when|who|whom|whose|where|should|could|explain|mean|means|meaning|edit|delete|change|update|remove|import|export|enter|forecasts?|predict(ed|ion)?|projections?|projected|highest|lowest|top|best|worst|biggest|largest|smallest|most|least|average|avg|mean|median|growth|grown?|grew|increase[ds]?|decrease[ds]?|drop(ped)?|trends?|differences?|more|less|than|above|below|under|over|greater|higher|lower|last|previous|past|next|ago|before|after|since|until|upto|between|earlier|later|coming|upcoming|half|decade|daily|hourly|fortnight|weeks?|months?|years?|quarters?|consultants?|persons?|users?|staff|employees?|members?|teams?|usd|eur|gbp|aed|sar|qar|dollars?|euros?|dirhams?|not|never|no|without|excluding|exclude|except|cancelled|canceled|reversed|refund(ed|s)?|tax|gst|profit|loss|margin|salary|salaries|expenses?|commission|percent(age)?|ratio|share|first|second|bd|business|development|b2b)$/

const COUNTING = /\b(how many|hw many|how much|number of|no of|count|total|totals|sum|overall|altogether)\b/
const AMOUNT = /\b(how much|hw much|amounts?|total|sum)\b(?!.*\b(?:how many|number of|count)\b)/
const LISTING = /\b(list|show|find|which|who|display|view|details?)\b/
const OWN = /\b(our|my|we|current|currently|now|latest)\b/
const HEADLINE = /\b(kpis?|overview|summary|summari[sz]e|figures|numbers|stats|statistics|performance|dashboard|report|mis)\b/

/** Money that came in, as staff write it. */
const INCOME_WORD = "(?:in?co?mes?|incoms?|revenue?s?|collections?|coll?e?cted|collect|earnings?|earned|turnover)"
const MONEY_IN = new RegExp(`\\b(?:${INCOME_WORD}|money|payments? received|received payments?)\\b`)
const BD_WORD = "(?:bd|business development|b2b)"
/** "BD" as a ledger; in front of one of these it belongs to that figure instead. */
const BD_LEDGER = `${BD_WORD}(?!\\s+(?:enq|inq|compan|clients?|quot|work|invoic|bills?|outstanding|unpaid|overdue|follow|dues|receivable|targets?|leads?))`
const REC_LEDGER = "(?:recruitment|recruiting)(?!\\s+(?:outstanding|targets?|follow|leads?|enq|inq))(?:\\s*(?:/|and|&)\\s*hr\\b(?!\\s+services?))?"
const SIDE = "(?:\\s+(?:ledgers?|side|departments?|modules?|business|income|revenue|collections?|payments?|money|both))?"
const LEAVE_OUT = "(?:excluding|exclude|excl\\.?|except(?:\\s+for)?|without|not including|not counting|minus|other than|apart from|leaving out|but not|non[- ]?)\\s*(?:the\\s+|any\\s+)?"

/** Reads which ledger an income question means and takes those words out, so that "recruitment and BD" is not read as two half questions. */
function ledgerOf(text: string): { q: string; ledger?: Ledger; byType: boolean } {
  if (!MONEY_IN.test(text) && !/\b(?:outstanding|invoiced?|receivables?|follow[- ]?ups?)\b/.test(text)) return { q: text, byType: false }
  let q = text
  let ledger: Ledger | undefined
  let byType = false
  const cut = (re: string, by = " ") => {
    const all = new RegExp(`\\b${re}`, "g")
    const found = all.test(q)
    if (found) q = q.replace(new RegExp(`\\b${re}`, "g"), by)
    return found
  }
  // Income by lead source: the leads are not asked for.
  q = q.replace(/\b(google|meta|facebook|instagram)\s+(?:leads?|ads?|enquir(?:y|ies))\b/g, "$1")
  // The dates of the payments, not the payments themselves.
  q = q.replace(/\b(?:with\s+|and\s+)?(?:the\s+|their\s+)?(?:payment|income|collection|period)\s+(?:dates?|periods?)\b/g, " ")
  // "Income from candidates, employers and HR": one figure split by type, not three counts of people.
  const type = "(?:candidates?|employers?|(?:other\\s+)?hr(?:\\s+services?)?)"
  const types = `${type}(?:\\s*(?:,|/|&|\\+|\\band\\b|\\bplus\\b)+\\s*(?:and\\s+)?${type})+`
  if (cut(`${INCOME_WORD}\\s+(?:(?:collected|received)\\s+)?(?:from|for|of|by|in|including)\\s+${types}\\b`, " income ")) byType = true
  if (cut(`${types}\\s+${INCOME_WORD}\\b`, " income ")) byType = true
  if (cut("(?:by|per|for each|each|every|split by|across)\\s+(?:income\\s+|lead\\s+|record\\s+)?(?:types?|categor(?:y|ies))\\b")) byType = true
  if (cut("types?[- ]?wise\\b") || cut("types?\\s+(?:split|break ?down|break ?up)\\b")) byType = true

  const noBd = cut(`${LEAVE_OUT}${BD_LEDGER}\\b${SIDE}`)
  const noRecruitment = cut(`${LEAVE_OUT}(?:recruitment|recruiting)\\b${SIDE}`)
  const has = (re: string) => new RegExp(`\\b${re}\\b`).test(q)
  const bd = has(BD_LEDGER)
  const joined = new RegExp(`(?:\\b(?:inclu\\w*|incl|with|plus|and|both|combined|also|along with|as well as)\\b\\.?(?:\\s+of)?|[&+,/])\\s*(?:the\\s+)?${BD_LEDGER}\\b`).test(q)
  const recruitment = has("(?:recruitment|recruiting)") && has(REC_LEDGER)
  const together = /\b(?:combined?|consolidated|both|together|ledgers?|all (?:sources of|kinds of) )\b/.test(q)
  if (noBd) ledger = "recruitment"
  else if (noRecruitment) ledger = "bd"
  else if ((bd && (recruitment || joined || together)) || (together && !recruitment)) ledger = "all"
  else if (recruitment && !bd) ledger = "recruitment"
  else if (bd) ledger = "bd"
  if (ledger && bd) {
    q = q.replace(new RegExp(`\\b(?:hr|human resources?)\\b(?=\\s*(?:,|&|\\+|/|and\\b)\\s*(?:and\\s+)?${BD_WORD})`, "g"), " ")
    q = q.replace(new RegExp(`(\\b${BD_WORD}\\s*(?:,|&|\\+|/|and\\b)\\s*(?:and\\s+)?)hr\\b(?!\\s+services?)`, "g"), "$1")
    cut(`${BD_LEDGER}\\b(?:\\s+(?:ledger|side|department|module|business))?`)
  }
  if (ledger) cut(`${REC_LEDGER}(?:\\s+(?:ledger|side|department|module|business))?`)
  return { q, ledger, byType }
}

type Piece = { asked: AskedFigure[]; scopes: FigureScope[]; left: string[] }

/** Lead, follow-up … whose adjectives may follow in the next part of the sentence ("vacancies open and closed"). */
type Entity = "quotes" | "vacancies" | "followups" | "other" | null

const NUMBER_WORD: Record<string, number> = { two: 2, three: 3, four: 4, six: 6, twelve: 12 }

function scopesOf(text: string, dated: readonly Range[], today: string): { rest: string; scopes: FigureScope[] } {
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
  for (let i = 0; i < 2; i++) take(/\bsince\s+§(\d)(?:\s+(?:onwards|(?:till|until|to)\s+(?:now|date|today)))?/, (m) => ({ kind: "range", range: { from: dated[Number(m[1])].from, to: today } }))
  take(/\bfrom\s+§(\d)\s+(?:onwards|(?:till|until|to)\s+(?:now|date|today))/, (m) => ({ kind: "range", range: { from: dated[Number(m[1])].from, to: today } }))
  for (let i = 0; i < 4; i++) take(/§(\d)/, (m) => ({ kind: "range", range: dated[Number(m[1])] }))
  take(/\b(?:as of|as on|till|until|up to|upto) (?:today|now|date)\b/, () => ({ kind: "total" }))
  // "FY 2025-26" names its first year; "FY26" is written for the year it ends in.
  take(/\b(?:(?:fy|financial year|fiscal year)\s*'?)((?:20)?\d{2})\s*(?:-|–|\/|to)\s*((?:20)?\d{2})\b/, (m) => ({ kind: "fy", start: 2000 + (Number(m[1]) % 100) }))
  take(/\b(20\d{2})\s*(?:-|–|\/)\s*(\d{2})\b(?!\s*[-/]\s*\d)/, (m) => ((Number(m[1]) + 1) % 100 === Number(m[2]) ? { kind: "fy", start: Number(m[1]) } : null))
  take(/\b(?:fy|financial year|fiscal year)\s*'?((?:20)?\d{2})\b/, (m) => ({ kind: "fy", start: 1999 + (Number(m[1]) % 100) }))
  take(/\bq([1-4])\b|\b(first|second|third|fourth) quarter\b/, (m) => ({ kind: "fy_quarter", quarter: m[1] ? Number(m[1]) : ["first", "second", "third", "fourth"].indexOf(m[2]) + 1 }))
  take(/\b(?:last|previous) (?:(?:financial |fiscal )?year|fy)(?:'s)?\b/, () => ({ kind: "last_year" }))
  take(/\b(?:(?:this |current )?(?:financial|fiscal) year(?: to date)?|this year(?:'s)?(?: to date)?|year to date|fytd|ytd|fy)\b/, preset("fytd"))
  take(/\b(?:last 12 months|past (?:12 months|year)|last twelve months)\b/, preset("last_12_months"))
  take(/\b(?:last|past|previous) (\d{1,3}) days\b/, (m) => (Number(m[1]) ? { kind: "days", days: Number(m[1]) } : null))
  take(/\b(?:last|past|previous) (\d{1,2}|two|three|four|six) weeks\b/, (m) => ({ kind: "days", days: 7 * (NUMBER_WORD[m[1]] ?? Number(m[1])) }))
  take(/\b(?:last|past|previous) (\d{1,2}|two|three|four|six) months\b/, (m) => ({ kind: "months", months: NUMBER_WORD[m[1]] ?? Number(m[1]) }))
  take(/\b(?:next (?:7|seven) days|next week|coming week|coming days|upcoming)\b/, () => ({ kind: "next_7_days" }))
  take(/\b(?:last|previous) quarter(?:'s)?\b/, () => ({ kind: "last_quarter" }))
  take(/\b(?:this quarter(?:'s)?|current quarter|quarterly)\b/, preset("this_quarter"))
  take(/\b(?:last|previous) week(?:'s|ly)?\b/, preset("last_week"))
  take(/\b(?:this week(?:'s)?|current week|weekly)\b/, preset("this_week"))
  take(/\b(?:last|previous) month(?:'s|ly)?\b/, preset("last_month"))
  take(/\b(?:this month(?:'s)?|current month|monthly|mtd|month to date)\b/, preset("this_month"))
  take(/\b(?:day before yesterday|day after tomorrow)\b/, () => null)
  take(/\byesterday(?:'s)?\b/, () => ({ kind: "yesterday" }))
  take(/\btomorrow(?:'s)?\b/, () => ({ kind: "tomorrow" }))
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
  if (!read) return null
  if (!read.complete) return severalFigures(read, question)
  if (!read.groups.length || !read.answerable) return null
  return { groups: read.groups, platform: read.platform, byPlatform: read.byPlatform, overview: read.overview, ...read.money }
}

/** The question, read with the one before it: "what about today?" keeps the figures, "and employers?" keeps the dates. */
export function figureQuestion(question: string, previous: string | undefined, today: string): FigureQuestion | null {
  const before = previous ? parseFigureQuestion(previous, today) : null
  const opening = /^\s*(?:ok(?:ay)?,?\s+)?(?:and|what about|how about|also|same for)\b/i
  const follows = opening.test(question)
  let now = readQuestion(question, today)
  // "Quotes sent this month" → "and accepted?"
  if (before && follows && !now?.complete && QUOTE.test(previous!.toLowerCase())) now = readQuestion(question.replace(opening, "quotes "), today)
  if (!now) return null
  if (!now.complete) return severalFigures(now, question)
  if (before && !now.groups.length && !now.overview && (now.looseScopes.length || now.platform || now.byPlatform))
    return {
      ...before,
      platform: now.platform ?? before.platform,
      byPlatform: now.byPlatform || before.byPlatform,
      ...now.money,
      groups: before.groups.map((g) => ({ ...g, scopes: now.looseScopes.length ? now.looseScopes : g.scopes })),
    }
  if (before && follows && now.groups.length && now.groups.every((g) => !g.scopes.length))
    return {
      groups: now.groups.map((g) => ({ ...g, scopes: before.groups.at(-1)!.scopes })),
      platform: now.platform ?? before.platform,
      byPlatform: now.byPlatform || before.byPlatform,
      overview: now.overview,
      ...now.money,
    }
  if (!now.groups.length || !now.answerable) return null
  return { groups: now.groups, platform: now.platform, byPlatform: now.byPlatform, overview: now.overview, ...now.money }
}

/** Which subject a figure belongs to: "quotes sent and accepted" is one subject, "candidates and quotes" are two. */
const subjectOf = (metric: FigureMetric) => {
  if (metric === "joined") return "candidate"
  if (metric === "placements") return "employer"
  if (MONEY.has(metric) || metric === "bd_target") return "money"
  return metric.replace(/^(quotes|invoices|payments|vacancies|followups)_.*$/, "$1")
}

/** Asks for steps, reasons or a change, or wants something else than the figures it names. */
const NOT_FIGURES =
  /\b(?:how (?:do|to|can|does|should|would) (?:i|we|you|to|a|the)?|why|explain|steps?|guide|tutorial|meaning|define|difference|edit|delete|remove|import|export|upload|archive|restore|assign|change|update)\b/i

/**
 * "Summarise candidates, employers, quotes and income for the client presentation": one word nobody listed ("presentation") sent the whole
 * question to the lookup that can hold a single subject, so three of the four were dropped, and with the AI models busy nothing said so.
 * A question that names figures of several subjects in a list is answered for all of them; the words left over are named in the answer.
 */
function severalFigures(read: NonNullable<ReturnType<typeof readQuestion>>, question: string): FigureQuestion | null {
  if (NOT_FIGURES.test(question)) return null
  const parts = read.parts.filter((p) => p.asked.length)
  const subjects = new Set(parts.flatMap((p) => p.asked.map((a) => subjectOf(a.metric))))
  if (parts.length < 2 || subjects.size < 2) return null
  // With only two subjects a word such as "most", "without" or "by consultant" probably turns them into one other question.
  if (subjects.size === 2 && read.left.some((w) => NOT_A_PLAIN_AMOUNT.test(w) || /[\d§]/.test(w) || namesSomeone(question, w))) return null
  const unused = [...new Set(read.left.map((w) => w.replace(/[^a-z0-9'-]/g, "")).filter((w) => w.length > 1 && !FILLER.has(w) && !INCOME_FILLER.has(w)))].slice(0, 12)
  return { groups: read.groups, platform: read.platform, byPlatform: read.byPlatform, overview: false, ...read.money, ...(unused.length ? { unused, partial: true } : {}) }
}

function readQuestion(question: string, today: string) {
  if (question.length > 1_200) return null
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
  // A month on its own ("November income"); "may" and "march" are words too and need "in" or a year.
  q = q.replace(/\b(?:since\s+)?(january|february|april|june|july|august|september|october|november|december|sept|oct|nov|dec|jan|feb|aug)\b(?!\s*\d)/g, (all, name: string) => {
    if (dated.length > 8 || /\d\s*$/.test(q.slice(0, q.indexOf(all)))) return all
    const month = String(MONTHS.indexOf(name.slice(0, 3)) + 1).padStart(2, "0")
    let year = Number(today.slice(0, 4))
    if (`${year}-${month}-01` > addDays(today, 31)) year--
    dated.push(monthRange(`${year}-${month}-01`))
    return `${/^since/.test(all) ? " since" : ""} §${dated.length - 1} `
  })
  q = q.replace(/\b(in|for|of|during|year)\s+(20\d{2})\b(?!\s*[-–/]\s*\d)/g, (all, word: string, y: string, at: number) => {
    if (dated.length > 8 || /(?:financial|fiscal)\s*$/.test(q.slice(0, at))) return all
    dated.push({ from: `${y}-01-01`, to: `${y}-12-31` })
    return ` §${dated.length - 1} `
  })
  // Archived records are in no figure.
  q = q.replace(/\b(?:excluding|exclude|except|without|not including|not)\s+(?:the\s+|any\s+)?archived(?:\s+(?:ones|records?))?\b/g, " ")
  let archived = false
  q = q.replace(/\b(?:including|include|with|plus|and)\s+(?:the\s+|any\s+)?archived(?:\s+(?:ones|records?))?\b/g, () => {
    archived = true
    return " "
  })
  const wantsAmount = AMOUNT.test(q)
  const counting = COUNTING.test(q)
  const listing = LISTING.test(q)
  const headline = HEADLINE.test(q) || /\bhow (?:are|were|did|is|was) (?:we|our|the|business)\b/.test(q)
  const hasQuotes = QUOTE.test(q)

  q = q
    .replace(/\b(?:spend|spent|spending)\s+on\s+(?:(google|meta|facebook)\s+)?(?:ads?|advertising|marketing)\b/g, "$1 ad spend")
    .replace(/\bhow (?:are|were) we doing\b|\bhow did we do\b|\bhow (?:is|was) (?:the |our )?business(?: doing| going)?\b/g, "our summary")

  const money = ledgerOf(q)
  q = money.q
  const { ledger, byType } = money
  const aboutMoney = MONEY_IN.test(q) || !!ledger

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
    const { rest, scopes } = scopesOf(part, dated, today)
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
        // The value of the accepted ones, not their number next to the value of all quotations.
        const accepted = asked.findIndex((a) => a.metric === "quotes_accepted")
        if (accepted >= 0 && asked.some((a) => a.metric === "quotes_value")) {
          asked.splice(accepted, 1, { metric: "quotes_accepted_value" })
          asked.splice(asked.findIndex((a) => a.metric === "quotes_value"), 1)
        }
        if (asked.length > before) entity = "quotes"
      }
      if (quotes) {
        entity = "quotes"
        take("quot(?:ations?|aions?|es?|s)", () => {})
        if (asked.length === before) add("quotes")
        take("(?:clients?|compan(?:y|ies))", () => {})
      }
    }

    if (/\bwork ?orders?\b/.test(s)) take("(?:in progress|on ?going|active|open|started|completed|finished|pending)", () => {})
    take("work ?orders?", () => {
      add("work_orders")
      entity = "other"
    })
    take("(?:unpaid|outstanding|pending)\\s+(?:invoices?|bills?)", () => add("invoices_unpaid"))
    take("(?:fully\\s+)?paid\\s+(?:invoices?|bills?)", () => add("invoices_paid"))
    take("(?:invoices?|bills?)\\s+(?:(?:that\\s+)?(?:are|is|were|was|got|have been)\\s+)?(?:fully\\s+)?paid", () => add("invoices_paid"))
    take("(?:reversed|refunded)\\s+payments?", () => add("payments_reversed"))
    take("payments?\\s+(?:(?:that\\s+)?(?:are|is|were|was|got|have been)\\s+)?(?:reversed|refunded|reversals?)", () => add("payments_reversed"))
    take("overdue\\s+(?:invoices?|bills?)", () => add("invoices_overdue"))
    take("(?:invoices?|bills?)\\s+(?:(?:that\\s+)?(?:are|is)\\s+)?overdue", () => add("invoices_overdue"))
    take("(?:invoices?|bills?)\\s+(?:(?:that\\s+)?(?:are|is)\\s+)?(?:unpaid|outstanding|pending)", () => add("invoices_unpaid"))
    take("(?:income\\s+|revenue\\s+)?(?:outstanding|receivables?|dues|unpaid)(?:\\s+(?:income|amounts?|balance|payments?|money))?", () =>
      add(bd ? "bd_outstanding" : "outstanding"),
    )
    take("(?:pending|awaiting)\\s+(?:payments?|collections?|amounts?)", () => add(bd ? "bd_outstanding" : "outstanding"))
    take("(?:(?:yet|still|left|remaining|balance|amounts?|money)\\s+)*to\\s+(?:be\\s+)?(?:collect(?:ed)?|receive[d]?)", () => add(bd ? "bd_outstanding" : "outstanding"))
    take("(?:invoiced)(?:\\s+(?:income|amounts?|revenue))?", () => add(bd ? "invoices" : "invoiced"))
    if (!bd) {
      take(`expected\\s+${INCOME_WORD}`, () => add("expected"))
      take(`proposed\\s+${INCOME_WORD}`, () => add("proposed"))
    }
    take("(?:invoices?|bills?)", () => add("invoices"))
    take("(?:received\\s+)?payments?(?:\\s+(?:received|collected|recorded))?", () => {
      // "How much payment did we receive?" is about all money in; "how many payments" is the BD payment register.
      if (!bd && !ledger && wantsAmount) add("income")
      add("payments")
    })
    take(`(?:${INCOME_WORD}|money received|money collected|money came in)(?:\\s+(?:amounts?|collected|received|generated|earned))*`, () =>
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
    take("leads?", () => add(bd ? "bd_enquiries" : "leads"))
    if (asked.length && !entity) entity = "other"
    if (entity) last = entity

    take("(?:kpis?|overview|summary|summari[sz]e|figures|numbers|stats|statistics|performance)", () => {})
    const left = s.split(/\s+/).filter((w) => w && !FILLER.has(w.replace(/'s?$/, "")) && !FILLER.has(w))
    // "BD" with nothing it could belong to is a question about the whole module.
    if (bd) for (const a of asked) if (a.metric === "target" && !a.leadType) a.metric = "bd_target"
    if (bd && !asked.length) left.push("bd")
    pieces.push({ asked, scopes, left })
  }

  let left = pieces.flatMap((p) => p.left)
  const askedMoney = pieces.flatMap((p) => p.asked)
  let unused: string[] = []
  if (left.length && aboutMoney && askedMoney.some((a) => a.metric === "income")) {
    left = left.filter((w) => !INCOME_FILLER.has(w))
    // A plain amount is asked for: any further word that names nobody and asks nothing else is left out, and the answer says so. A question
    // about income never goes to the model for a word this file has not heard of.
    if (askedMoney.every((a) => MONEY.has(a.metric)) && left.every((w) => !NOT_A_PLAIN_AMOUNT.test(w) && !/[\d§]/.test(w) && !namesSomeone(question, w))) {
      unused = [...new Set(left.map((w) => w.replace(/[^a-z'-]/g, "")).filter((w) => w.length > 1))]
      left = []
    }
  }
  let complete = left.length === 0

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

  for (const g of groups) {
    // "How much did we invoice, including BD": both ledgers' invoices ("invoiced" answers with the two).
    if (ledger === "all" && wantsAmount) g.asked = g.asked.map((a) => (a.metric === "invoices" ? { ...a, metric: "invoiced" } : a))
    const inBd: Partial<Record<FigureMetric, FigureMetric>> = { income: "payments", outstanding: "bd_outstanding", invoiced: "invoices" }
    if (ledger === "bd") g.asked = g.asked.map((a) => (inBd[a.metric] && !a.leadType ? { ...a, metric: inBd[a.metric]! } : a))
    // "Income from candidates and BD": the one type, and the payments.
    if (ledger === "all" && g.asked.some((a) => a.metric === "income") && !g.asked.some((a) => a.metric === "income" && !a.leadType)) g.asked.push({ metric: "payments" })
    if (byType) g.asked = g.asked.flatMap((a) => (a.metric === "target" && !a.leadType ? LEAD_WORDS.map(([leadType]) => ({ ...a, leadType })) : [a]))
    if (/\b(?:by|per|each) (?:lead )?types?\b|\btypes?[- ]?wise\b/.test(q)) g.asked = g.asked.flatMap((a) => (a.metric === "leads" ? [...LEAD_WORDS.map(([metric]) => ({ metric })), a] : [a]))
    g.asked = g.asked.filter((a, i) => g.asked.findIndex((b) => b.metric === a.metric && b.leadType === a.leadType) === i)
  }
  const named = groups.filter((g) => g.asked.length)
  const looseScopes = named.length ? [] : groups.flatMap((g) => g.scopes)
  const metrics = named.flatMap((g) => g.asked)

  let overview = false
  // "BD summary this month" is that module's own figures; "summary including BD" is the ordinary one, which has them.
  const bdOverview = !metrics.length && headline && left.length > 0 && left.every((w) => w === "bd")
  if (bdOverview) {
    complete = true
    if (!/\b(?:including|include|with|and|plus)\s+(?:bd|business development)\b/.test(q))
      named.push({ asked: (["bd_enquiries", "quotes", "work_orders", "invoices", "payments", "bd_outstanding"] as const).map((metric) => ({ metric })), scopes: looseScopes })
  }
  if (bdOverview && named.length) {
    // answered above
  } else if (!metrics.length && byPlatform && complete) {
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
    parts: pieces,
    left,
    groups: named,
    looseScopes,
    platform,
    byPlatform,
    overview,
    money: { ...(archived ? { archived } : {}), ...(byType ? { byType } : {}), ...(ledger ? { ledger } : {}), ...(unused.length ? { unused } : {}) },
    answerable: ((overview || bdOverview) && !asksMeaning(q)) || (byPlatform && !overview) || isFigureRequest(question, q, metrics, { counting, listing, scoped: groups.some((g) => g.scopes.length > 0) }),
  }
}

const MONEY = new Set<FigureMetric>(["income", "payments", "invoiced", "expected", "proposed", "outstanding", "target", "bd_outstanding"])

/** The word follows "from", "for", "by" … or is written with a capital inside the sentence: a client or a person, so not everyone's income. */
function namesSomeone(question: string, word: string) {
  const w = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  if (new RegExp(`\\b(?:from|for|by|of|to|named|called|client|company|customer|candidate|employer|mr|ms|mrs)\\.?\\s+(?:the\\s+)?${w}(?![\\w])`, "i").test(question)) return true
  const at = new RegExp(`(?:^|[^\\w])(${w})(?![\\w])`, "i").exec(question)
  if (!at) return true
  const start = at.index + at[0].length - at[1].length
  return start > 0 && !/[.?!]\s*$/.test(question.slice(0, start)) && /^[A-Z][a-z]/.test(at[1]) && /\b[a-z]{3,}\b/.test(question)
}

/** The client or person an income question names ("how much income from Acme?"), or "". */
export function nameInIncomeQuestion(question: string): string {
  const known = new RegExp(`^(?:${INCOME_WORD}|${BD_WORD}|recruitment|recruiting|payments?|outstanding|targets?|invoiced?|invoices?|expected|proposed|${LEAD_WORDS.map(([, w]) => w).join("|")}|google|meta|facebook|instagram|platforms?|sources?|${MONTH})$`)
  return (question.match(/[A-Za-z][\w&'.-]*/g) ?? [])
    .map((w) => w.replace(/[.']+$/, "").replace(/'s$/i, ""))
    .filter((w) => {
      const low = w.toLowerCase()
      return low.length > 1 && !FILLER.has(low) && !INCOME_FILLER.has(low) && !NOT_A_PLAIN_AMOUNT.test(low) && !known.test(low) && namesSomeone(question, low)
    })
    .join(" ")
    .slice(0, 80)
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
  if (only("bd_outstanding", "invoices_unpaid", "invoices_overdue")) return /\b(?:includ|exclud|label|dated|dates|with|and|both)\w*\b/.test(q)
  // "How many joined?" has its own answer that names the stage rule.
  if (only("joined")) return false
  // "Show today's candidates" wants the records.
  if (said.listing && !said.counting && metrics.length === 1 && LISTED.has(metrics[0].metric)) return false
  if (/\bnew\b/.test(q) && !said.counting && !said.scoped) return false
  // "What is conversion rate?" asks for the meaning.
  const meaning = questionKind(question) === "concept" && metrics.length === 1 && !said.counting && !said.scoped && !OWN.test(q)
  return !meaning
}
