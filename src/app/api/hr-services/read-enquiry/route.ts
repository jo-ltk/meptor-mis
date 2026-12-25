/**
 * POST /api/hr-services/read-enquiry: what the instant reading in the browser could not find in a pasted enquiry. Same permission and
 * module as adding the enquiry. The text is not stored or logged, and goes to the AI without phone numbers and e-mail addresses.
 * Always answers `{ fields }`, empty when the AI is off, busy or limited: the form works without it.
 */
import { z } from "zod"
import { apiError } from "@/lib/api"
import { dbRateLimit, rateLimit } from "@/lib/assistant/rate-limit"
import { AI_FIELDS, ENQUIRY_MAX } from "@/lib/enquiry-autofill/parse"
import { askForMissing } from "@/lib/enquiry-autofill/service"
import { requireLeadTypeModule, requirePermission } from "@/lib/session"

export const maxDuration = 15

const body = z.object({
  text: z.string().trim().min(1).max(ENQUIRY_MAX),
  missing: z.array(z.enum(AI_FIELDS)).max(AI_FIELDS.length),
  services: z.array(z.string().max(180)).max(200),
})
const answer = (fields: object, status = 200) => Response.json({ fields }, { status, headers: { "Cache-Control": "no-store" } })

export async function POST(req: Request) {
  try {
    const user = await requirePermission("imports:manage")
    await requireLeadTypeModule("hr_service")
    const parsed = body.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return answer({}, 400)
    const key = `enquiry-read:${user.id}`
    const allowed = rateLimit(key, 10, 60_000).ok && (await dbRateLimit(key, 60, 60 * 60_000).catch(() => ({ ok: true }))).ok
    const { text, missing, services } = parsed.data
    return answer(allowed ? await askForMissing(text, missing, services, req.signal) : {})
  } catch (e) {
    return apiError(e)
  }
}
