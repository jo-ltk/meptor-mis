/** Request, plan and stream-event shapes for the AI assistant (client-safe, validated with Zod). */
import { z } from "zod"
import { LEAD_TYPES, PLATFORMS } from "@/lib/domain"
import { isApprovedHref } from "./links"

// ───────────────────────────── request
export const MAX_QUESTION_CHARS = 1000
export const MAX_HISTORY_MESSAGES = 10
export const MAX_HISTORY_CHARS = 4000

export const ChatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(MAX_HISTORY_CHARS),
})
export type ChatMessage = z.infer<typeof ChatMessageSchema>

export const ChatRequestSchema = z
  .object({ messages: z.array(ChatMessageSchema).min(1).max(MAX_HISTORY_MESSAGES) })
  .refine((r) => r.messages.at(-1)?.role === "user", { message: "The last message must be the question." })
  .refine((r) => (r.messages.at(-1)?.content.length ?? 0) <= MAX_QUESTION_CHARS, {
    message: `Please keep questions under ${MAX_QUESTION_CHARS} characters.`,
  })

// ───────────────────────────── plan (what the server should look up)
export const INTENTS = ["find", "list", "pipeline", "income", "bd", "weekly", "monthly", "sources", "hr_services", "overview", "help"] as const

/** Business Development entity a "bd" plan must retrieve — never a recruitment lead/income row. */
export const BD_KINDS = ["company", "enquiry", "quotation", "work_order", "invoice", "payment"] as const
export type BdKind = (typeof BD_KINDS)[number]
export type Intent = (typeof INTENTS)[number]

export const PLAN_PERIODS = [
  "today",
  "yesterday",
  "this_week",
  "last_week",
  "this_month",
  "last_month",
  "this_quarter",
  "fytd",
  "last_12_months",
  "all_time",
] as const
export type PlanPeriod = (typeof PLAN_PERIODS)[number]

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
/** Optional field that tolerates null / unknown values from the model (they are simply dropped). */
const opt = <T extends z.ZodType>(t: T) =>
  t
    .nullish()
    .catch(undefined)
    .transform((v) => v ?? undefined)

export const PlanSchema = z.object({
  intent: z.enum(INTENTS),
  search: opt(z.string().trim().min(1).max(100)),
  leadType: opt(z.enum(LEAD_TYPES)),
  platform: opt(z.enum(PLATFORMS)),
  stage: opt(z.string().trim().min(1).max(60)),
  period: opt(z.enum(PLAN_PERIODS)),
  from: opt(isoDate),
  to: opt(isoDate),
  contact: opt(z.boolean()),
  bdKind: opt(z.enum(BD_KINDS)),
  /** BD list filter: unpaid/overdue invoices, or pending/open records of the named kind. */
  bdFilter: opt(z.enum(["unpaid", "overdue", "pending"])),
})
type PlanOut = z.infer<typeof PlanSchema>
export type Plan = Pick<PlanOut, "intent"> & { [K in Exclude<keyof PlanOut, "intent">]?: PlanOut[K] } & {
  /** Quotation counts of the Weekly/Monthly MIS. Set from the question's own words only; a model's plan cannot carry it. */
  bdActivity?: BdActivity
}
/** "created" by quotation date, "sent" and "accepted" by the date the status changed, "rejected" by quotation date. */
export type BdActivity = "created" | "sent" | "accepted" | "rejected"

// ───────────────────────────── response (records + links + streamed text)
export const LinkSchema = z.object({
  label: z.string().min(1).max(80),
  href: z.string().refine(isApprovedHref, { message: "Link is not an approved Meptor MIS page" }),
})
export type AssistantLink = z.infer<typeof LinkSchema>

export const RECORD_KINDS = ["candidate", "employer", "hr_service", "income", "report", "bd_company", "bd_enquiry", "bd_quotation", "bd_work_order", "bd_invoice", "bd_payment"] as const
export const RecordCardSchema = z.object({
  kind: z.enum(RECORD_KINDS),
  id: z.string().min(1).max(64),
  title: z.string().min(1).max(160),
  subtitle: z.string().max(200).optional(),
  status: z.object({ label: z.string().max(60), tone: z.enum(["success", "destructive", "warning", "outline", "secondary"]) }).optional(),
  fields: z.array(z.object({ label: z.string().max(40), value: z.string().max(200) })).max(12),
  link: LinkSchema,
})
export type RecordCard = z.infer<typeof RecordCardSchema>

export const StreamEventSchema = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("meta"),
    records: z.array(RecordCardSchema).max(20),
    links: z.array(LinkSchema).max(6),
    total: z.number().int().nonnegative().optional(),
  }),
  z.object({ t: z.literal("delta"), text: z.string() }),
  /** The OpenRouter model that actually answered (shown as a subtle technical detail). */
  z.object({ t: z.literal("model"), model: z.string().min(1).max(120) }),
  /** The answer came from the built-in help guide (no AI model, works offline). */
  z.object({ t: z.literal("source"), source: z.literal("guide"), title: z.string().min(1).max(120) }),
  z.object({ t: z.literal("notice"), message: z.string() }),
  z.object({ t: z.literal("error"), message: z.string(), retryable: z.boolean() }),
  z.object({ t: z.literal("done") }),
])
export type StreamEvent = z.infer<typeof StreamEventSchema>
