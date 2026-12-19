/**
 * Minimal server-side OpenRouter client (OpenAI-compatible chat completions over fetch).
 *
 * Model fallback uses OpenRouter's native `models` array: the configured models are sent in priority
 * order and OpenRouter tries the next one (and other providers of the same model) when one is
 * rate-limited, down or erroring. The app sends ONE request per step and never retries on its own.
 *
 * Free-only by default: only `:free` models (and the free `openrouter/free` router) are accepted from
 * configuration, and every request carries `provider.max_price = 0`, so OpenRouter refuses rather than
 * routing to a paid endpoint. Set OPENROUTER_ALLOW_PAID_MODELS=true to opt out deliberately.
 *
 * The API key is read from the environment on the server only and never logged or returned.
 */
import "server-only"

export type LlmMessage = { role: "system" | "user" | "assistant"; content: string }

/** A message that can carry an image (OpenAI-compatible content parts), for vision models. */
export type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
export type VisionMessage = { role: "system" | "user"; content: string | ContentPart[] }

export type OpenRouterErrorKind = "config" | "auth" | "rate_limit" | "unavailable" | "timeout" | "bad_response"

export class OpenRouterError extends Error {
  constructor(
    readonly kind: OpenRouterErrorKind,
    readonly status?: number,
  ) {
    super(`OpenRouter request failed (${kind}${status ? ` ${status}` : ""})`)
    this.name = "OpenRouterError"
  }
}

/** Errors where every configured model was busy / unavailable (as opposed to a configuration problem). */
export function isBusyError(e: unknown) {
  return !(e instanceof OpenRouterError) || !["config", "auth"].includes(e.kind)
}

export const ALL_BUSY_MESSAGE = "All AI models are currently busy. Please try again shortly."

/** Plain-English message for the chat window. */
export function aiErrorMessage(e: unknown): string {
  const kind = e instanceof OpenRouterError ? e.kind : "unavailable"
  if (kind === "config")
    return "The AI assistant is not switched on yet. Please ask an administrator to enable it."
  if (kind === "auth") return "The AI service could not sign in. Please ask an administrator to check the AI setup."
  return ALL_BUSY_MESSAGE
}

/** Most models sent in one request (primary + 2 fallbacks). */
export const MAX_MODELS = 3
const MODEL_ID = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/i

export function isFreeModelId(id: string) {
  return /:free$/i.test(id) || id === "openrouter/free"
}

/** Parse OPENROUTER_MODEL + OPENROUTER_FALLBACK_MODELS into the ordered list that may be used. */
export function resolveModels(env: Record<string, string | undefined> = process.env) {
  const allowPaid = env.OPENROUTER_ALLOW_PAID_MODELS === "true"
  // Same working configuration as CV auto-fill: if no chat model is set, reuse the CV model list,
  // so a deployment where CV extraction works does not leave the chat assistant unconfigured.
  const primary = env.OPENROUTER_MODEL?.trim() ? env.OPENROUTER_MODEL : env.OPENROUTER_CV_MODEL
  const fallbacks = env.OPENROUTER_MODEL?.trim() ? env.OPENROUTER_FALLBACK_MODELS : env.OPENROUTER_CV_FALLBACK_MODELS
  const requested = [primary, ...(fallbacks ?? "").split(",")].map((m) => m?.trim() ?? "").filter(Boolean)
  const models: string[] = []
  const rejected: string[] = []
  for (const m of requested) {
    if (models.includes(m)) continue
    if (!MODEL_ID.test(m) || (!allowPaid && !isFreeModelId(m))) rejected.push(m)
    else if (models.length < MAX_MODELS) models.push(m)
    else rejected.push(m)
  }
  return { models, rejected, allowPaid }
}

let warned = false

export function openRouterConfig() {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim()
  const baseUrl = (process.env.OPENROUTER_BASE_URL?.trim() || "https://openrouter.ai/api/v1").replace(/\/+$/, "")
  const { models, rejected, allowPaid } = resolveModels()
  if (rejected.length && !warned) {
    warned = true
    console.warn(`[assistant] ignoring OpenRouter models (not free, invalid or over the ${MAX_MODELS}-model limit): ${rejected.join(", ")}`)
  }
  if (!apiKey) return null
  // Key set but no model configured anywhere: use OpenRouter's free router (still $0-capped below),
  // matching the vision default-model behaviour instead of reporting "not configured".
  const effectiveModels = models.length ? models : ["openrouter/free"]
  if (!/^https:\/\//.test(baseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(baseUrl + "/")) return null
  return { apiKey, models: effectiveModels, baseUrl, allowPaid }
}

function classify(status: number): OpenRouterErrorKind {
  if (status === 401 || status === 403) return "auth"
  if (status === 429) return "rate_limit"
  if (status === 408 || status === 504) return "timeout"
  return "unavailable" // 402, 502, 503 and anything else: no configured model could answer
}

/**
 * `models` replaces the configured model list for one request (for example the vision models). `extra` adds OpenRouter
 * request fields for one request (for example `reasoning` or `response_format`).
 */
export type CallOptions = {
  maxTokens?: number
  temperature?: number
  signal?: AbortSignal
  timeoutMs?: number
  models?: string[]
  extra?: Record<string, unknown>
}

/** Free models on OpenRouter that accept images (checked against the public model list, 2026-12-16). */
export const DEFAULT_VISION_MODELS = ["google/gemma-4-31b-it:free", "nvidia/nemotron-3.5-super-vl:free"]

/**
 * Models for requests that carry an image: OPENROUTER_VISION_MODEL (+ OPENROUTER_VISION_FALLBACK_MODELS) when set, else
 * DEFAULT_VISION_MODELS. The same free-only and format rules as the chat models apply.
 */
export function visionModels(env: Record<string, string | undefined> = process.env) {
  const primary = env.OPENROUTER_VISION_MODEL?.trim()
  const fallbacks = primary ? (env.OPENROUTER_VISION_FALLBACK_MODELS ?? "") : DEFAULT_VISION_MODELS.slice(1).join(",")
  return resolveModels({ ...env, OPENROUTER_MODEL: primary || DEFAULT_VISION_MODELS[0], OPENROUTER_FALLBACK_MODELS: fallbacks }).models
}

/** Free models are often briefly rate-limited: retry a busy / unavailable request ONCE after a short pause. */
const RETRYABLE: OpenRouterErrorKind[] = ["rate_limit", "unavailable", "timeout"]

async function post(body: Record<string, unknown>, opts: CallOptions, defaultTimeout: number) {
  try {
    return await postOnce(body, opts, defaultTimeout)
  } catch (e) {
    if (opts.signal?.aborted || !(e instanceof OpenRouterError) || !RETRYABLE.includes(e.kind)) throw e
    // Our own deadline fired (no HTTP status): the full time budget is spent, and a retry would hold the function open as long again.
    if (e.kind === "timeout" && e.status === undefined) throw e
    const delay = Number(process.env.OPENROUTER_RETRY_DELAY_MS ?? 2000)
    await new Promise((r) => setTimeout(r, delay + Math.random() * delay * 0.5))
    if (opts.signal?.aborted) throw e
    return await postOnce(body, opts, defaultTimeout)
  }
}

async function postOnce(body: Record<string, unknown>, opts: CallOptions, defaultTimeout: number) {
  const cfg = openRouterConfig()
  if (!cfg) throw new OpenRouterError("config")
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? defaultTimeout)
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout
  let res: Response
  try {
    res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.BETTER_AUTH_URL || "http://localhost:3000",
        "X-Title": "Meptor MIS",
      },
      body: JSON.stringify({
        models: opts.models?.length ? opts.models : cfg.models,
        provider: { allow_fallbacks: true, ...(cfg.allowPaid ? {} : { max_price: { prompt: 0, completion: 0, request: 0 } }) },
        ...body,
      }),
      signal,
      cache: "no-store",
    })
  } catch (e) {
    if (opts.signal?.aborted) throw e // the user went away – not an AI failure
    throw new OpenRouterError(timeout.aborted ? "timeout" : "unavailable")
  }
  if (!res.ok) {
    // The body is discarded: it can echo request details. Only the status is recorded.
    await res.body?.cancel().catch(() => {})
    console.warn(`[assistant] OpenRouter responded ${res.status} (models: ${cfg.models.join(" → ")})`)
    throw new OpenRouterError(classify(res.status), res.status)
  }
  return { res, cfg, timeout }
}

/** Note which model actually answered (never the prompt or answer text). */
function recordServedModel(model: string | undefined, cfg: { models: string[]; allowPaid: boolean }) {
  if (!model) return
  if (!cfg.allowPaid && !isFreeModelId(model) && !cfg.models.includes(model))
    console.warn(`[assistant] OpenRouter answered with an unexpected model: ${model}`)
  else console.info(`[assistant] answered by ${model}`)
}

/** One non-streamed completion. Returns the text and the model that actually answered. */
export async function complete(messages: (LlmMessage | VisionMessage)[], opts: CallOptions = {}) {
  const { res, cfg } = await post(
    { ...opts.extra, messages, stream: false, max_tokens: opts.maxTokens ?? 400, temperature: opts.temperature ?? 0 },
    opts,
    25_000,
  )
  const json = (await res.json().catch(() => null)) as {
    model?: unknown
    choices?: { message?: { content?: unknown } }[]
    error?: { code?: number }
  } | null
  if (json?.error) throw new OpenRouterError(classify(Number(json.error.code) || 502), Number(json.error.code) || undefined)
  // Some providers send the reply as content parts instead of one string.
  const raw = json?.choices?.[0]?.message?.content
  const content = Array.isArray(raw)
    ? raw.map((p: { type?: unknown; text?: unknown }) => (p?.type === "text" && typeof p.text === "string" ? p.text : "")).join("")
    : raw
  if (typeof content !== "string" || !content.trim()) throw new OpenRouterError("bad_response")
  const model = typeof json?.model === "string" ? json.model : undefined
  recordServedModel(model, cfg)
  return { text: content, model }
}

/** Streamed completion: yields text chunks as they arrive; `onModel` receives the model that answered. */
export async function* stream(messages: LlmMessage[], opts: CallOptions & { onModel?: (model: string) => void } = {}) {
  const { res, cfg, timeout } = await post(
    { messages, stream: true, max_tokens: opts.maxTokens ?? 900, temperature: opts.temperature ?? 0.2 },
    opts,
    60_000,
  )
  if (!res.body) throw new OpenRouterError("bad_response")
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ""
  let model: string | undefined
  try {
    while (true) {
      let chunkText: ReadableStreamReadResult<string>
      try {
        chunkText = await reader.read()
      } catch (e) {
        if (opts.signal?.aborted) throw e
        throw new OpenRouterError(timeout.aborted ? "timeout" : "unavailable")
      }
      const { value, done } = chunkText
      if (done) break
      buffer += value
      let nl: number
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim()
        buffer = buffer.slice(nl + 1)
        if (!line.startsWith("data:")) continue // comments such as ": OPENROUTER PROCESSING"
        const data = line.slice(5).trim()
        if (data === "[DONE]") return
        let chunk: { model?: unknown; choices?: { delta?: { content?: unknown } }[]; error?: { code?: number } }
        try {
          chunk = JSON.parse(data)
        } catch {
          continue
        }
        if (chunk.error) throw new OpenRouterError(classify(Number(chunk.error.code) || 502), Number(chunk.error.code) || undefined)
        if (!model && typeof chunk.model === "string") {
          model = chunk.model
          recordServedModel(model, cfg)
          opts.onModel?.(model)
        }
        const text = chunk.choices?.[0]?.delta?.content
        if (typeof text === "string" && text) yield text
      }
    }
  } finally {
    reader.releaseLock()
  }
}
