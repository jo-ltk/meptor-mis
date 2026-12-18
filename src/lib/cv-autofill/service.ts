/**
 * CV auto-fill on the server: is it available here, and the one AI request that turns CV text into candidate fields.
 *
 * Uses the existing OpenRouter integration (src/lib/assistant/openrouter.ts) and its configured models
 * (OPENROUTER_MODEL + OPENROUTER_FALLBACK_MODELS, free-only unless OPENROUTER_ALLOW_PAID_MODELS=true). Only the extracted
 * TEXT is sent, never the file. Same rule as the branding logo lookup: available whenever OpenRouter is configured
 * (OPENROUTER_API_KEY + a model). Neither CV text nor extracted values are logged.
 */
import "server-only"
import { complete, openRouterConfig } from "@/lib/assistant/openrouter"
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

/** One AI request; the reply is parsed, validated with Zod and checked against the CV text. */
export async function extractCandidateFields(cvText: string, opts: { signal?: AbortSignal } = {}): Promise<Omit<CvExtraction, "sourceName">> {
  const { text } = await complete(cvExtractionMessages(cvText), { maxTokens: 600, temperature: 0, signal: opts.signal, timeoutMs: 25_000 })
  const parsed = CvAiOutputSchema.safeParse(parseModelJson(text))
  if (!parsed.success) throw new CvAiReplyError()
  return groundFields(parsed.data, cvText)
}
