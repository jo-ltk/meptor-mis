/**
 * POST /api/drop-to-fill/ask: what the local rules could not find in a dropped or pasted text. Same permission and module as saving the
 * form. Only sections that may use AI are accepted, so money can never get here; ask-ai.ts refuses bank messages and masks the rest.
 * Always answers `{ fields, check }`, empty when the AI is off, busy or limited: the form works without it. Nothing is stored or logged.
 */
import { z } from "zod"
import { apiError } from "@/lib/api"
import { organisationAllowsAi } from "@/lib/assistant/org-ai"
import { dbRateLimit, rateLimit } from "@/lib/assistant/rate-limit"
import { requireSection } from "@/lib/drop-to-fill/access"
import { askForMissing } from "@/lib/drop-to-fill/ask-ai"
import { MAX_TEXT, SECTION_IDS, section } from "@/lib/drop-to-fill/sections"

export const maxDuration = 20

const body = z.object({
  section: z.enum(SECTION_IDS).refine((id) => !!section(id).ai),
  text: z.string().trim().min(1).max(MAX_TEXT),
  missing: z.array(z.string().max(40)).min(1).max(20),
  choices: z.record(z.string().max(40), z.array(z.string().max(180)).max(200)).default({}),
})
const answer = (found: object, status = 200) => Response.json(found, { status, headers: { "Cache-Control": "no-store" } })
const EMPTY = { fields: {}, check: [] }

export async function POST(req: Request) {
  try {
    const parsed = body.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return answer(EMPTY, 400)
    const { section: id, text, missing, choices } = parsed.data
    const user = await requireSection(id)
    const key = `drop-ask:${user.id}`
    const allowed = rateLimit(key, 10, 60_000).ok && (await dbRateLimit(key, 60, 60 * 60_000).catch(() => ({ ok: true }))).ok
    return answer(allowed && (await organisationAllowsAi(user)) ? await askForMissing(id, text, missing, choices, req.signal) : EMPTY)
  } catch (e) {
    return apiError(e)
  }
}
