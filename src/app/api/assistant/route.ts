/**
 * Meptor AI Assistant – POST /api/assistant
 *
 * 1. Check the session and the reports:view permission (same rule as every report page).
 * 2. Validate the request (size, history length) and apply a per-user rate limit.
 * 3. Greetings / small talk get a conversational reply (no database access, no AI model).
 * 3b. Questions about figures ("candidates in total and today, quotes sent") are read and answered here, each figure from the function its own
 *    page uses, and sent word for word (assistant/figures.ts). No AI model plans or phrases them.
 * 4. Help guide: "how do I…" questions that match the built-in guide (knowledge-base.json) are answered
 *    from it directly – no AI model needed, so this works when the AI is offline.
 * 5. Plan: the model turns the question into a small, Zod-validated JSON plan (keyword fallback).
 *    "help" plans (how-to, general questions) are answered by the model with the closest guides as reference.
 * 6. Retrieve: predefined read-only lookups using Drizzle + the existing reporting engine.
 * 7. Answer: the model phrases an answer from the minimal retrieved data (streamed).
 *
 * Each step is ONE OpenRouter request carrying the ordered, free-only model list; OpenRouter falls back
 * between models itself. The model that answered is sent to the client as a "model" event.
 *
 * Response: newline-delimited JSON events (see StreamEventSchema). Records and links are built on the
 * server from validated ids and approved routes – never from model output. Chat text is not logged.
 */
import { eq } from "drizzle-orm"
import { serverEnv } from "@/config/server"
import { getDb } from "@/db"
import { organisationSettings } from "@/db/schema"
import { getCurrentOrgId } from "@/db/rls"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { apiError } from "@/lib/api"
import {
  aiErrorMessage,
  isSetupError,
  complete,
  isBusyError,
  openRouterConfig,
  OpenRouterError,
  stream,
  type LlmMessage,
} from "@/lib/assistant/openrouter"
import {
  answerFromKnowledge,
  formatKnowledgeAnswer,
  knowledgeContext,
  knowledgeTopics,
  linksForRole,
  type KnowledgeAnswer,
  type KnowledgeEntry,
} from "@/lib/assistant/knowledge"
import { aiGateMessage, canManageAiAssistant, evaluateAiGate, type AiGateBlock } from "@/lib/assistant/gate"
import {
  finalPlan,
  heuristicPlan,
  isDeterministicCountQuestion,
  isDeterministicMoneyQuestion,
  isIncomeAmountQuestion,
  namedDocument,
  namedRecordPlan,
  parsePlan,
  plannerPrompt,
} from "@/lib/assistant/planner"
import { figureQuestion } from "@/lib/assistant/figure-question"
import { answerFigures } from "@/lib/assistant/figures"
import { hasPlaceholderLeak } from "@/lib/assistant/placeholder"
import { answerMessages, chatMessages } from "@/lib/assistant/prompts"
import { dbRateLimit, rateLimit } from "@/lib/assistant/rate-limit"
import { quotationActivity } from "@/lib/assistant/quotation-activity"
import { retrieve, stageLabels } from "@/lib/assistant/retrieve"
import { isSmallTalk, smallTalkReply } from "@/lib/assistant/smalltalk"
import {
  ChatRequestSchema,
  LinkSchema,
  RecordCardSchema,
  StreamEventSchema,
  type ChatMessage,
  type Plan,
  type StreamEvent,
} from "@/lib/assistant/schema"
import { isApprovedHref } from "@/lib/assistant/links"
import { clientProfile } from "@/lib/client-profile"
import { enabledModulesFor, isModuleEnabledFor } from "@/lib/modules/access"
import { today } from "@/lib/dates"
import { LEAD_TYPES } from "@/lib/domain"
import { can } from "@/lib/permissions"
import { engineCacheScope, loadEngine } from "@/lib/reporting/load"
import { requirePermission, withRequestUser } from "@/lib/session"

const MAX_BODY_BYTES = 32 * 1024

/** Planner + answer provider calls are time-boxed below, so the whole request fits this budget. */
export const maxDuration = 60
const PLANNER_TIMEOUT_MS = 4_000
const ANSWER_TIMEOUT_MS = 8_000
const CHAT_TIMEOUT_MS = 8_000
/** All model calls of one question together, retries included. After that the answer comes from the retrieved figures or the help guide. */
const AI_BUDGET_MS = 10_000
/** Less than this is not worth a model call. */
const AI_MIN_MS = 1_500

function json(status: number, error: string, headers: Record<string, string> = {}) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store", ...headers } })
}

function plannerMessages(messages: ChatMessage[], system: string): LlmMessage[] {
  const prior = messages
    .slice(-5, -1)
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content.slice(0, 300)}`)
    .join("\n")
  const question = messages.at(-1)!.content
  return [
    { role: "system", content: system },
    { role: "user", content: `${prior ? `Earlier conversation:\n${prior}\n\n` : ""}Latest question: ${question}\n\nJSON plan:` },
  ]
}

export async function POST(req: Request) {
  let user
  try {
    user = await requirePermission("reports:view")
  } catch (e) {
    return apiError(e)
  }

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES)
    return json(413, "This conversation is too long. Please start a new conversation.")
  const raw = await req.text().catch(() => "")
  if (raw.length > MAX_BODY_BYTES) return json(413, "This conversation is too long. Please start a new conversation.")
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return json(400, "Invalid request.")
  }
  const parsed = ChatRequestSchema.safeParse(body)
  if (!parsed.success) return json(400, parsed.error.issues[0]?.message ?? "Invalid request.")

  // Per-instance burst limit, then a shared limit across all serverless instances (60 requests per hour per user).
  let limited = rateLimit(user.id)
  if (limited.ok) {
    try {
      limited = await dbRateLimit(user.id, 60, 60 * 60_000)
    } catch {
      console.warn("[assistant] shared rate-limit store unavailable; per-instance limit applied")
    }
  }
  if (!limited.ok)
    return json(429, `You're sending messages quickly. Please wait ${limited.retryAfter} seconds and try again.`, {
      "Retry-After": String(limited.retryAfter),
    })

  const messages = parsed.data.messages
  const question = messages.at(-1)!.content
  const signal = req.signal
  // The reporting engine (a full read of the organisation's MIS data) is loaded only when a branch needs it: greetings and
  // help-guide answers never touch the database. The transaction closes before any model call, so no connection is held open.
  let enginePromise: ReturnType<typeof loadEngine> | null = null
  // Fingerprint-validated history cache, scoped to this user + organisation + roles: repeat questions
  // must not re-read the organisation's whole MIS history on the single pooled connection every time.
  const getEngine = () =>
    (enginePromise ??= withActiveOrganisationContext(user.id, user.activeOrganisationId, () =>
      loadEngine(getDb(), {
        cacheScope: engineCacheScope(getCurrentOrgId() ?? user.activeOrganisationId ?? "", user.orgRole ?? "", user.platformRole ?? user.role),
      }),
    ))

  const body$ = new ReadableStream<Uint8Array>({
    async start(controller) {
      const enc = new TextEncoder()
      const send = (ev: StreamEvent) => controller.enqueue(enc.encode(JSON.stringify(StreamEventSchema.parse(ev)) + "\n"))
      try {
        // Staging-only AI mock: requires server-side STAGING_AI_MOCK=true AND MEPTOR_ENV=staging AND VERCEL_ENV!==production.
        // Impossible to activate from any client request or in production.
        if (serverEnv.STAGING_AI_MOCK === "true" && serverEnv.MEPTOR_ENV === "staging" && serverEnv.VERCEL_ENV !== "production") {
          send({ t: "delta", text: "[STAGING_MOCK] Deterministic capacity-test response (no external AI provider called)." })
          send({ t: "done" })
          return
        }

        // External AI is opt-in per organisation (aiEnabled, default off, flipped by an owner/admin in
        // Settings → AI assistant). That explicit opt-in is the gate: an unset AI_ASSISTANT_ENABLED does
        // not block an opted-in organisation when OpenRouter is configured, while AI_ASSISTANT_ENABLED=off
        // is a deployment-wide kill switch. See src/lib/assistant/gate.ts. The built-in help guide and
        // keyword search keep working with AI off.
        const envValue = serverEnv.AI_ASSISTANT_ENABLED
        const openRouterConfigured = !!openRouterConfig()
        // Deployment/config blocks are known without touching the database; the organisation switch is not.
        let gateBlock: AiGateBlock | null = evaluateAiGate({ envValue, openRouterConfigured, orgAiEnabled: true }).block
        if (gateBlock) console.warn(`[assistant] AI off: ${gateBlock}`)
        // Admins are told exactly where the switch is; staff get one simple line (aiGateMessage).
        const canManage = canManageAiAssistant(user.orgRole) || (!user.orgRole && user.role === "admin")
        // The organisation's AI switch is enforced before every provider call (nothing leaves the system when it is off). It is read
        // only when a call is about to be made, so greetings and guide answers still touch no organisation data. Fails closed.
        let orgAiEnabledMemo: boolean | undefined
        const aiOn = async () => {
          if (gateBlock) return false
          orgAiEnabledMemo ??= await withActiveOrganisationContext(user.id, user.activeOrganisationId, async (tx) => {
            const [row] = await tx
              .select({ aiEnabled: organisationSettings.aiEnabled })
              .from(organisationSettings)
              .where(eq(organisationSettings.organisationId, getCurrentOrgId()!))
              .limit(1)
            return row?.aiEnabled === true
          }).catch(() => false)
          const gate = evaluateAiGate({ envValue, openRouterConfigured, orgAiEnabled: orgAiEnabledMemo })
          gateBlock = gate.block
          return gate.allowed
        }
        // Provider failures (busy/auth/…) are kept apart from gate blocks so the message can say which it is.
        let aiError: unknown = null
        // After a busy or setup failure, later steps skip the provider (no repeated failing calls). An empty answer
        // (bad_response, e.g. a model that spent its budget "thinking") does not stop the next step from trying.
        let aiEndsAt: number | null = null
        const aiTimeLeft = () => (aiEndsAt ??= Date.now() + AI_BUDGET_MS) - Date.now()
        const stopAi = () => (!!aiError && (isBusyError(aiError) || isSetupError(aiError))) || (aiEndsAt !== null && aiTimeLeft() < AI_MIN_MS)
        const aiNotice = () => (gateBlock ? aiGateMessage(gateBlock, { canManage }) : aiError ? aiErrorMessage(aiError) : null)

        /**
         * AI answer; returns false (nothing written) if no model could answer. The text is
         * collected before sending so an unfilled template placeholder ("{{company}} owes
         * [insert amount]") can be rejected whole — placeholders split across stream chunks
         * cannot be unsent — and the caller falls back to the deterministic summary/guide.
         */
        const answer = async (llm: LlmMessage[], maxTokens: number, timeoutMs = ANSWER_TIMEOUT_MS) => {
          let model: string | undefined
          let text = ""
          if (!(await aiOn())) return false // gateBlock says why; aiNotice() words it
          const limit = Math.min(timeoutMs, aiTimeLeft())
          try {
            for await (const chunk of stream(llm, { signal, maxTokens, timeoutMs: limit, withinTimeout: true, onModel: (m) => (model = m) })) text += chunk
          } catch (e) {
            if (signal.aborted) throw e
            aiError = e
            return false
          }
          if (!text.trim() || hasPlaceholderLeak(text)) return false
          send({ t: "delta", text })
          if (model) send({ t: "model", model })
          return true
        }

        const history = messages.slice(0, -1)
        // Scope the model is told about: this organisation only, this role, and whether Business
        // Development exists here at all (recruitment profile / module off must not be suggested).
        const profile = clientProfile(serverEnv)
        const bdInScope = profile !== "recruitment" && can(user.role, "bd:view")
        const scope =
          `Scope: answer only for the signed-in user's active organisation in Meptor MIS. Their role is ${user.role}. ` +
          (bdInScope
            ? "Business Development figures, when given, are a separate ledger from recruitment income."
            : "Business Development, quotations, work orders, invoices and BD payments are not available to this user: never mention or suggest them.")
        const previousQuestion = history.findLast((m) => m.role === "user")?.content

        const allowed = (l: { label: string; href: string }) => LinkSchema.safeParse(l).success && isApprovedHref(l.href, profile)
        /** Links from the help guide that this user's role may open. */
        const guideLinks = (entry: KnowledgeEntry) =>
          linksForRole(entry.links, user.role, profile)
            .filter(allowed)
            .slice(0, 6)

        /** Answer straight from the help guide: no AI model, no database. */
        const fromGuide = (a: KnowledgeAnswer, intro = "") => {
          send({ t: "meta", records: [], links: guideLinks(a.entry) })
          send({ t: "source", source: "guide", title: a.entry.title.slice(0, 120) })
          send({ t: "delta", text: intro + formatKnowledgeAnswer(a, user.role) })
        }

        // "Hi" and "thanks" have their reply here; waiting seconds for a model to word a greeting helps nobody.
        if (isSmallTalk(question)) {
          send({ t: "delta", text: smallTalkReply(question) })
          send({ t: "done" })
          return
        }

        // ── figures first: read from the question's own words, never planned or phrased by a model
        // A document named by its number is that one record, never a total.
        const document = namedDocument(question)
        const figures = document ? null : figureQuestion(question, previousQuestion, today())
        if (figures) {
          const engine = await getEngine()
          const [modules, organisationId] = await withActiveOrganisationContext(user.id, user.activeOrganisationId, async () => [
            await enabledModulesFor(user),
            getCurrentOrgId()!,
          ])
          const result = await withRequestUser(user, () =>
            answerFigures(
              figures,
              engine,
              {
                organisationId,
                recruitment: modules.includes("recruitment"),
                leadTypes: LEAD_TYPES.filter((t) => modules.includes(t === "hr_service" ? "hr-services" : "recruitment")),
                bdBlocked: !bdInScope
                  ? "Business Development is not available to you."
                  : modules.includes("business-development")
                    ? null
                    : "the Business Development module is switched off for your organisation.",
                employee: user.role === "employee",
              },
              (run) => withActiveOrganisationContext(user.id, user.activeOrganisationId, () => run(getDb())),
            ),
          )
          send({ t: "meta", records: [], links: result.links.filter(allowed) })
          send({ t: "delta", text: result.summary })
          send({ t: "done" })
          return
        }

        // ── 1. help guide first: "how do I add a user?" is answered offline, instantly
        const guide = document ? null : answerFromKnowledge(question, previousQuestion, profile)
        if (guide) {
          fromGuide(guide)
          send({ t: "done" })
          return
        }

        /** How-to / general questions the guide could not answer alone: the model answers, using the closest guides. */
        const converse = async () => {
          const context = knowledgeContext(question, previousQuestion, profile)
          if (context.length) send({ t: "meta", records: [], links: guideLinks(context[0]) })
          if (!stopAi() && (await answer(chatMessages(history, question, context, scope), 700, CHAT_TIMEOUT_MS))) return
          if (context.length) {
            fromGuide({ entry: context[0], score: 0, related: context.slice(1) }, "This is the closest guide I have:\n\n")
          } else {
            const topics = knowledgeTopics(6, profile)
              .map((t) => `- ${t}`)
              .join("\n")
            send({
              t: "delta",
              text: `I don't have a built-in guide for that${aiNotice() ? ", and the AI assistant can't answer right now" : ""}. I can explain how to use Meptor MIS, for example:\n\n${topics}\n\nI can also look up MIS data, such as \"Find John Mathew\" or \"How many candidates joined this month?\"`,
            })
          }
          // The guide/topics answer above already stands on its own; a "models busy" banner
          // under it read as if nothing had answered.
        }

        // How-to / concept / chat questions the keyword planner already recognises never load the
        // reporting engine: a slow or busy database must not make basic help unreachable.
        if (heuristicPlan(messages, {}).intent === "help") {
          await converse()
          send({ t: "done" })
          return
        }

        const engine = await getEngine()
        const labels = stageLabels(engine)

        // ── plan (one request; OpenRouter handles model fallback)
        let plan: Plan | null = null
        // An income amount is answered word for word from the figures below: the model has nothing to add.
        // Nor to a question that names its document.
        if (!document && !isIncomeAmountQuestion(question) && (await aiOn())) {
          try {
            plan = parsePlan(
              (await complete(plannerMessages(messages, plannerPrompt(engine.today, labels)), { maxTokens: 300, signal, timeoutMs: Math.min(PLANNER_TIMEOUT_MS, aiTimeLeft()), withinTimeout: true })).text,
            )
          } catch (e) {
            if (signal.aborted) return
            // A slow planner must not poison the answer step: the keyword plan below
            // still retrieves the data, and the answer call gets its own chance.
            // Only setup/rate-limit failures stop later provider calls.
            if (!(e instanceof OpenRouterError) || (e.kind !== "timeout" && e.kind !== "unavailable")) aiError = e
          }
        } // else the gate is blocked and gateBlock already says why; the keyword plan below still runs
        plan ??= heuristicPlan(messages, labels)
        // A specific BD entity (invoice/payment/quotation/work order/company enquiry) must be
        // answered from that BD entity, even if the model planner routed it to leads/income —
        // and a BD outstanding/awaiting total from unpaid invoices, even if the model routed
        // it to BD companies/payments or searched the literal word "BD" (no figure retrieved).
        plan = finalPlan(question, plan, engine.today)

        if (plan.intent === "help") {
          await converse()
          send({ t: "done" })
          return
        }

        // ── retrieve (read-only)
        // BD invoice outstanding only when BD is actually in scope for this user/organisation
        // (role + profile + module switch); otherwise the income answer must not mention it.
        const bdAllowed =
          ["income", "bd", "overview", "weekly", "monthly"].includes(plan.intent) &&
          bdInScope &&
          (await isModuleEnabledFor(user, "business-development").catch(() => false))
        const result =
          plan.bdActivity && bdAllowed
            ? await withRequestUser(user, () => quotationActivity(engine, plan!, user.role === "employee"))
            : await withActiveOrganisationContext(user.id, user.activeOrganisationId, () =>
                retrieve(getDb(), engine, plan!, { id: user.id, role: user.role, bdAllowed }),
              )

        // Model busy/unavailable is never a dead end: the deterministic summary from the retrieved
        // data is sent below, whether or not records matched.

        send({
          t: "meta",
          records: result.records.filter((r) => RecordCardSchema.safeParse(r).success).slice(0, 20),
          links: result.links.filter(allowed).slice(0, 6),
          total: result.total,
        })

        // ── answer (skipped when the planning request already failed – no repeated failing calls).
        // Outstanding/awaiting money and lead-count answers are deterministic: the retrieved summary
        // is sent verbatim, the model never re-phrases (and cannot mix ledgers or invent a
        // "joined" claim for candidates who are not in that stage).
        const deterministic = isDeterministicMoneyQuestion(question, plan) || isDeterministicCountQuestion(question, plan)
        // Nobody of that name: said as it is. A named person is worded from their record alone, without the earlier people in the chat.
        const lookup = plan.intent === "find"
        const nobody = lookup && result.total === 0
        const wrote =
          !deterministic && !nobody && !stopAi() && (await answer(answerMessages(lookup && namedRecordPlan(question) ? [] : history, question, result.facts, engine.today, scope), 900))
        if (!wrote) {
          send({ t: "delta", text: result.summary })
          // No busy banner: the summary is a complete answer from the MIS data, and the banner
          // made it look like the assistant had failed while it was answering.
        }
        send({ t: "done" })
      } catch (e) {
        if (!signal.aborted) {
          console.error("[assistant] request failed:", e instanceof Error ? e.name : "unknown error")
          try {
            send({ t: "error", message: "Something went wrong while reading the MIS data. Please try again.", retryable: true })
          } catch {}
        }
      } finally {
        try {
          controller.close()
        } catch {}
      }
    },
  })

  return new Response(body$, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  })
}
