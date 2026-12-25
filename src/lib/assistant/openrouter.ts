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

/**
 * - config: no key / unusable base URL. auth: 401/403 (key rejected).
 * - model: 400/404/422 – the configured model id is unknown/delisted, or no endpoint matches the account's data policy
 *   (free models need "allow free model training/logging" in OpenRouter privacy settings). A setup problem, never "busy".
 * - billing: 402 – the OpenRouter account has a negative balance / spending limit. Also a setup problem.
 * - rate_limit / unavailable / timeout: genuinely busy – retrying later can help.
 * - bad_response: a model answered but sent no usable text (e.g. spent its whole token budget "thinking").
 */
export type OpenRouterErrorKind = "config" | "auth" | "model" | "billing" | "rate_limit" | "unavailable" | "timeout" | "bad_response"

export class OpenRouterError extends Error {
  constructor(
    readonly kind: OpenRouterErrorKind,
    readonly status?: number,
    /** Seconds the provider asked us to wait (Retry-After on 429), when it said. */
    readonly retryAfter?: number,
    /** Refused for its size: max_tokens above what the credit allows (402) or over the context length (400/413). */
    readonly tokenLimit = false,
  ) {
    super(`OpenRouter request failed (${kind}${status ? ` ${status}` : ""})`)
    this.name = "OpenRouterError"
  }
}

const BUSY_KINDS: OpenRouterErrorKind[] = ["rate_limit", "unavailable", "timeout"]

/** Errors where every configured model was busy / unavailable (as opposed to a configuration problem or an empty answer). */
export function isBusyError(e: unknown) {
  return !(e instanceof OpenRouterError) || BUSY_KINDS.includes(e.kind)
}

/** Setup problems: further calls in the same request would fail the same way, so they are not attempted. */
export function isSetupError(e: unknown) {
  return e instanceof OpenRouterError && ["config", "auth", "model", "billing"].includes(e.kind)
}

export const ALL_BUSY_MESSAGE = "All AI models are currently busy. Please try again shortly."

/** Plain-English message for the chat window (never names environment variables or echoes provider text). */
export function aiErrorMessage(e: unknown): string {
  if (e instanceof OpenRouterError && e.tokenLimit)
    return "The request was too large for the AI service's current limit (length or account credit). Please try again with less text, or ask an administrator to check the AI credit."
  const kind = e instanceof OpenRouterError ? e.kind : "unavailable"
  switch (kind) {
    case "config":
      return "The AI assistant is not switched on yet. Please ask an administrator to enable it."
    case "auth":
      return "The AI service could not sign in. Please ask an administrator to check the AI setup."
    case "model":
      return "The AI assistant is not configured correctly: the AI model it is set to use is not available. Please ask an administrator to check the AI model and privacy settings."
    case "billing":
      return "The AI service account needs attention (credit or spending limit). Please ask an administrator to check the AI setup."
    case "bad_response":
      return "The AI model did not send a usable answer this time. Please try again."
  }
  const wait = e instanceof OpenRouterError ? e.retryAfter : undefined
  if (wait && wait > 0)
    return `All AI models are currently busy. Please try again in about ${wait < 90 ? `${Math.ceil(wait)} seconds` : `${Math.ceil(wait / 60)} minutes`}.`
  return ALL_BUSY_MESSAGE
}

/**
 * Last-known outcome of a real provider call on this server instance (no key, prompt or answer is kept). Used by the health
 * endpoint so it never claims the AI is working just because a key exists, and never makes a paid/rate-limited call itself.
 */
type AiOutcome = { ok: boolean; kind?: OpenRouterErrorKind; at: number }
const outcomeStore = globalThis as { __misAiOutcome?: AiOutcome }

export function recordAiOutcome(ok: boolean, kind?: OpenRouterErrorKind) {
  outcomeStore.__misAiOutcome = { ok, kind, at: Date.now() }
}

export type AiHealth = "unconfigured" | "configured_unverified" | "ok" | "busy" | "misconfigured"

/** Health of the AI assistant without calling the provider: configuration plus the last real call's outcome. */
export function aiHealth(): { status: AiHealth; checkedAt?: string } {
  if (!openRouterConfig()) return { status: "unconfigured" }
  const last = outcomeStore.__misAiOutcome
  if (!last) return { status: "configured_unverified" }
  const checkedAt = new Date(last.at).toISOString()
  if (last.ok) return { status: "ok", checkedAt }
  if (last.kind && ["config", "auth", "model", "billing"].includes(last.kind)) return { status: "misconfigured", checkedAt }
  if (last.kind === "bad_response") return { status: "configured_unverified", checkedAt }
  return { status: "busy", checkedAt }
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

export function classify(status: number): OpenRouterErrorKind {
  if (status === 401 || status === 403) return "auth"
  if (status === 402) return "billing"
  if (status === 400 || status === 404 || status === 422) return "model"
  if (status === 429) return "rate_limit"
  if (status === 408 || status === 504) return "timeout"
  return "unavailable" // 500, 502, 503 and anything else: no configured model could answer
}

function retryAfterSeconds(res: Response): number | undefined {
  const raw = res.headers.get("retry-after")
  if (!raw) return undefined
  const n = Number(raw)
  if (Number.isFinite(n)) return Math.max(0, n)
  const at = Date.parse(raw)
  return Number.isFinite(at) ? Math.max(0, (at - Date.now()) / 1000) : undefined
}

/**
 * Provider wording for "this request is too big": a 402 "can only afford N tokens" (max_tokens above the remaining credit)
 * or a 400/413 context-length refusal. The body is only matched here, never logged or shown.
 */
const TOKEN_LIMIT_HINT =
  /max_tokens|context[ _-]?(length|window)|maximum context|too many tokens|can only afford|fewer max_tokens|requested up to|prompt is too long|too large/i

export function isTokenLimitResponse(status: number, body: string) {
  if (status === 413) return true
  return (status === 400 || status === 402) && TOKEN_LIMIT_HINT.test(body)
}

/** Smallest answer budget worth retrying with. */
export const MIN_RETRY_MAX_TOKENS = 256

/** max_tokens for the single retry after a size refusal (half, not below the minimum), or null when it cannot shrink. */
export function reducedMaxTokens(current: unknown): number | null {
  if (typeof current !== "number" || !Number.isFinite(current) || current <= MIN_RETRY_MAX_TOKENS) return null
  return Math.max(MIN_RETRY_MAX_TOKENS, Math.floor(current / 2))
}

/** OpenRouter's own free router: used once when the configured model ids are rejected (delisted / renamed free models). */
export const FREE_ROUTER = "openrouter/free"

/**
 * Free models "think" before answering and the thinking counts against max_tokens: without a cap a 300-token planning
 * request often comes back with no answer text at all. Reasoning is kept short and hidden (same as CV auto-fill), and
 * extra room is reserved for it, unless the caller sets its own reasoning options.
 */
const REASONING_HEADROOM = 1024
function withReasoning(extra: Record<string, unknown> | undefined, maxTokens: number) {
  if (extra && "reasoning" in extra) return { extra, maxTokens }
  return { extra: { ...extra, reasoning: { effort: "low", exclude: true } }, maxTokens: maxTokens + REASONING_HEADROOM }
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
  /**
   * The timeout covers the retries too. Without it a request that fails late is paused and sent again with the full timeout: one step
   * of a chat answer could take twice its limit, and staff waited 20 to 40 seconds.
   */
  withinTimeout?: boolean
  /** One request and no second try of any kind: the caller has its own next step. */
  once?: boolean
  models?: string[]
  /** Allows paid models for this one request, up to this price (USD per million tokens). Without it the $0 cap applies. */
  maxPrice?: { prompt: number; completion: number; request: number }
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

/**
 * Model for understanding spreadsheets, chosen by the owner for this one job. It is paid (about $0.001 per unclear worksheet;
 * files with known headings never reach it) and runs in a confidential environment (":tee"). Everything else stays free-only.
 */
export const DEFAULT_IMPORT_MODEL = "deepseek/deepseek-v4.1-flash-1214:tee"
/** Tried by OpenRouter when that model is down, and by the import route when the account has no credit. */
export const FREE_IMPORT_MODELS = ["particle-ai/particle-1:free", FREE_ROUTER]
/** Most an import request may cost, in USD per million tokens: a price rise or a dearer provider is refused, not paid. */
export const IMPORT_MAX_PRICE = { prompt: 0.5, completion: 2, request: 0 }

/** Models for Excel imports: OPENROUTER_IMPORT_MODEL when set (a ":free" one keeps imports free), else DEFAULT_IMPORT_MODEL. */
export function importModels(env: Record<string, string | undefined> = process.env) {
  return resolveModels({
    OPENROUTER_MODEL: env.OPENROUTER_IMPORT_MODEL?.trim() || DEFAULT_IMPORT_MODEL,
    OPENROUTER_FALLBACK_MODELS: FREE_IMPORT_MODELS.join(","),
    OPENROUTER_ALLOW_PAID_MODELS: "true",
  }).models
}

/** Free models are often briefly rate-limited: retry a busy / unavailable request ONCE after a short pause. */
const RETRYABLE: OpenRouterErrorKind[] = ["rate_limit", "unavailable", "timeout"]
/** A Retry-After longer than this is not waited for: the user gets the busy message with the wait instead. */
const MAX_RETRY_WAIT_S = 10

/** A retry with less time than this cannot get an answer. */
const MIN_ATTEMPT_MS = 2_500

async function post(body: Record<string, unknown>, opts: CallOptions, defaultTimeout: number) {
  if (opts.once)
    return postOnce(body, opts, defaultTimeout).catch((e) => {
      if (e instanceof OpenRouterError && e.kind !== "config") recordAiOutcome(false, e.kind)
      throw e
    })
  const endsAt = opts.withinTimeout ? Date.now() + (opts.timeoutMs ?? defaultTimeout) : null
  try {
    const out = await postWithModelFallback(body, opts, defaultTimeout)
    return out
  } catch (e) {
    if (opts.signal?.aborted || !(e instanceof OpenRouterError) || !RETRYABLE.includes(e.kind)) {
      if (e instanceof OpenRouterError && e.kind !== "config") recordAiOutcome(false, e.kind)
      throw e
    }
    // Our own deadline fired (no HTTP status): the full time budget is spent, and a retry would hold the function open as long again.
    if ((e.kind === "timeout" && e.status === undefined) || (e.retryAfter ?? 0) > MAX_RETRY_WAIT_S) {
      recordAiOutcome(false, e.kind)
      throw e
    }
    const delay = e.retryAfter ? e.retryAfter * 1000 : Number(process.env.OPENROUTER_RETRY_DELAY_MS ?? 2000)
    const wait = delay + Math.random() * delay * 0.5
    if (endsAt !== null && endsAt - Date.now() - wait < MIN_ATTEMPT_MS) {
      recordAiOutcome(false, e.kind)
      throw e
    }
    await new Promise((r) => setTimeout(r, wait))
    if (opts.signal?.aborted) throw e
    try {
      return await postWithModelFallback(body, endsAt === null ? opts : { ...opts, timeoutMs: endsAt - Date.now() }, defaultTimeout)
    } catch (e2) {
      if (e2 instanceof OpenRouterError && e2.kind !== "config") recordAiOutcome(false, e2.kind)
      throw e2
    }
  }
}

/**
 * Refused for its size (credit-affordable tokens / context length): retry once with half the max_tokens.
 * Configured model ids rejected (400/404/422): try OpenRouter's free router once before reporting a setup problem.
 */
async function postWithModelFallback(body: Record<string, unknown>, opts: CallOptions, defaultTimeout: number) {
  try {
    return await postOnce(body, opts, defaultTimeout)
  } catch (e) {
    if (opts.signal?.aborted || !(e instanceof OpenRouterError)) throw e
    if (e.tokenLimit) {
      const fewer = reducedMaxTokens(body.max_tokens)
      if (fewer === null) throw e
      console.warn(`[assistant] OpenRouter refused the request size (${e.status}); retrying once with max_tokens ${fewer}`)
      return await postOnce({ ...body, max_tokens: fewer }, opts, defaultTimeout)
    }
    if (e.kind !== "model") throw e
    const used = opts.models?.length ? opts.models : (openRouterConfig()?.models ?? [])
    if (used.length === 1 && used[0] === FREE_ROUTER) throw e
    console.warn("[assistant] configured OpenRouter models were rejected; retrying once with the free router")
    return await postOnce(body, { ...opts, models: [FREE_ROUTER] }, defaultTimeout)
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
        provider: { allow_fallbacks: true, ...(opts.maxPrice ? { max_price: opts.maxPrice } : cfg.allowPaid ? {} : { max_price: { prompt: 0, completion: 0, request: 0 } }) },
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
    // The body can echo request details: it is never logged. For 400/402/413 a short prefix is only matched for size
    // wording (isTokenLimitResponse); otherwise it is discarded. Only the status is recorded.
    let hint = ""
    if ([400, 402, 413].includes(res.status)) hint = await res.text().then((t) => t.slice(0, 2000), () => "")
    else await res.body?.cancel().catch(() => {})
    const tokenLimit = isTokenLimitResponse(res.status, hint)
    const models = opts.models?.length ? opts.models : cfg.models
    console.warn(`[assistant] OpenRouter responded ${res.status}${tokenLimit ? " (request size)" : ""} (models: ${models.join(" → ")})`)
    // 413 is a size refusal, not "busy": classed as "model" so it is not retried again as a busy error.
    const kind = res.status === 413 ? "model" : classify(res.status)
    throw new OpenRouterError(kind, res.status, res.status === 429 ? retryAfterSeconds(res) : undefined, tokenLimit)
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
  const r = withReasoning(opts.extra, opts.maxTokens ?? 400)
  const { res, cfg } = await post(
    { ...r.extra, messages, stream: false, max_tokens: r.maxTokens, temperature: opts.temperature ?? 0 },
    opts,
    25_000,
  )
  const json = (await res.json().catch(() => null)) as {
    model?: unknown
    choices?: { message?: { content?: unknown } }[]
    error?: { code?: number }
  } | null
  if (json?.error) {
    const err = new OpenRouterError(classify(Number(json.error.code) || 502), Number(json.error.code) || undefined)
    recordAiOutcome(false, err.kind)
    throw err
  }
  // Some providers send the reply as content parts instead of one string.
  const raw = json?.choices?.[0]?.message?.content
  const content = Array.isArray(raw)
    ? raw.map((p: { type?: unknown; text?: unknown }) => (p?.type === "text" && typeof p.text === "string" ? p.text : "")).join("")
    : raw
  if (typeof content !== "string" || !content.trim()) {
    recordAiOutcome(false, "bad_response")
    throw new OpenRouterError("bad_response")
  }
  const model = typeof json?.model === "string" ? json.model : undefined
  recordAiOutcome(true)
  recordServedModel(model, opts.maxPrice && opts.models ? { ...cfg, models: opts.models } : cfg)
  return { text: content, model }
}

/** Streamed completion: yields text chunks as they arrive; `onModel` receives the model that answered. */
export async function* stream(messages: LlmMessage[], opts: CallOptions & { onModel?: (model: string) => void } = {}) {
  const r = withReasoning(opts.extra, opts.maxTokens ?? 900)
  const { res, cfg, timeout } = await post(
    { ...r.extra, messages, stream: true, max_tokens: r.maxTokens, temperature: opts.temperature ?? 0.2 },
    opts,
    60_000,
  )
  if (!res.body) throw new OpenRouterError("bad_response")
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ""
  let model: string | undefined
  let answered = false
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
        if (chunk.error) {
          const err = new OpenRouterError(classify(Number(chunk.error.code) || 502), Number(chunk.error.code) || undefined)
          recordAiOutcome(false, err.kind)
          throw err
        }
        if (!model && typeof chunk.model === "string") {
          model = chunk.model
          recordServedModel(model, cfg)
          opts.onModel?.(model)
        }
        const text = chunk.choices?.[0]?.delta?.content
        if (typeof text === "string" && text) {
          if (!answered) {
            answered = true
            recordAiOutcome(true)
          }
          yield text
        }
      }
    }
  } finally {
    reader.releaseLock()
  }
}
