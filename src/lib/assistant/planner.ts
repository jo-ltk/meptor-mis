/**
 * Turns a question into a Plan: which predefined, read-only lookup to run and with which filters.
 * The model only fills in this small JSON shape (validated with Zod); it never writes SQL or URLs.
 * `heuristicPlan` is the keyword fallback used when the AI service is unavailable or returns junk.
 */
import type { ChatMessage, Plan } from "./schema"
import { PlanSchema } from "./schema"
import { questionKind } from "./knowledge"
import { isSmallTalk } from "./smalltalk"

export function plannerPrompt(today: string, stageLabels: Record<string, string[]>): string {
  return [
    "You route questions for Meptor MIS, a read-only HR recruitment reporting system.",
    "Reply with ONE JSON object and nothing else. Never answer the question itself.",
    "",
    'Shape: {"intent": ..., "search"?: string, "leadType"?: "candidate"|"employer"|"hr_service", "platform"?: "google"|"meta"|"other", "stage"?: string, "period"?: string, "from"?: "YYYY-MM-DD", "to"?: "YYYY-MM-DD", "contact"?: boolean}',
    "",
    "intent values:",
    '- "find": look up specific people or companies by name or CRM ID. Put the name/ID in "search" (without words like show/find/details).',
    '- "list": list leads matching filters (type, source platform, stage, period). E.g. "candidates in interview stage", "employer leads from Google", "candidates who joined last month".',
    '- "pipeline": counts / funnel / recruitment performance / conversion for a period. E.g. "how many candidates joined this month".',
    '- "income": collected, invoiced, expected income, targets, outstanding (recruitment income and BD invoice outstanding are reported separately).',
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
    return parsed.success ? parsed.data : null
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

/** Keyword fallback planner. Only uses the latest question. */
export function heuristicPlan(messages: ChatMessage[], stageLabels: Record<string, string[]>): Plan {
  const raw = messages.at(-1)?.content ?? ""
  if (isSmallTalk(raw)) return { intent: "help" }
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

  if (/\bweekly\b/.test(q)) return { intent: "weekly", ...base }
  if (/\bmonthly (mis|report)\b/.test(q)) return { intent: "monthly", ...base }
  if (/\bincome|collected|invoice|revenue|target|payment|outstanding/.test(q)) return { intent: "income", ...base }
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
