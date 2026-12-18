/**
 * CV auto-fill on the server: is it available here, and the one AI request that turns CV text into candidate fields.
 *
 * Uses the existing OpenRouter integration (src/lib/assistant/openrouter.ts) and its configured models
 * (OPENROUTER_MODEL + OPENROUTER_FALLBACK_MODELS, free-only unless OPENROUTER_ALLOW_PAID_MODELS=true). Only the extracted
 * TEXT is sent, never the file. Like the assistant, AI is opt-in at two levels: the deployment (AI_ASSISTANT_ENABLED=on
 * and a configured key) and the organisation (organisation_settings.ai_enabled). Neither CV text nor extracted values are
 * logged.
 */
import "server-only"
import { eq } from "drizzle-orm"
import { organisationSettings } from "@/db/schema"
import { getCurrentOrgId } from "@/db/rls"
import { complete, openRouterConfig } from "@/lib/assistant/openrouter"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { CvAiOutputSchema, cvExtractionMessages, groundFields, parseModelJson, type CvExtraction } from "./fields"

export type CvAutofillAvailability = { enabled: true } | { enabled: false; reason: string }

const BY_HAND = "You can still fill in the details by hand."

/** Whether CV auto-fill may send data to the AI for this user's active organisation. Fails closed. */
export async function cvAutofillAvailability(user: { id: string; activeOrganisationId?: string | null }): Promise<CvAutofillAvailability> {
  if (process.env.AI_ASSISTANT_ENABLED?.trim().toLowerCase() !== "on")
    return { enabled: false, reason: `AI features are switched off on this system. ${BY_HAND}` }
  if (!openRouterConfig())
    return { enabled: false, reason: `The AI service is not set up yet (an administrator needs to configure OpenRouter). ${BY_HAND}` }
  const orgOn = await withActiveOrganisationContext(user.id, user.activeOrganisationId, async (tx) => {
    const [row] = await tx
      .select({ aiEnabled: organisationSettings.aiEnabled })
      .from(organisationSettings)
      .where(eq(organisationSettings.organisationId, getCurrentOrgId()!))
      .limit(1)
    return row?.aiEnabled === true
  }).catch(() => false)
  if (!orgOn) return { enabled: false, reason: `AI is switched off for your organisation. An administrator can turn it on. ${BY_HAND}` }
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
