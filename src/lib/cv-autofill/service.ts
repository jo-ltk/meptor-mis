/**
 * CV auto-fill on the server – fast path first, AI only for what is missing.
 *
 * 1. Instant local extraction (heuristic.ts: regex/sections, no network). Most CVs are
 *    fully read here in <1 ms and never leave the server.
 * 2. Only if fields are missing AND OpenRouter is configured: ONE small AI ask for just
 *    those fields, on a trimmed slice of the CV, racing the configured models in parallel
 *    (first valid answer wins, losers aborted), 7 s cap. An AI failure/timeout returns the
 *    instant fields instead of an error – staff still get what was found.
 * 3. Identical CV text re-uploaded within 5 minutes is served from a small in-memory
 *    cache keyed by a SHA-256 hash (the text itself is not kept as a key).
 *
 * Only extracted TEXT is ever sent to the AI, never the file. Neither CV text nor
 * extracted values are logged.
 */
import "server-only"
import { createHash } from "node:crypto"
import { complete, openRouterConfig, resolveModels } from "@/lib/assistant/openrouter"
import {
  CV_FIELDS,
  CvAiOutputSchema,
  cvExtractionMessages,
  groundFields,
  parseModelJson,
  type CvExtraction,
  type CvFieldKey,
} from "./fields"
import { aiSlice, heuristicFields, missingFields } from "./heuristic"

export type CvAutofillAvailability = { enabled: true } | { enabled: false; reason: string }

/** Instant extraction needs no AI setup, so auto-fill is always available; AI is an optional top-up. */
export function cvAutofillAvailability(): CvAutofillAvailability {
  return { enabled: true }
}

/** The AI reply could not be turned into valid candidate fields. */
export class CvAiReplyError extends Error {
  constructor() {
    super("The AI reply was not valid candidate data")
    this.name = "CvAiReplyError"
  }
}

/**
 * Models for CV extraction, from env only: OPENROUTER_CV_MODEL (+ OPENROUTER_CV_FALLBACK_MODELS) when set, else the
 * models already configured for the app (OPENROUTER_MODEL + OPENROUTER_FALLBACK_MODELS). Same free-only rules.
 */
export function cvModels(env: Record<string, string | undefined> = process.env) {
  const primary = env.OPENROUTER_CV_MODEL?.trim()
  if (!primary) return resolveModels(env).models
  return resolveModels({ ...env, OPENROUTER_MODEL: primary, OPENROUTER_FALLBACK_MODELS: env.OPENROUTER_CV_FALLBACK_MODELS ?? "" }).models
}

/** Small ask, small budget: only the missing fields, JSON only, reasoning kept short and hidden. */
const CV_REQUEST = { reasoning: { effort: "low", exclude: true }, response_format: { type: "json_object" } }
const AI_TIMEOUT_MS = 7_000

type Result = Omit<CvExtraction, "sourceName">
const cache = new Map<string, { at: number; result: Result }>()
const CACHE_MS = 5 * 60_000
const CACHE_MAX = 20

async function askModel(cvText: string, missing: CvFieldKey[], model: string, signal?: AbortSignal) {
  const { text } = await complete(cvExtractionMessages(aiSlice(cvText, missing), missing), {
    maxTokens: 900,
    temperature: 0,
    signal,
    timeoutMs: AI_TIMEOUT_MS,
    models: [model],
    extra: CV_REQUEST,
  })
  const parsed = CvAiOutputSchema.safeParse(parseModelJson(text))
  if (!parsed.success) throw new CvAiReplyError()
  return parsed.data
}

/** Race the configured models in parallel; first valid answer wins and the rest are aborted. */
async function askAi(cvText: string, missing: CvFieldKey[], signal?: AbortSignal) {
  const models = cvModels()
  if (!models.length) throw new CvAiReplyError()
  const controllers = models.map(() => new AbortController())
  const onAbort = () => controllers.forEach((c) => c.abort())
  signal?.addEventListener("abort", onAbort, { once: true })
  try {
    return await Promise.any(
      models.map((model, i) =>
        askModel(cvText, missing, model, controllers[i].signal).then((data) => {
          controllers.forEach((c, j) => j !== i && c.abort())
          return data
        }),
      ),
    )
  } catch (e) {
    // Promise.any wraps the per-model failures; surface the first real one for the route's message.
    const inner = (e as { errors?: unknown[] })?.errors?.find((x) => x && !(x instanceof DOMException))
    throw inner ?? e
  } finally {
    signal?.removeEventListener("abort", onAbort)
  }
}

export type CvStage = { stage: "instant" | "ai" | "done"; result?: Result }

/**
 * Extract candidate fields: instant heuristic pass, then (only if needed) a parallel AI
 * top-up for the missing fields. `onStage` reports progress for streaming to the browser:
 * "instant" fires with the local fields before any AI wait.
 */
export async function extractCandidateFields(
  cvText: string,
  opts: { signal?: AbortSignal; onStage?: (s: CvStage) => void } = {},
): Promise<Result> {
  const key = createHash("sha256").update(cvText).digest("hex")
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_MS) {
    const result = { ...hit.result, meta: { ...hit.result.meta!, cached: true, aiMs: 0 } }
    opts.onStage?.({ stage: "done", result })
    return result
  }

  const t0 = performance.now()
  const instant = heuristicFields(cvText)
  const heuristicMs = Math.round(performance.now() - t0)
  const missing = missingFields(instant.fields)
  const base: Result = { ...instant, meta: { aiUsed: false, cached: false, heuristicMs, aiMs: 0 } }
  opts.onStage?.({ stage: "instant", result: base })

  const found = CV_FIELDS.length - missing.length
  if (!missing.length || !openRouterConfig()) return finish(key, base, opts)
  // Nothing at all found locally and no AI answer would leave staff with an empty popup:
  // only then is an AI failure surfaced as an error (the old behaviour).
  opts.onStage?.({ stage: "ai" })
  const aiStart = performance.now()
  try {
    const ai = groundFields(await askAi(cvText, missing, opts.signal), cvText)
    const merged: Result = {
      fields: { ...instant.fields },
      confidence: { ...instant.confidence },
      meta: { aiUsed: true, cached: false, heuristicMs, aiMs: Math.round(performance.now() - aiStart) },
    }
    for (const k of missing) {
      if (ai.fields[k]) {
        merged.fields[k] = ai.fields[k]
        merged.confidence[k] = ai.confidence[k]
      }
    }
    return finish(key, merged, opts)
  } catch (e) {
    if (opts.signal?.aborted || found === 0) throw e
    console.warn("[cv-autofill] AI top-up failed; returning instant fields")
    return finish(key, { ...base, meta: { ...base.meta!, aiMs: Math.round(performance.now() - aiStart) } }, opts)
  }
}

function finish(key: string, result: Result, opts: { onStage?: (s: CvStage) => void }): Result {
  cache.set(key, { at: Date.now(), result })
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!)
  opts.onStage?.({ stage: "done", result })
  return result
}
