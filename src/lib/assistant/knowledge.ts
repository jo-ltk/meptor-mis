/**
 * Offline help guide for the Meptor AI Assistant (client-safe, no network, no AI).
 *
 * `knowledge-base.json` holds step-by-step guides ("How do I add a user?", "What is a work order?").
 * `searchKnowledge` ranks them with a small keyword index (synonyms + light stemming + IDF weighting),
 * so "how can I create a login for a new employee" finds the "Add a user" guide without any model.
 *
 * The server answers confident matches straight from the guide (works with the AI offline), passes the
 * closest guides to the model as reference when it is not sure, and the chat widget uses the same
 * search in the browser when the server cannot be reached at all.
 *
 * To add or change an answer, edit knowledge-base.json – no code change needed.
 */
import { pathHiddenForProfile, type ClientProfile } from "@/lib/client-profile"
import { NAV } from "@/lib/nav"
import { can, type Permission, type Role } from "@/lib/permissions"
import data from "./knowledge-base.json"

export type KnowledgeLink = { label: string; href: string }
export type KnowledgeEntry = {
  id: string
  title: string
  category: string
  /** Words and short phrases people may use for this topic. */
  keywords: string[]
  /** Example questions this guide answers. */
  questions: string[]
  /** Markdown answer (bold, bullets, numbered steps). */
  answer: string
  links?: KnowledgeLink[]
  /** Permission needed to do what the guide describes (a note is added for users without it). */
  permission?: Permission
}

/**
 * The recruitment-client profile has no Business Development module, so its guides are not offered there.
 * This file also runs in the browser, so callers pass the profile; it never reads the environment itself.
 */
export function knowledgeVisible(e: Pick<KnowledgeEntry, "id" | "category">, profile: ClientProfile = "full"): boolean {
  return profile !== "recruitment" || (e.category !== "Business Development" && e.id !== "bd-flow")
}

export const KNOWLEDGE: KnowledgeEntry[] = (data as { entries: KnowledgeEntry[] }).entries

// ───────────────────────────── text normalisation
const PHRASES: [RegExp, string][] = [
  [/\b(log|sign)\s?(in|on)\b|\blogin\b|\bsignin\b/g, " signin "],
  [/\b(log|sign)\s?(out|off)\b|\blogout\b|\bsignout\b/g, " signout "],
  [/\bwork\s?orders?\b/g, " workorder "],
  [/\bfollow[\s-]?ups?\b/g, " followup "],
  [/\bstep[\s-]by[\s-]step\b/g, " "],
  [/\bhr services?\b/g, " hrservice "],
  [/\bjob\s?seekers?\b/g, " candidate "],
  [/\bfinancial year\b|\bfiscal year\b/g, " fy "],
  [/\bdark mode\b|\blight mode\b/g, " theme "],
  [/\bai\b|\bchat\s?bot\b|\bassistant\b/g, " assistant "],
]

const STOP = new Set(
  "step steps stepwise procedure process detail details exactly a an the i me my we our us you your it its this that these those is are was were be been am do does did done to of in on at for by with from into about as and or so if then than can could should would will shall may might must please tell give show explain guide help want need know let get got way how what where which who whom why when there here some any all also just only one ok okay hi hello hey thanks thank kindly sir madam like using use used".split(
    " ",
  ),
)

const SYNONYMS: Record<string, string> = {
  // people who sign in to the MIS
  employee: "user",
  staff: "user",
  member: "user",
  colleague: "user",
  teammate: "user",
  account: "user",
  worker: "user",
  // actions
  create: "add",
  creat: "add",
  new: "add",
  register: "add",
  insert: "add",
  enter: "add",
  make: "add",
  onboard: "add",
  invite: "add",
  put: "add",
  capture: "add",
  remove: "delete",
  erase: "delete",
  discard: "delete",
  cancel: "delete",
  deactivate: "disable",
  deactivat: "disable",
  block: "disable",
  suspend: "disable",
  ban: "disable",
  lock: "disable",
  activate: "enable",
  unblock: "enable",
  unban: "enable",
  reactivate: "enable",
  update: "edit",
  chang: "edit",
  change: "edit",
  modify: "edit",
  amend: "edit",
  correct: "edit",
  fix: "edit",
  rename: "edit",
  alter: "edit",
  download: "export",
  extract: "export",
  print: "export",
  pdf: "export",
  upload: "import",
  spreadsheet: "excel",
  xlsx: "excel",
  xls: "excel",
  sheet: "excel",
  workbook: "excel",
  pwd: "password",
  passcode: "password",
  passwd: "password",
  forgot: "reset",
  forget: "reset",
  reset: "reset",
  permission: "role",
  access: "role",
  right: "role",
  privilege: "role",
  admin: "administrator",
  administrat: "administrator",
  applicant: "candidate",
  jobseeker: "candidate",
  seeker: "candidate",
  cv: "candidate",
  resume: "candidate",
  client: "company",
  customer: "company",
  organisation: "company",
  organization: "company",
  firm: "company",
  business: "company",
  quote: "quotation",
  estimate: "quotation",
  proposal: "quotation",
  offer: "quotation",
  bill: "invoice",
  billing: "invoice",
  pay: "payment",
  paid: "payment",
  receipt: "payment",
  collection: "payment",
  collect: "payment",
  receiv: "payment",
  receive: "payment",
  inquiry: "enquiry",
  inquir: "enquiry",
  enquir: "enquiry",
  requirement: "enquiry",
  request: "enquiry",
  todo: "task",
  reminder: "followup",
  target: "target",
  goal: "target",
  budget: "target",
  revenue: "income",
  earning: "income",
  sale: "income",
  turnover: "income",
  money: "income",
  history: "history",
  audit: "audit",
  trail: "audit",
  activity: "audit",
  setting: "setting",
  configur: "setting",
  configure: "setting",
  config: "setting",
  setup: "setup",
  preference: "setting",
  weekly: "weekly",
  week: "weekly",
  monthly: "monthly",
  month: "monthly",
  dashboard: "dashboard",
  home: "dashboard",
  overview: "dashboard",
  filter: "filter",
  search: "search",
  find: "search",
  look: "search",
  locate: "search",
  stage: "stage",
  status: "stage",
  pipeline: "pipeline",
  funnel: "pipeline",
  source: "source",
  platform: "source",
  google: "source",
  meta: "source",
  facebook: "source",
  instagram: "source",
  campaign: "source",
}

function stem(w: string): string {
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y"
  if (w.length > 4 && /(ss|x|ch|sh)es$/.test(w)) return w.slice(0, -2)
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1)
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3)
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2)
  return w
}

function canon(w: string): string {
  const s = stem(w)
  return SYNONYMS[w] ?? SYNONYMS[s] ?? s
}

/** Normalised, de-duplicated content words of a text. */
export function tokens(text: string): string[] {
  let t = ` ${text.toLowerCase().replace(/[’']/g, "")} `
  for (const [re, rep] of PHRASES) t = t.replace(re, rep)
  const out = new Set<string>()
  for (const raw of t.split(/[^a-z0-9]+/)) {
    if (!raw || raw.length < 2 || STOP.has(raw)) continue
    const c = canon(raw)
    if (c && !STOP.has(c)) out.add(c)
  }
  return [...out]
}

// ───────────────────────────── index (built once per profile)
type Indexed = { entry: KnowledgeEntry; weights: Map<string, number>; questionKeys: Set<string> }

/** The title outranks keywords and examples, so ties go to the guide that is actually about that topic. */
const WEIGHT = { title: 1, keyword: 0.9, question: 0.8, category: 0.5, answer: 0.25 }

function buildIndex(entries: KnowledgeEntry[]) {
  const docs: Indexed[] = entries.map((entry) => {
    const weights = new Map<string, number>()
    const add = (text: string, w: number) => {
      for (const t of tokens(text)) weights.set(t, Math.max(weights.get(t) ?? 0, w))
    }
    add(entry.answer, WEIGHT.answer)
    add(entry.category, WEIGHT.category)
    for (const q of entry.questions) add(q, WEIGHT.question)
    for (const k of entry.keywords) add(k, WEIGHT.keyword)
    add(entry.title, WEIGHT.title)
    return { entry, weights, questionKeys: new Set(entry.questions.map((q) => tokens(q).sort().join(" "))) }
  })
  // IDF from the strongly-weighted fields only (answers mention many common words).
  const df = new Map<string, number>()
  for (const d of docs) for (const [t, w] of d.weights) if (w >= WEIGHT.question) df.set(t, (df.get(t) ?? 0) + 1)
  const n = docs.length
  const idf = (t: string) => Math.log(1 + n / ((df.get(t) ?? 0) + 0.5))
  return { docs, idf }
}

const indexes: Partial<Record<ClientProfile, ReturnType<typeof buildIndex>>> = {}
const getIndex = (profile: ClientProfile) => (indexes[profile] ??= buildIndex(KNOWLEDGE.filter((e) => knowledgeVisible(e, profile))))

export type KnowledgeHit = { entry: KnowledgeEntry; score: number }

/** Rank guides for a question. Score is 0–1: the share of the question's (IDF-weighted) words a guide covers. */
export function searchKnowledge(
  question: string,
  { limit = 3, preferCategory, profile = "full" }: { limit?: number; preferCategory?: string; profile?: ClientProfile } = {},
): KnowledgeHit[] {
  const q = tokens(question)
  if (!q.length) return []
  const { docs, idf } = getIndex(profile)
  const total = q.reduce((sum, t) => sum + idf(t), 0)
  const key = [...q].sort().join(" ")
  return docs
    .map((d) => {
      let s = 0
      for (const t of q) s += idf(t) * (d.weights.get(t) ?? 0)
      let score = s / total
      if (d.questionKeys.has(key)) score = Math.max(score, 1.05) // same words as a listed example question: always wins
      if (preferCategory && d.entry.category === preferCategory) score *= 1.15 // may exceed 1: it only reorders
      return { entry: d.entry, score: Math.round(score * 1000) / 1000 }
    })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

// ───────────────────────────── question type
/** "How do I…", "steps to…", "where can I…": clearly asking how to use the system. */
const HOW_TO =
  /\b(how (do|can|should|would|could|will|to|does|did)|how i\b|step|steps|procedure|process (for|to|of)|tutorial|instructions?|walk me through|guide me|show me how|teach me|way to|where (do|can|should|is|are|to) (i|we)?|where is|where are|can i|can we|could i|is it possible|am i able|unable to|not able to|cannot|can't|cant|how come|why (can't|cant|cannot|is|does|do))\b/
/** "What is…", "explain…", "meaning of…": a concept question. */
const CONCEPT = /\b(what (is|are|does|do)( a| an| the)?|explain|meaning of|define|definition|difference between|tell me about)\b/
/** Signs the user wants figures or records rather than instructions. */
const DATA =
  /\b(how many|how much|count|total|number of|list (all|the|of)|find|search for|look up|details of|(show|open|display|give)( me)? (the|this|last|my|all|our)|this (week|month|quarter|year)|last (week|month|quarter|year)|today|yesterday|ytd|fytd|since|between|\d{4}-\d{2}|joined|top \d+)\b/

export function questionKind(question: string): "how_to" | "concept" | "data" | "other" {
  const q = question.toLowerCase()
  if (HOW_TO.test(q)) return "how_to"
  if (DATA.test(q)) return "data"
  if (CONCEPT.test(q)) return "concept"
  return "other"
}

/** Vague follow-ups ("give me the steps", "how do I do that?") need the previous question for context. */
const VAGUE =
  /^(ok(ay)?[, ]*)?(so )?(please )?(give|tell|show|explain)?( me)?( the)?( full| detailed| exact)? ?(steps?|step by step|how|details?|procedure|process|more|again)?( so i can do it| to do (it|that|this)| for (it|that|this)| please)?[.?! ]*$|\b(do (it|that|this)|that one|this one)\b/

export const KNOWLEDGE_CONFIDENT = 0.5

/** Search, preferring the "Concepts" guides for "what is…" questions. */
export function rankGuides(question: string, profile: ClientProfile = "full"): KnowledgeHit[] {
  return searchKnowledge(question, { preferCategory: questionKind(question) === "concept" ? "Concepts" : undefined, profile })
}

export type KnowledgeAnswer = { entry: KnowledgeEntry; score: number; related: KnowledgeEntry[] }

/**
 * Decide whether the help guide answers this question on its own.
 * Data questions ("how many candidates joined this month?") are left to the MIS lookup.
 */
export function answerFromKnowledge(question: string, previousQuestion?: string, profile: ClientProfile = "full"): KnowledgeAnswer | null {
  const kind = questionKind(question)
  let hits = rankGuides(question, profile)
  let effectiveKind = kind
  if (
    (!hits.length || hits[0].score < KNOWLEDGE_CONFIDENT) &&
    previousQuestion &&
    (VAGUE.test(question.toLowerCase().trim()) || tokens(question).length <= 2)
  ) {
    const combined = searchKnowledge(`${previousQuestion} ${question}`, { profile })
    if (combined[0] && combined[0].score > (hits[0]?.score ?? 0)) {
      hits = combined
      const prevKind = questionKind(previousQuestion)
      if (effectiveKind !== "how_to" && prevKind !== "data") effectiveKind = prevKind === "other" ? "how_to" : prevKind
    }
  }
  const top = hits[0]
  if (!top) return null
  // Plain requests ("weekly MIS report") usually want data: only an exact example question counts.
  const needed =
    effectiveKind === "how_to" ? KNOWLEDGE_CONFIDENT : effectiveKind === "concept" ? 0.6 : effectiveKind === "other" ? 1.05 : Infinity
  if (top.score < needed) return null
  const related = hits
    .slice(1)
    .filter((h) => h.score >= Math.max(0.35, top.score * 0.7))
    .map((h) => h.entry)
  return { entry: top.entry, score: top.score, related }
}

/** The answer text for a guide, with a role note when the user cannot do it themselves. */
export function formatKnowledgeAnswer(a: KnowledgeAnswer, role?: Role | null): string {
  const parts = [a.entry.answer.trim()]
  if (role && a.entry.permission && !can(role, a.entry.permission)) {
    parts.push(
      "**Note:** your role cannot do this. Please ask an Administrator (or an MIS Manager, where allowed) to do it for you, or to change your role.",
    )
  }
  if (a.related.length) parts.push(`**Related:** ${a.related.map((e) => e.title).join(", ")} – just ask.`)
  return parts.join("\n\n")
}

/** Compact excerpts of the closest guides, given to the model as reference material. */
export function knowledgeContext(question: string, previousQuestion?: string, profile: ClientProfile = "full", limit = 3): KnowledgeEntry[] {
  const hits = searchKnowledge(previousQuestion ? `${previousQuestion} ${question}` : question, { limit, profile })
  const own = searchKnowledge(question, { limit, profile })
  const seen = new Set<string>()
  return [...own, ...hits]
    .filter((h) => h.score >= 0.25)
    .sort((a, b) => b.score - a.score)
    .map((h) => h.entry)
    .filter((e) => !seen.has(e.id) && (seen.add(e.id), true))
    .slice(0, limit)
}

/** Pages that are not in the sidebar, with the permission they need. */
const PAGE_PERMISSION: Record<string, Permission> = {
  "/dashboard/candidates/new": "imports:manage",
  "/dashboard/payments/new": "bd:finance",
  "/dashboard/business-development/settings": "bd:settings",
}

/** Guide links this role may open (the sidebar's rule for each page); unknown pages are dropped. */
export function linksForRole(
  links: KnowledgeLink[] | undefined,
  role: Role | null | undefined,
  profile: ClientProfile = "full",
): KnowledgeLink[] {
  return (links ?? []).filter((l) => {
    const path = l.href.split("?")[0]
    if (pathHiddenForProfile(profile, path)) return false
    let permission: Permission | undefined = PAGE_PERMISSION[path]
    if (!permission) {
      let best = -1
      for (const g of NAV)
        for (const i of g.items)
          if ((path === i.href || (i.href !== "/dashboard" && path.startsWith(i.href + "/"))) && i.href.length > best) {
            best = i.href.length
            permission = i.permission
          }
    }
    // Fail closed: an unknown role (e.g. widget rendered without one) gets no page links.
    return !!permission && !!role && can(role, permission)
  })
}

/** Guide titles grouped by category – the "what can I ask?" list for offline replies. */
export function knowledgeTopics(max = 8, profile: ClientProfile = "full"): string[] {
  return KNOWLEDGE.filter((e) => e.category !== "Concepts" && knowledgeVisible(e, profile))
    .slice(0, max)
    .map((e) => e.title)
}
