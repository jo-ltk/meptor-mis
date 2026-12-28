/**
 * Turns a question into a Plan: which predefined, read-only lookup to run and with which filters.
 * The model only fills in this small JSON shape (validated with Zod); it never writes SQL or URLs.
 * `heuristicPlan` is the keyword fallback used when the AI service is unavailable or returns junk.
 */
import { today as todayFn } from "@/lib/dates"
import { datesInQuestion } from "./date-range"
import type { BdActivity, ChatMessage, Plan } from "./schema"
import { PlanSchema } from "./schema"
import { nameInIncomeQuestion } from "./figure-question"
import { questionKind } from "./knowledge"
import { hasPlaceholderLeak } from "./placeholder"
import { isSmallTalk } from "./smalltalk"

export function plannerPrompt(today: string, stageLabels: Record<string, string[]>): string {
  return [
    "You route questions for Meptor MIS, a read-only HR recruitment reporting system.",
    "Reply with ONE JSON object and nothing else. Never answer the question itself.",
    "",
    'Shape: {"intent": ..., "search"?: string, "leadType"?: "candidate"|"employer"|"hr_service", "platform"?: "google"|"meta"|"other", "stage"?: string, "period"?: string, "from"?: "YYYY-MM-DD", "to"?: "YYYY-MM-DD", "contact"?: boolean, "bdKind"?: "company"|"enquiry"|"quotation"|"work_order"|"invoice"|"payment", "bdFilter"?: "unpaid"|"overdue"|"pending"}',
    "",
    "intent values:",
    '- "find": look up specific people or companies by name or CRM ID. Put the name/ID in "search" (without words like show/find/details).',
    '- "list": list leads matching filters (type, source platform, stage, period). E.g. "candidates in interview stage", "employer leads from Google", "candidates who joined last month".',
    '- "pipeline": counts / funnel / recruitment performance / conversion for a period. E.g. "how many candidates joined this month".',
    '- "income": collected, invoiced, expected income, targets, outstanding totals, and any question about income, revenue or money collected, also when it names Business Development (recruitment income, BD payments and their combined total are all given).',
    '- "bd": a Business Development record or list. Set "bdKind" to the exact entity asked for (company, enquiry, quotation, work_order, invoice, payment) and "search" to its name/number/company if given. A specific invoice/payment/quotation/work order/company enquiry is ALWAYS "bd", never "find" (recruitment leads) or "income" (recruitment income entries). Natural wording counts too: "how much does Acme owe us / who owes us money / unpaid or pending bills" = bd invoice with "bdFilter":"unpaid" (search = the company if named); "did Acme pay us / money received from Acme" = bd payment; "pending invoices/quotations/enquiries" = that kind with "bdFilter":"pending". A BD money total with no entity noun — "total BD outstanding", "BD awaiting payment", "business development receivables" — is bd invoice with "bdFilter":"unpaid" (or "overdue"), NEVER bd company and never "income": omit "search" unless a company is named (never search "BD" itself) and omit "period" (outstanding is a balance as of today, not this month\'s invoices). Never put a placeholder such as {{company}} or [insert name] in "search" — omit it when no name/number was given.',
    '- "weekly": the Weekly MIS report. "monthly": the Monthly MIS report.',
    '- "sources": source (Google / Meta / Other) performance. "hr_services": HR service-wise performance, non-conversion reasons.',
    '- "overview": general dashboard summary.',
    '- "help": greetings, thanks, small talk, questions about what you can do, HOW TO USE the system (e.g. "how do I add a user", "how to import Excel", "what is a work order"), general-knowledge questions, or anything else that does not need MIS records or figures. Never use "find" for these.',
    "",
    'period values: this_week, last_week, this_month, last_month, this_quarter, fytd (financial year to date), last_12_months, all_time. For other explicit dates use "from"/"to".',
    'Set "stage" to one of the stage names below when the question mentions a stage (joined, interview, CV shared...).',
    'Set "contact": true only if the user explicitly asks for phone, email, contact details or "all details".',
    'Use earlier messages to resolve follow-ups like "what about last month?".',
    `Today is ${today}.`,
    "Stages: " +
      Object.entries(stageLabels)
        .map(([t, l]) => `${t}: ${l.join(", ")}`)
        .join(" | "),
  ].join("\n")
}

/** Extract and validate the first JSON object in the model's reply. */
export function parsePlan(text: string): Plan | null {
  const start = text.indexOf("{")
  const end = text.lastIndexOf("}")
  if (start < 0 || end <= start) return null
  try {
    const parsed = PlanSchema.safeParse(JSON.parse(text.slice(start, end + 1)))
    if (!parsed.success) return null
    // A placeholder search ("{{company}}") would look up nothing real: drop it, keep the routing.
    if (parsed.data.search && hasPlaceholderLeak(parsed.data.search)) delete parsed.data.search
    return parsed.data
  } catch {
    return null
  }
}

const PERIOD_WORDS: [RegExp, Plan["period"]][] = [
  [/\bthis week\b/, "this_week"],
  [/\blast week\b|\bprevious week\b/, "last_week"],
  [/\bthis month\b|\bcurrent month\b/, "this_month"],
  [/\blast month\b|\bprevious month\b/, "last_month"],
  [/\bthis quarter\b/, "this_quarter"],
  [/\b(financial|fiscal) year\b|\bfytd\b|\bthis year\b/, "fytd"],
  [/\blast 12 months\b|\bpast year\b/, "last_12_months"],
  [/\ball time\b|\bever\b/, "all_time"],
]


// Hyphen-guarded so document numbers (INV-BD-1, WO-2026-7) and names containing a filler word
// survive; "bd"/"business development" is stripped only next to an entity word (see bdSearch),
// so a company actually named "Acme BD Ltd" keeps its name.
const BD_FILLER =
  /(?<![\w-])(please|show|me|find|search|for|look|up|get|all|the|a|an|details|detail|of|about|who|is|are|there|record|records|give|tell|display|list|info|information|contact|phone|email|full|complete|every|whole|company|companies|enquiry|enquiries|inquiry|inquiries|quotation|quotations|quote|quotes|work|order|orders|invoice|invoices|bill|bills|payment|payments|recent|latest|how|many|much|what|which|status|total|amount|value|from|to|in|on|this|last|month|week|year|today|outstanding|unpaid|overdue|pending|awaiting|waiting|issued|receivable|receivables|dues|collection|collect|paid|pay|pays|received|receive|collected|due|balance|number|no|does|did|has|have|had|owe|owes|owed|owing|us|we|our|any|money|client|clients|new|open|still|yet|against|towards|toward|overall|sum|current|currently|now|them|they|their)(?![\w-])/gi

/** Search text left after removing entity/filler words; undefined for a plain list/total question. */
function bdSearch(raw: string): string | undefined {
  const s = raw
    .replace(/[?.!]/g, " ")
    .replace(/(\w)['’]s(?![\w-])/g, "$1") // "Acme's invoice" searches Acme, not "Acme's"
    // "BD" / "business development" as a scope marker, not a name: before an entity or money
    // word ("total BD outstanding", "BD awaiting payment"), after a verb/money word ("show BD
    // Acme", "outstanding in BD"), or at either end. A name that merely contains it keeps it
    // ("Payments from Acme BD Ltd" still searches "Acme BD Ltd"). Searching the literal scope
    // word matched no company/invoice, so a total question retrieved nothing at all.
    .replace(
      /\b(bd|business development)\s+(?=(company|companies|enquir|inquir|quotation|quote|work|invoice|bill|payment|outstanding|unpaid|awaiting|waiting|overdue|pending|balance|due|total|amount|receivable|dues|collection))/gi,
      " ",
    )
    .replace(/\b(show|list|find|get|total|outstanding|unpaid|awaiting|overdue|pending|balance|due|amount|in|from|for)\s+(bd|business development)\b/gi, "$1 ")
    .replace(/^\s*(bd|business development)\b/gi, " ")
    .replace(/\b(bd|business development)\s*$/gi, " ")
    .replace(BD_FILLER, " ")
    .replace(/\s+/g, " ")
    .trim()
  return s && s.length <= 80 ? s : undefined
}

/**
 * A model-written "search" that is only scope/filter words ("BD", "total outstanding",
 * "awaiting payment") — never a company or document name, so it must not filter a lookup.
 */
export function isGenericBdMoneySearch(search: string): boolean {
  const generic = new Set([
    "bd", "business", "development", "total", "overall", "sum", "outstanding", "unpaid", "overdue",
    "awaiting", "waiting", "pending", "payment", "payments", "collection", "collect", "receivable",
    "receivables", "dues", "due", "balance", "amount", "money", "invoice", "invoices", "bill",
    "bills", "issued", "current", "currently", "now", "today", "all", "the", "a", "an",
  ])
  const tokens = search.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean)
  return tokens.length > 0 && tokens.every((t) => generic.has(t))
}

/**
 * Business Development routing for the keyword planner. BD entities (company, enquiry, quotation,
 * work order, invoice, payment) must never be answered from recruitment leads or recruitment
 * income entries, so a specific BD entity wins over "find"/"income". Generic money totals
 * ("outstanding", "collected this month") stay "income", which reports both ledgers separately.
 */
export function bdHeuristicPlan(raw: string): Plan | null {
  const q = raw.toLowerCase()
  const explicit = /\b(bd|business development)\b/.test(q)
  let search = bdSearch(raw)
  // A named non-invoice entity keeps its own pending meaning ("quotations awaiting approval",
  // "pending BD enquiries"); money-awaiting wording only hijacks when no such entity is named.
  const otherEntity = /\b(quotation|quote|work orders?|enquiry|enquiries|inquiry|inquiries)s?\b/.test(q)
  // "Awaiting payment" is unpaid; "awaiting approval/response" on a quote/enquiry is pending.
  // The same balance is also asked as pending payment/collection, yet/still to collect,
  // to be collected/received, receivables or dues.
  const awaitingPayment =
    /\b(awaiting|waiting)\b[^?]*\b(payment|pay|invoice|bill|money|collection|receipt)\b/.test(q) ||
    /\b(payment|invoice|bill)s?\b[^?]*\bawaiting\b/.test(q) ||
    (!otherEntity &&
      (/\bpending\b[^?]*\b(payment|collection|amount)s?\b/.test(q) ||
        /\b(payment|collection|amount)s?\b[^?]*\bpending\b/.test(q) ||
        /\b(yet|still)\s+to\s+(collect|receive|pay|be\s+(collected|received|paid))\b/.test(q) ||
        /\bto\s+be\s+(collected|received)\b/.test(q) ||
        /\b(balance|amount|money)\s+to\s+collect\b/.test(q)))
  const partialPaid = /\bpartial(ly)?\s+(paid|payment)\b|\bpart[-\s]paid\b/.test(q)
  if (partialPaid) {
    // "partially" is not a name: with a company it is that company's unpaid balance, without
    // one it is the computed "Partially paid" display status (retrieve matches it exactly).
    const named = search?.replace(/\bpartial(ly)?\b/gi, " ").replace(/\s+/g, " ").trim()
    search = named || "Partially paid"
  }
  // "Acme balance / dues / receivable" asks that company's unpaid BD balance, not a lead record.
  const balanceAsk = !!search && search !== "Partially paid" && /\b(balance|dues|receivables?)\b/.test(q) && !/\bbalance sheet\b/.test(q)
  const bdFilter: Plan["bdFilter"] = /\boverdue\b/.test(q)
    ? "overdue"
    : /\b(unpaid|outstanding|owes?|owed|owing|still due|balance due|money due|amount due|total due)\b/.test(q) ||
        awaitingPayment ||
        partialPaid ||
        balanceAsk ||
        (explicit && /\b(receivables?|dues)\b/.test(q))
      ? "unpaid"
      : /\b(pending|open|awaiting)\b/.test(q)
        ? "pending"
        : undefined
  // Natural money wording without an entity noun: "how much does Acme owe us", "who owes us
  // money", "did Acme pay us", "money received from Acme" are BD invoice/payment questions.
  const owes =
    /\b(owes?|owed|owing)\b/.test(q) || /\b(who|which compan\w*)\b[^?]*\b(due|outstanding|unpaid|pending|receivables?)\b/.test(q)
  const paidUs =
    /\b(did|has|have)\b[^?]*\b(pay|paid)\b/.test(q) ||
    /\b(money|payment|amount|paid|received)\b[^?]*\bfrom\b/.test(q) ||
    /\breceived from\b/.test(q)
  // A BD money question with no entity noun ("total BD outstanding?", "BD balance due?") is an
  // invoice-balance question, never a company lookup: routing it to "company" retrieved no
  // figure at all, which the model then filled in as ₹0.
  const explicitMoney = explicit && !!bdFilter && !otherEntity
  const kind: Plan["bdKind"] = /\b(quotation|quote)s?\b/.test(q)
    ? "quotation"
    : /\bwork orders?\b/.test(q)
      ? "work_order"
      : /\b(invoice|bill)s?\b/.test(q) || owes || awaitingPayment || balanceAsk || explicitMoney
        ? "invoice"
        : /\bpayments?\b/.test(q) || paidUs
          ? "payment"
          : /\b(enquiry|enquiries|inquiry|inquiries)\b/.test(q) && (explicit || /\bcompan/.test(q) || !!search || !!bdFilter || /\b(new|recent|latest|all|list|show)\b/.test(q))
            ? "enquiry"
            : /\bcompan/.test(q) && (explicit || /\b(client|bd|business)\b/.test(q))
              ? "company"
              : explicit
                ? "company"
                : undefined
  if (!kind) return null
  const plan: Plan = { intent: "bd", bdKind: kind, search, ...(bdFilter ? { bdFilter } : {}) }
  // Quotation/work order are BD-only words; the rest need BD context, a specific record, or a
  // list/filter word ("pending invoices", "unpaid bills", "recent payments", "new enquiries"),
  // otherwise they are the generic recruitment-income / lead questions handled below. A bare
  // money total ("total outstanding", "how much collected") stays "income".
  if (kind === "quotation" || kind === "work_order") return plan
  if (explicit || owes || paidUs || awaitingPayment || balanceAsk) return plan
  if (kind === "invoice" || kind === "payment") {
    if (search || bdFilter) return plan
    if (/\b(list|show|all|recent|latest|any)\b/.test(q) && !/\b(total|how much|collected|income|revenue)\b/.test(q)) return plan
    return null
  }
  if (kind === "enquiry") {
    // Candidate/employer enquiries are recruitment leads, not BD company enquiries.
    if (/\b(candidate|employer|hr service|job seeker|applicant)s?\b/.test(q) && !explicit && !/\bcompan/.test(q)) return null
    if (/\bcompan/.test(q) || bdFilter || /\b(new|recent|latest|all|list|show)\b/.test(q)) return plan
    return null
  }
  return plan
}

/**
 * Money totals must be answered from the retrieved figures verbatim, never re-phrased by the model
 * (it mixed the recruitment and BD ledgers and rounded/invented totals). True for BD invoice
 * outstanding/awaiting/overdue lists and for generic outstanding/awaiting income questions.
 */
const MONEY_WORDING =
  /\b(outstanding|unpaid|overdue|awaiting|waiting|pending|receivables?|dues|owes?|owed|owing|still due|balance due|amount due|total due|yet to (collect|receive|pay)|to be (collected|received)|partial(ly)? paid)\b/i

export function isDeterministicMoneyQuestion(raw: string, plan: Plan): boolean {
  if (plan.intent === "bd" && namedDocument(raw)) return true
  if (plan.intent === "bd" && plan.bdKind === "payment") return INCOME_WORDING.test(raw) || /\b(how much|total|amount|sum)\b/i.test(raw)
  if (plan.intent === "bd") return plan.bdKind === "invoice" && (Boolean(plan.bdFilter) || MONEY_WORDING.test(raw))
  // Collected money too: the model said "there is no BD income" about figures that were there.
  if (plan.intent === "income") return MONEY_WORDING.test(raw) || (INCOME_WORDING.test(raw) && !INCOME_ADVICE.test(raw))
  return false
}

const INCOME_WORDING = /\b(in?co?mes?|incoms?|revenues?|collections?|coll?e?cted|earnings?|earned|turnover)\b/i
/** Asks for more than the amounts: the model may phrase these from the same facts. */
const INCOME_ADVICE = /\b(why|how (can|do|should|could|to)|explain|trend|forecast|predict|advice|suggest|improve|consultants?|expected|proposed|target)\b/i

/** Can be answered word for word whatever the model would plan: asking it first only makes the answer slower. */
export function isIncomeAmountQuestion(raw: string): boolean {
  return INCOME_WORDING.test(raw) && !INCOME_ADVICE.test(raw) && !BD_RECORD.test(raw) && questionKind(raw) !== "how_to"
}
const BD_RECORD = /\b(quotations?|quotes?|work ?orders?|invoices?|bills?|enquir(y|ies)|inquir(y|ies)|compan(y|ies))\b/i

/**
 * A question about income is an income question whatever the model made of it. "BD" in it used to make the keyword planner look for a BD
 * company, and "overview" or "monthly" plans carry recruitment income only.
 */
export function reconcileIncomePlan(question: string, plan: Plan, today = todayFn()): Plan {
  if (!isIncomeAmountQuestion(question) || plan.bdActivity) return plan
  const q = question.toLowerCase()
  const name = nameInIncomeQuestion(question)
  const bd = /\b(bd|business development)\b/.test(q)
  if (plan.intent === "bd" && plan.bdKind === "payment" && plan.search && !isGenericBdMoneySearch(plan.search) && !/\b(income|revenue)\b/.test(q)) return plan
  if (name && bd && !/\brecruitment\b/.test(q)) return { intent: "bd", bdKind: "payment", search: name, ...periodOf(plan) }
  // "Yet to be collected" is a balance; both ledgers' balances are in the income answer as well.
  if (plan.intent === "bd" && MONEY_WORDING.test(question)) return plan
  const dates = datesInQuestion(question, today)
  const named = [...DAY_WORDS, ...PERIOD_WORDS].find(([re]) => re.test(q))?.[1]
  const types = ([["candidate", /\bcandidates?\b/], ["employer", /\bemployers?\b/], ["hr_service", /\bhr\b/]] as const).filter(([, re]) => re.test(q)).map(([t]) => t)
  return {
    intent: "income",
    ...(types.length === 1 && !bd ? { leadType: types[0] } : {}),
    ...(name ? { search: name } : {}),
    ...(dates ? { from: dates.from, to: dates.to } : named ? { period: named } : DATE_WORDS.test(q) ? periodOf(plan) : { period: "all_time" as const }),
  }
}
const periodOf = (plan: Plan): Pick<Plan, "period" | "from" | "to"> => (plan.from && plan.to ? { from: plan.from, to: plan.to } : plan.period ? { period: plan.period } : {})

/**
 * Lead counts must also be answered verbatim from retrieved data: the model re-phrased a plain
 * candidate count as "2 candidates joined" when neither candidate was in the Joined stage.
 * True for count wording about candidates/employers/HR services on a lead lookup intent.
 */
const COUNT_WORDING = /\b(how many|count|number of|total|joined|joining)\b/i
const LEAD_WORDING = /\b(candidate|job seeker|applicant|employer|hr service|lead)s?\b/i

export function isDeterministicCountQuestion(raw: string, plan: Plan): boolean {
  if (plan.bdActivity) return true
  if (plan.intent !== "pipeline" && plan.intent !== "list" && plan.intent !== "overview") return false
  if (!plan.leadType && !LEAD_WORDING.test(raw)) return false
  return COUNT_WORDING.test(raw) || Boolean(plan.stage)
}

/**
 * A count question with no period named ("how many candidates?", "how many joined?") is a
 * current total, not this month's funnel: route it to the all-time list (current stage when a
 * stage is named) so the deterministic summary states the real count and basis. A named period
 * keeps the pipeline plan when a stage is asked for (its summary states the reached-in-period figure); without one the list gives the
 * number dated in that period next to the total. Either way the question's own words decide the scope, not the model's guess.
 */
export function reconcileCountPlan(question: string, plan: Plan, today = todayFn()): Plan {
  if (plan.bdActivity) return plan
  // Exact dates are read here, not by the model, and are not part of what is counted.
  const dates = datesInQuestion(question, today)
  const q = (dates ? question.replace(dates.text, " ") : question).toLowerCase()
  const plain = isPlainLeadCount(q)
  if (!plain && !isDeterministicCountQuestion(question, plan)) return plan
  const leadType: Plan["leadType"] = /\bhr service/.test(q)
    ? "hr_service"
    : /\bemployer/.test(q)
      ? "employer"
      : /\b(candidate|job seeker|applicant)/.test(q)
        ? "candidate"
        : // "How many leads?" is about every kind of lead, unless the conversation gave the model one.
          (plan.leadType ?? (/\blead/.test(q) && plain ? undefined : "candidate"))
  // Nothing in a plain count names a stage or a source: one the model put in ("New Enquiry" for "candidate enquiries") made a total of
  // 4 read as 2. The stage's own name in the question keeps it.
  const invented = plain && !(plan.stage && q.includes(plan.stage.toLowerCase()))
  const stage = (invented ? undefined : plan.stage) ?? (/\bjoin(ed|ing)?\b/.test(q) ? "Joined" : undefined)
  const platform = plain && !/\b(google|meta|other|facebook|instagram)\b/.test(q) ? undefined : plan.platform
  const base = { ...plan, leadType, stage, platform }
  const named = [...DAY_WORDS, ...PERIOD_WORDS].find(([re]) => re.test(q))?.[1]
  // The words decide the period; a date range is the model's only for dates it had to work out ("in November", "since Monday").
  if (dates) Object.assign(base, { period: undefined, from: dates.from, to: dates.to })
  else if (named) Object.assign(base, { period: named, from: undefined, to: undefined })
  else if (!((plan.from || plan.to) && DATE_WORDS.test(q))) Object.assign(base, { period: "all_time", from: undefined, to: undefined })
  // Count wording about rates and funnels ("total conversion this month") stays with the report that has them.
  if (base.period === "all_time" || (!stage && !REPORT_WORDS.test(q))) return { ...base, intent: "list", search: undefined }
  return base
}

const DAY_WORDS: [RegExp, Plan["period"]][] = [
  [/\btoday\b/, "today"],
  [/\byesterday\b/, "yesterday"],
]
const DATE_WORDS =
  /\d|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(mon|tues|wednes|thurs|fri|satur|sun)day\b|\b(days?|weeks?|months?|quarters?|years?|since|between|until|before|after|recent(ly)?|lately)\b/
const REPORT_WORDS = /\b(conversion|converted|funnel|performance|rate|percent(age)?|%)/
/** Words that ask for the number of leads without narrowing which ones. */
const PLAIN_COUNT_FILLER =
  /\b(how many|hw many|what is|what's|whats|count|number|numbers|total|overall|altogether|in all|all time|all|ever|so far|of|the|a|an|our|my|we|i|you|do|does|did|have|has|had|got|get|gotten|received|receive|came|come|in|on|for|from|is|are|was|were|there|there's|exist|added|new|current|currently|now|please|tell|me|show|give|and|system|mis|database|today|yesterday|dated|candidates?|job seekers?|applicants?|employers?|hr services?|leads?|enquir(y|ies)|inquir(y|ies)|records?|entries|only|just|dashboard|page|screen|report|app|software|figures?|kpis?|values?|registered|recorded|entered|saved|within|at the moment|to date|till|until|now|exactly|say|know|want|need|would|like|to|see|can|could|be|been|us|many|much|and|companies|company|clients?|period|between|week|month|year)\b/g

/** "How many candidate enquiries in total?", "total leads today": a count of leads and nothing else in the question. */
function isPlainLeadCount(q: string): boolean {
  if (!/\b(how many|count|number of|total)\b/.test(q) || !LEAD_WORDING.test(q) || /\b(bd|business development)\b/.test(q)) return false
  // "Employer companies" are employers; any other company is a Business Development one.
  if (/\bcompan/.test(q) && !/\bemployers?\b/.test(q)) return false
  let rest = q
  for (const [re] of PERIOD_WORDS) rest = rest.replace(new RegExp(re.source, "g"), " ")
  return !rest.replace(PLAIN_COUNT_FILLER, " ").replace(/[^a-z0-9]+/g, "")
}

/**
 * Reconcile the model planner's plan with the keyword BD routing. A specific BD entity must be
 * answered from that entity even if the model routed it to leads/income — and a BD outstanding /
 * awaiting total must be answered from unpaid invoices even if the model routed it to BD
 * companies, BD payments, or an invoice lookup searching the literal word "BD" (all of which
 * retrieve no figure). Outstanding is a balance as of today, so a model-supplied period is
 * dropped for money totals unless the question asks about invoices issued in that period; a
 * model-resolved company name is kept when the keyword plan found none.
 */
export function reconcileBdPlan(question: string, plan: Plan): Plan {
  const bdPlan = bdHeuristicPlan(question)
  if (!bdPlan) return plan
  const money = bdPlan.bdKind === "invoice" && Boolean(bdPlan.bdFilter)
  if (plan.intent === "bd" && !money) return plan
  const modelSearch = plan.search && !isGenericBdMoneySearch(plan.search) ? plan.search : undefined
  return {
    ...bdPlan,
    search: bdPlan.search ?? modelSearch,
    bdFilter: bdPlan.bdFilter ?? plan.bdFilter,
    period: money && !/\b(issued|invoiced|dated)\b/i.test(question) ? undefined : plan.period,
    contact: plan.contact,
  }
}


/**
 * A named-record lookup ("Show candidate Arun Kumar", "Tell me about candidate Arun Kumar",
 * "details of employer Acme", "Find invoice INV-1") is answered from that record. The keyword
 * planner used to read "show + candidate" as a list and "tell me about" as a concept question,
 * and a model plan could do the same, so the assistant claimed lookup was unavailable while
 * advertising it. Lists/counts/how-tos keep their own routing: plural entity words, filter
 * words (stage/source/period) and count wording are not a name.
 */
const NAMED_LEAD =
  /^(?:please\s+)?(?:(?:show|find|search(?:\s+for)?|look\s+up|open|display|get|give|tell\s+me\s+about|who\s+is)\s+(?:me\s+)?(?:all\s+)?(?:the\s+)?(?:details?\s+of\s+)?|details?\s+of\s+(?:the\s+)?)?(candidate|employer|hr\s+service|job\s+seeker|applicant)\s+(.+)$/i
const NAMED_GENERIC =
  /^(?:please\s+)?(?:find|search\s+for|look\s+up|show\s+me|who\s+is|(?:show|give)\s+(?:me\s+)?(?:all\s+)?(?:the\s+)?details?\s+of|details?\s+of|tell\s+me\s+about)\s+(?:the\s+)?(.+)$/i
/** "Phone number of Arun Thomas", "what stage is Arun Thomas in?": one person's record, asked for by what is wanted from it. */
const NAMED_FACT =
  /^(?:please\s+)?(?:(?:show|find|give|tell|get)\s+(?:me\s+)?)?(?:what(?:'s|\s+is)\s+)?(?:the\s+)?(?:current\s+)?(?:(?:phone|mobile|contact)(?:\s+(?:number|no\.?|details?))?|e-?mail(?:\s+(?:address|id))?|status|stage)\s+(?:of|for)\s+(?:(candidate|employer|hr\s+service)\s+)?(.+)$/i
const NAMED_STAGE = /^(?:what|which)\s+(?:stage|status)\s+is\s+(?:(candidate|employer|hr\s+service)\s+)?(.+?)\s+(?:in|at|on)\s*\??$/i
const NOT_A_NAME =
  /\b(all|list|leads?|enquir(?:y|ies)|inquir(?:y|ies)|how|many|much|count|total|joined|joining|interview|stage|source|google|meta|facebook|instagram|this|last|week|month|year|today|yesterday|performance|conversion|income|collected|payment|invoice|quotation|quote|outstanding|pending|new|recent|latest|weekly|monthly|report|dashboard|overview|target|mis|from|in|for|who|which|what|when|where|why|add|create|import|delete|edit|update)\b/i

function cleanNamedSearch(raw: string): string | undefined {
  const search = raw
    .replace(/[?.!]+$/g, "")
    .replace(/^(?:named|called|by\s+the\s+name\s+of|with\s+the\s+name)\s+/i, "")
    .replace(/\b(?:all\s+)?(?:details?|record|profile|information|info|contact(?:\s+details?)?|phone|email|status|stage)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim()
  if (!search || search.length > 80 || NOT_A_NAME.test(search)) return undefined
  return search
}

/** A document number with its usual prefix, whatever comes before it: "INV-2026-001", "QA-HUNT-INV-1", "WO/2026/7", "QT0412". */
const DOC_NUMBER = /(?<![\w/-])(?:[A-Z0-9]+[-/])*?(INV|QTN|QT|QUO|WO|PAY)(?=[-/]?[A-Z0-9/-]*\d)[-/]?[A-Z0-9]+(?:[-/][A-Z0-9]+)*(?![\w])/gi
/** The same without a digit, in capitals only ("INV-BD-PAID"): "pay-out" is a word. */
const DOC_CODE = /(?<![\w/-])(?:[A-Z0-9]+[-/])*?(INV|QTN|QT|QUO|WO|PAY)-[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*(?![\w])/g
/** A number in the customer's own format, named by the word before it: "invoice 1042", "quotation no. QA/26/17", "payment UTR12345". */
const NAMED_DOC =
  /\b(invoice|bill|quotation|quote|work\s*order|payment)\s+(?:(?:no|number|ref|reference|id)\b\.?\s*)?[#:]?\s*((?=[\w/-]*\d)[A-Z0-9]+(?:[-/][A-Z0-9]+)*)(?![\w])(?!\s*(?:[-–]\s*\d|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|days?|weeks?|months?|years?)\b))/gi

/**
 * The one BD document a question names by its number. Everything asked about it ("is it paid?", "how much is outstanding on INV-7?") is
 * answered from that record: read as a total, a paid invoice came back as "₹0 across 0 invoices", and "tell me about INV-7" as a guide.
 */
export function namedDocument(question: string): { bdKind: NonNullable<Plan["bdKind"]>; search: string } | null {
  if (/\bhow\s+(?:do|can|to|should|does)\b|\b(?:list|compare|between)\b/i.test(question)) return null
  const found = new Map<string, { bdKind: NonNullable<Plan["bdKind"]>; search: string }>()
  const add = (word: string, number: string) => {
    // "Invoices 2026" names a year, "payment 21/12/2026" a day.
    if (/^(?:19|20)\d\d$/.test(number) || /^\d{1,4}[-/]\d{1,2}(?:[-/]\d{1,4})?$/.test(number)) return
    const bdKind = /^(?:inv|bill)/i.test(word) ? "invoice" : /^q/i.test(word) ? "quotation" : /^w/i.test(word) ? "work_order" : "payment"
    if (!found.has(number.toLowerCase())) found.set(number.toLowerCase(), { bdKind, search: number })
  }
  // The entity word decides over the prefix: "payment INV-7-ADV" is a payment.
  for (const m of question.matchAll(NAMED_DOC)) add(m[1], m[2])
  for (const m of question.matchAll(DOC_NUMBER)) add(m[1], m[0])
  for (const m of question.matchAll(DOC_CODE)) add(m[1], m[0])
  return found.size === 1 ? [...found.values()][0] : null
}

export function namedRecordPlan(question: string): Plan | null {
  const q = question.trim().replace(/\s+/g, " ") // NAMED_STAGE takes seconds on a long run of spaces
  const doc = namedDocument(q)
  if (doc) return { intent: "bd", ...doc }
  const fact = NAMED_FACT.exec(q) ?? NAMED_STAGE.exec(q)
  if (fact && !/\b(quotation|quote|work\s+order|invoice|bill|payment|enquiry|enquiries|company|companies)\b/i.test(q)) {
    const search = cleanNamedSearch(fact[2])
    const leadType = !fact[1] ? undefined : /hr/i.test(fact[1]) ? "hr_service" : /employer/i.test(fact[1]) ? "employer" : "candidate"
    if (search) return { intent: "find", leadType, search, contact: /\b(phone|mobile|contact|e-?mail)\b/i.test(q) || undefined }
  }
  if (/\b(how\s+(?:many|much|do|to)|count|number\s+of|total)\b/i.test(q)) return null
  const contact = /\b(phone|email|contact|all details)\b/i.test(q) || undefined
  const lead = NAMED_LEAD.exec(q)
  if (lead) {
    const search = cleanNamedSearch(lead[2])
    if (!search) return null
    const leadType = /hr/i.test(lead[1]) ? "hr_service" : /employer/i.test(lead[1]) ? "employer" : "candidate"
    return { intent: "find", leadType, search, contact }
  }
  const generic = NAMED_GENERIC.exec(q)
  if (generic && !/\b(quotation|quote|work\s+order|invoice|bill|payment|enquiry|enquiries|company|companies)\b/i.test(q)) {
    const search = cleanNamedSearch(generic[1])
    if (search) return { intent: "find", search, contact }
  }
  return null
}

const PRONOUN = /^(?:him|her|them|it|this|that|he|she|they|this one|that one|(?:his|her|their|its)\b.*)$/i
/** Words that can stand capitalised beside a name without being part of it ("Is Arun Thomas…", "Show Arun Thomas"). */
const LEADING_WORD =
  /^(?:please|show|find|search|look|open|display|get|give|tell|is|was|has|did|does|do|can|could|when|where|what|which|who|how|the|a|an|and|about|for|of|candidate|employer|lead|mr|mrs|ms|dr)\.?\s+/i

/** The full name written in the question ("Is Arun Thomas joined?"), or undefined. */
function writtenName(question: string): string | undefined {
  for (const m of question.matchAll(/(?<![\w-])\p{Lu}[\p{L}'’.-]*(?:\s+\p{Lu}[\p{L}'’.-]*)+/gu)) {
    let name = m[0].replace(/[.'’]+$/, "").replace(/['’]s$/, "")
    while (LEADING_WORD.test(name)) name = name.replace(LEADING_WORD, "")
    if (/\s/.test(name) && !/\b(meptor|mis|business development|crm|hr)\b/i.test(name)) return name
  }
  return undefined
}

/**
 * The question's own named-record wording wins over a model/keyword plan that listed or explained instead, and the name that is looked up
 * is the one the question gives: a model that shortened "Arun Thomas" to "Thomas" brought back Joel Thomas.
 */
export function reconcileNamedPlan(question: string, plan: Plan): Plan {
  const named = namedRecordPlan(question)
  if (!named) {
    const name = plan.intent === "find" ? writtenName(question) : undefined
    return name ? { ...plan, search: name } : plan
  }
  if (named.intent === "bd") return named
  if (plan.intent === "find" && plan.search)
    return {
      ...plan,
      // "Show candidate him": only then does the conversation, read by the model, know who is meant.
      search: PRONOUN.test(named.search!) ? plan.search : named.search,
      leadType: named.leadType ?? plan.leadType,
      contact: plan.contact ?? named.contact,
    }
  return named
}

/** Keyword fallback planner. Only uses the latest question. */
export function heuristicPlan(messages: ChatMessage[], stageLabels: Record<string, string[]>): Plan {
  const raw = messages.at(-1)?.content ?? ""
  if (isSmallTalk(raw)) return { intent: "help" }
  const named = namedRecordPlan(raw)
  if (named) return named
  const kind = questionKind(raw)
  if (kind === "how_to" || kind === "concept") return { intent: "help" }
  const q = raw.toLowerCase()
  const period = PERIOD_WORDS.find(([re]) => re.test(q))?.[1]
  const leadType: Plan["leadType"] = /\bhr service|payroll|compliance|consult/.test(q)
    ? "hr_service"
    : /\bemployer|compan|client/.test(q)
      ? "employer"
      : /\bcandidate|job seeker|applicant/.test(q)
        ? "candidate"
        : undefined
  const platform: Plan["platform"] = /\bgoogle\b/.test(q) ? "google" : /\bmeta\b|facebook|instagram/.test(q) ? "meta" : undefined
  const labels = (leadType ? stageLabels[leadType] : Object.values(stageLabels).flat()) ?? []
  const stage =
    labels.find((l) => q.includes(l.toLowerCase())) ??
    (/\bjoin(ed|ing)?\b/.test(q) ? "Joined" : /\binterview/.test(q) ? "Interview" : undefined)
  const contact = /\b(phone|email|contact|all details)\b/.test(q) || undefined
  const base = { leadType, platform, period, contact }
  const bd = bdHeuristicPlan(raw)
  // Outstanding/awaiting is a balance as of today: "total BD outstanding this month" must not
  // shrink to invoices dated this month (older unpaid invoices are still outstanding).
  if (bd)
    return {
      ...bd,
      period: bd.bdKind === "invoice" && bd.bdFilter && !/\b(issued|invoiced|dated)\b/i.test(raw) ? undefined : period,
      contact,
    }
  // Follow-up to a BD question ("Show BD invoice INV-1" → "what about Acme?"): keep the same
  // BD entity, search the new name. Only for short follow-up wording, never a fresh topic.
  const previous = [...messages.slice(0, -1)].reverse().find((m) => m.role === "user")?.content
  const previousBd = previous ? bdHeuristicPlan(previous) : null
  if (previousBd && /^\s*(and|what about|how about|same for|also)\b/i.test(raw)) {
    const followSearch = bdSearch(raw.replace(/^\s*(and|what about|how about|same for|also)\b/i, " "))
    if (followSearch) return { ...previousBd, search: followSearch, period, contact }
  }

  if (/\bweekly\b/.test(q)) return { intent: "weekly", ...base }
  if (/\bmonthly (mis|report)\b/.test(q)) return { intent: "monthly", ...base }
  if (/\bincome|collected|invoice|revenue|target|payment|outstanding|awaiting|unpaid|overdue|receivables?|dues|balance/.test(q))
    return { intent: "income", ...base }
  if (/\bsource performance|by source|google vs|meta vs/.test(q)) return { intent: "sources", ...base }
  if (leadType === "hr_service" && /\bperformance|service-wise|non-conversion|reason/.test(q)) return { intent: "hr_services", ...base }
  if (/\bhow many|count|number of|performance|funnel|conversion/.test(q)) return { intent: "pipeline", ...base, stage }
  if (stage || ((leadType || platform) && /\b(which|list|all|show)\b/.test(q))) return { intent: "list", ...base, stage }
  const search = raw
    .replace(/[?.!]/g, " ")
    .replace(
      /\b(please|show|me|find|search|for|look|up|get|all|the|details|detail|of|about|who|is|record|records|candidate|candidates|employer|employers|lead|leads|company|give|ne|tell|display|list|info|information|contact|phone|email|full|complete|every|whole)\b/gi,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim()
  if (search && search.length <= 60) return { intent: "find", ...base, search }
  return { intent: "overview", ...base }
}

const ACTIVITY_WORDS: [RegExp, BdActivity][] = [
  [/\b(sent|send|issued|shared)\b/, "sent"],
  [/\b(accepted|approved|won)\b/, "accepted"],
  [/\b(rejected|declined|lost|refused)\b/, "rejected"],
  [/\b(created|made|raised|prepared|drafted|new|added)\b/, "created"],
]
/** Everything such a question may contain besides the activity and the dates. A word left over is a name or a filter: not a plain count. */
const ACTIVITY_FILLER =
  /\b(how many|how much|what is|what's|whats|what|were|was|are|is|have|has|had|been|be|did|do|does|we|us|you|our|the|a|an|of|in|on|for|from|to|by|during|within|between|dated|marked as|marked|as|count|number|numbers|no|total|overall|altogether|all|all time|ever|so far|please|tell|me|show|give|list|and|bd|business development|quotations?|quotes?|clients?|period|week|weekly|month|monthly|report|mis|today|yesterday|already|out|sent|send|issued|shared|accepted|approved|won|rejected|declined|lost|refused|created|made|raised|prepared|drafted|new|added)\b/g

/**
 * "Quotes sent 21–27 Dec", "how many quotations were accepted this week?": a count from the quotations' status history, the one the Weekly
 * and Monthly MIS print. It used to look for a quotation called "sent 21–27 Dec" and answered 0.
 */
export function reconcileQuotationActivity(question: string, plan: Plan, today = todayFn()): Plan {
  const dates = datesInQuestion(question, today)
  const q = (dates ? question.replace(dates.text, " ") : question).toLowerCase()
  if (!/\b(quotation|quote)s?\b/.test(q) || /\b(amount|value|worth|money|pending|awaiting|open)\b/.test(q)) return plan
  const named = [...DAY_WORDS, ...PERIOD_WORDS].find(([re]) => re.test(q))?.[1]
  const period = named ?? (/\bweekly\b/.test(q) ? "this_week" : /\bmonthly\b/.test(q) ? "this_month" : undefined)
  const said = ACTIVITY_WORDS.find(([re]) => re.test(q))?.[1]
  const counted = /\b(how many|count|number of|total)\b/.test(q)
  // "New quotations" or "quotations this week" on their own ask for the list.
  if (said ? said === "created" && !counted : !(counted && (dates || period))) return plan
  let rest = q
  for (const [re] of [...DAY_WORDS, ...PERIOD_WORDS]) rest = rest.replace(new RegExp(re.source, "g"), " ")
  if (rest.replace(ACTIVITY_FILLER, " ").replace(/[^a-z0-9]+/g, "")) return plan
  return {
    intent: "bd",
    bdKind: "quotation",
    bdActivity: said ?? "created",
    ...(dates ? { from: dates.from, to: dates.to } : { period: period ?? "all_time" }),
  }
}

/** The plan that is run: the model's (or the keyword planner's), corrected by the question's own words. */
export function finalPlan(question: string, plan: Plan, today = todayFn()): Plan {
  return reconcileNamedPlan(question, reconcileIncomePlan(question, reconcileCountPlan(question, reconcileQuotationActivity(question, reconcileBdPlan(question, plan), today), today), today))
}
