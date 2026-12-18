/**
 * CV auto-fill on the server: is it available here, and the one AI request that turns CV text into candidate fields.
 *
 * Uses the existing OpenRouter integration (src/lib/assistant/openrouter.ts) and its configured models
 * (OPENROUTER_MODEL + OPENROUTER_FALLBACK_MODELS, free-only unless OPENROUTER_ALLOW_PAID_MODELS=true). Only the extracted
 * TEXT is sent, never the file. Same rule as the branding logo lookup: available whenever OpenRouter is configured
 * (OPENROUTER_API_KEY + a model). Neither CV text nor extracted values are logged.
 */
import "server-only"
import { complete, openRouterConfig, OpenRouterError, resolveModels } from "@/lib/assistant/openrouter"
import { CvAiOutputSchema, cvExtractionMessages, groundFields, parseModelJson, type CvExtraction } from "./fields"

export type CvAutofillAvailability = { enabled: true } | { enabled: false; reason: string }

const BY_HAND = "You can still fill in the details by hand."

/** Whether CV auto-fill can call the AI: the same OpenRouter configuration the logo lookup uses. */
export function cvAutofillAvailability(): CvAutofillAvailability {
  if (!openRouterConfig())
    return { enabled: false, reason: `The AI service is not set up yet (an administrator needs to configure OpenRouter). ${BY_HAND}` }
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

/**
 * Nearly every free model "thinks" before answering: reasoning is kept short and hidden, the answer must be a JSON
 * object, and the budget leaves room for both (an empty reply was the failure seen in production with 600 tokens).
 */
const CV_REQUEST = { reasoning: { effort: "low", exclude: true }, response_format: { type: "json_object" } }

async function askOnce(cvText: string, models: string[], signal?: AbortSignal) {
  const { text } = await complete(cvExtractionMessages(cvText), { maxTokens: 4000, temperature: 0, signal, timeoutMs: 15_000, models, extra: CV_REQUEST })
  const parsed = CvAiOutputSchema.safeParse(parseModelJson(text))
  if (!parsed.success) throw new CvAiReplyError()
  return parsed.data
}

/**
 * The reply is parsed, validated with Zod and checked against the CV text. An empty or invalid reply is asked ONCE more,
 * with the fallback models first (OpenRouter only falls back by itself on errors, not on an empty answer).
 */
export async function extractCandidateFields(cvText: string, opts: { signal?: AbortSignal } = {}): Promise<Omit<CvExtraction, "sourceName">> {
  const models = cvModels()
  let ai
  try {
    ai = await askOnce(cvText, models, opts.signal)
  } catch (e) {
    const retry = e instanceof CvAiReplyError || (e instanceof OpenRouterError && e.kind === "bad_response")
    if (!retry || opts.signal?.aborted) throw e
    ai = await askOnce(cvText, models.length > 1 ? [...models.slice(1), models[0]] : models, opts.signal)
  }
  return groundFields(ai, cvText)
}
