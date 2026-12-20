/**
 * Candidate auto-fill from a CV – POST /api/candidates/extract-cv (multipart form, field "file").
 *
 * 1. Sign-in, the same permission as creating a candidate (imports:manage), the Recruitment module and Candidates part
 *    switched on, all in the active organisation (requirePermission / requireLeadTypeModule).
 * 2. OpenRouter must be configured (same rule as the logo lookup; else 503 with a plain reason, staff fill in by hand).
 * 3. Per-user rate limit: a burst limit per instance, then a shared hourly limit (same store as the assistant).
 * 4. Size cap (CV_MAX_BYTES) while reading the body; file type by signature (magic bytes), not by name.
 * 5. Text extraction in memory, then ONE OpenRouter request with the text only; the reply is Zod-validated and checked
 *    against the CV text before anything is returned.
 *
 * Nothing is stored: not the file, not the text, not the result. Staff review the values in a popup, apply them to the
 * form and save it normally. CV text and extracted values are never logged (error kinds and names only).
 */
import { apiError, safeErrorFacts } from "@/lib/api"
import { aiErrorMessage, isSetupError, OpenRouterError } from "@/lib/assistant/openrouter"
import { dbRateLimit, rateLimit } from "@/lib/assistant/rate-limit"
import { CV_MAX_BYTES, type CvExtraction } from "@/lib/cv-autofill/fields"
import { CvFileError, detectCvKind, extractCvText } from "@/lib/cv-autofill/extract-text"
import { CvAiReplyError, extractCandidateFields, type CvStage } from "@/lib/cv-autofill/service"
import { requireLeadTypeModule, requirePermission } from "@/lib/session"

export const maxDuration = 30

/** Multipart overhead (boundaries, headers) allowed on top of the file itself. */
const FORM_OVERHEAD = 16 * 1024
const BY_HAND = "You can still fill in the details by hand."

function json(status: number, error: string, headers: Record<string, string> = {}) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store", ...headers } })
}

/** Read the body, stopping as soon as it passes the cap (a missing or false Content-Length cannot get round it). */
async function readCapped(req: Request, max: number): Promise<Uint8Array | null> {
  if (!req.body) return new Uint8Array()
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out
}

/** The file name shown back in the popup: base name only, no control characters, bounded. */
function displayName(name: string) {
  return (
    name
      .split(/[\\/]/)
      .pop()!
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, 120) || "CV"
  )
}

function aiFailureMessage(e: unknown, aborted: boolean): string {
  if (aborted) return "Cancelled."
  if (e instanceof CvAiReplyError || (e instanceof OpenRouterError && e.kind === "bad_response"))
    return `The AI gave an empty or unusable reply. Please try again in a moment. ${BY_HAND}`
  if (e instanceof OpenRouterError) return `${aiErrorMessage(e)} ${BY_HAND}`
  return `Something went wrong while reading the CV. ${BY_HAND}`
}

export async function POST(req: Request) {
  let user
  try {
    user = await requirePermission("imports:manage")
    await requireLeadTypeModule("candidate")
  } catch (e) {
    return apiError(e)
  }

  // Instant local extraction needs no AI setup; the AI top-up is optional (service.ts).
  const key = `cv-extract:${user.id}`
  let limited = rateLimit(key, 5, 60_000)
  if (limited.ok) {
    try {
      limited = await dbRateLimit(key, 30, 60 * 60_000)
    } catch {
      console.warn("[cv-autofill] shared rate-limit store unavailable; per-instance limit applied")
    }
  }
  if (!limited.ok)
    return json(429, `Too many CVs read in a short time. Please wait ${limited.retryAfter} seconds and try again.`, {
      "Retry-After": String(limited.retryAfter),
    })

  const tooLarge = `The CV is larger than ${CV_MAX_BYTES / 1024 / 1024} MB. Please use a smaller file. ${BY_HAND}`
  if (Number(req.headers.get("content-length") ?? 0) > CV_MAX_BYTES + FORM_OVERHEAD) return json(413, tooLarge)
  let file: File
  try {
    const body = await readCapped(req, CV_MAX_BYTES + FORM_OVERHEAD)
    if (!body) return json(413, tooLarge)
    const form = await new Response(body as BodyInit, { headers: { "Content-Type": req.headers.get("content-type") ?? "" } }).formData()
    const value = form.get("file")
    if (!(value instanceof File)) return json(400, "Choose a CV file (PDF, DOC or DOCX).")
    file = value
  } catch {
    return json(400, "The file could not be uploaded. Please choose it again.")
  }
  if (file.size > CV_MAX_BYTES) return json(413, tooLarge)
  const sourceName = displayName(file.name)

  let text: string
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    text = await extractCvText(detectCvKind(sourceName, bytes), bytes)
  } catch (e) {
    if (e instanceof CvFileError) return json(e.status, e.message)
    console.warn("[cv-autofill] text extraction failed", safeErrorFacts(e))
    return json(422, `This file could not be read. ${BY_HAND}`)
  }

  // Streaming progress (NDJSON): "instant" fields arrive before any AI wait, then "done".
  if (req.headers.get("accept")?.includes("application/x-ndjson")) {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({
      async start(controller) {
        const send = (obj: unknown) => controller.enqueue(encoder.encode(JSON.stringify(obj) + "\n"))
        try {
          send({ stage: "text" })
          await extractCandidateFields(text, {
            signal: req.signal,
            onStage: (s: CvStage) =>
              send(s.result ? { stage: s.stage, result: { ...s.result, sourceName } satisfies CvExtraction } : { stage: s.stage }),
          })
        } catch (e) {
          send({ stage: "error", error: aiFailureMessage(e, req.signal.aborted) })
        } finally {
          controller.close()
        }
      },
    })
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } })
  }

  try {
    const result = await extractCandidateFields(text, { signal: req.signal })
    const payload: CvExtraction = { ...result, sourceName }
    return Response.json(payload, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    if (req.signal.aborted) return json(499, "Cancelled.")
    if (e instanceof CvAiReplyError || (e instanceof OpenRouterError && e.kind === "bad_response")) {
      console.warn("[cv-autofill] AI reply failed validation")
      return json(502, `The AI gave an empty or unusable reply. Please try again in a moment. ${BY_HAND}`)
    }
    if (e instanceof OpenRouterError) {
      console.warn(`[cv-autofill] AI request failed (${e.kind}${e.status ? ` ${e.status}` : ""})`)
      return json(isSetupError(e) ? 503 : 502, `${aiErrorMessage(e)} ${BY_HAND}`)
    }
    console.error("[cv-autofill] request failed", safeErrorFacts(e))
    return json(500, `Something went wrong while reading the CV. ${BY_HAND}`)
  }
}
