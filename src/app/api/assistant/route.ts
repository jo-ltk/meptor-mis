/**
 * Meptor AI Assistant – POST /api/assistant
 *
 * 1. Check the session and the reports:view permission (same rule as every report page).
 * 2. Validate the request (size, history length) and apply a per-user rate limit.
 * 3. Greetings / small talk get a conversational reply (no database access).
 * 4. Plan: the model turns the question into a small, Zod-validated JSON plan (keyword fallback).
 * 5. Retrieve: predefined read-only lookups using Drizzle + the existing reporting engine.
 * 6. Answer: the model phrases an answer from the minimal retrieved data (streamed).
 *
 * Each step is ONE OpenRouter request carrying the ordered, free-only model list; OpenRouter falls back
 * between models itself. The model that answered is sent to the client as a "model" event.
 *
 * Response: newline-delimited JSON events (see StreamEventSchema). Records and links are built on the
 * server from validated ids and approved routes – never from model output. Chat text is not logged.
 */
import { getDb } from "@/db"
import { apiError } from "@/lib/api"
import { aiErrorMessage, ALL_BUSY_MESSAGE, complete, isBusyError, openRouterConfig, OpenRouterError, stream, type LlmMessage } from "@/lib/assistant/openrouter"
import { heuristicPlan, parsePlan, plannerPrompt } from "@/lib/assistant/planner"
import { answerMessages, chatMessages } from "@/lib/assistant/prompts"
import { rateLimit } from "@/lib/assistant/rate-limit"
import { retrieve, stageLabels } from "@/lib/assistant/retrieve"
import { isSmallTalk, smallTalkReply } from "@/lib/assistant/smalltalk"
import { ChatRequestSchema, LinkSchema, RecordCardSchema, StreamEventSchema, type ChatMessage, type Plan, type StreamEvent } from "@/lib/assistant/schema"
import { loadEngine } from "@/lib/reporting/load"
import { requirePermission } from "@/lib/session"

const MAX_BODY_BYTES = 32 * 1024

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

  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return json(413, "This conversation is too long. Please start a new conversation.")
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

  const limited = rateLimit(user.id)
  if (!limited.ok) return json(429, `You're sending messages quickly. Please wait ${limited.retryAfter} seconds and try again.`, { "Retry-After": String(limited.retryAfter) })

  const messages = parsed.data.messages
  const question = messages.at(-1)!.content
  const db = getDb()
  const signal = req.signal

  const body$ = new ReadableStream<Uint8Array>({
    async start(controller) {
      const enc = new TextEncoder()
      const send = (ev: StreamEvent) => controller.enqueue(enc.encode(JSON.stringify(StreamEventSchema.parse(ev)) + "\n"))
      try {
        const aiConfigured = !!openRouterConfig()
        let aiError: unknown = aiConfigured ? null : new OpenRouterError("config")

        /** Stream an AI answer; returns false (nothing written) if no model could answer. */
        const answer = async (llm: LlmMessage[], maxTokens: number) => {
          let model: string | undefined
          let wrote = false
          try {
            for await (const text of stream(llm, { signal, maxTokens, onModel: (m) => (model = m) })) {
              send({ t: "delta", text })
              wrote = true
            }
          } catch (e) {
            if (signal.aborted) throw e
            aiError = e
            if (wrote) send({ t: "notice", message: aiErrorMessage(e) })
          }
          if (wrote && model) send({ t: "model", model })
          return wrote
        }

        /** Conversation (greetings, thanks, "what can you do?"): never touches the database. */
        const converse = async (fallback: string) => {
          if (!aiError && (await answer(chatMessages(messages.slice(0, -1), question), 200))) return
          send({ t: "delta", text: fallback })
        }

        if (isSmallTalk(question)) {
          await converse(smallTalkReply(question))
          send({ t: "done" })
          return
        }

        const engine = await loadEngine(db)
        const labels = stageLabels(engine)

        // ── plan (one request; OpenRouter handles model fallback)
        let plan: Plan | null = null
        if (aiConfigured) {
          try {
            plan = parsePlan((await complete(plannerMessages(messages, plannerPrompt(engine.today, labels)), { maxTokens: 300, signal })).text)
          } catch (e) {
            if (signal.aborted) return
            aiError = e
          }
        }
        const planFromAi = !!plan
        plan ??= heuristicPlan(messages, labels)

        if (plan.intent === "help") {
          await converse(isSmallTalk(question) ? smallTalkReply(question) : smallTalkReply("what can you do"))
          send({ t: "done" })
          return
        }

        // ── retrieve (read-only)
        const result = await retrieve(db, engine, plan)

        // The keyword fallback found nothing while the AI was busy: that is an AI problem, not "no record".
        if (!planFromAi && aiError && isBusyError(aiError) && (plan.intent === "find" || plan.intent === "list") && !result.total) {
          send({ t: "error", message: ALL_BUSY_MESSAGE, retryable: true })
          return
        }

        send({
          t: "meta",
          records: result.records.filter((r) => RecordCardSchema.safeParse(r).success).slice(0, 20),
          links: result.links.filter((l) => LinkSchema.safeParse(l).success).slice(0, 6),
          total: result.total,
        })

        // ── answer (skipped when the planning request already failed – no repeated failing calls)
        const wrote = !aiError && (await answer(answerMessages(messages.slice(0, -1), question, result.facts, engine.today), 900))
        if (!wrote) {
          send({ t: "delta", text: result.summary })
          if (aiError) send({ t: "notice", message: `${aiErrorMessage(aiError)} The figures above come straight from the MIS data.` })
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
