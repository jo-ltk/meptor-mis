/**
 * Smart column matching for Excel imports – POST /api/imports/match-columns
 * Body: { dataType, headers, sampleRows, base } where sampleRows are a few rows the
 * mapping screen already shows and base is the deterministic mapping already applied.
 *
 * Runs outside the import transaction so a slow model never holds a DB connection.
 * Only header names and column value-shapes reach OpenRouter (see column-match.ts);
 * nothing is stored or logged. Any failure returns the base mapping unchanged, so the
 * import screen behaves exactly as it did before this existed. No AI wording in replies.
 */
import { z } from "zod"
import { apiError } from "@/lib/api"
import { complete, openRouterConfig } from "@/lib/assistant/openrouter"
import { rateLimit } from "@/lib/assistant/rate-limit"
import { DATA_TYPES } from "@/lib/domain"
import { matchColumns, MATCH_TIMEOUT_MS } from "@/lib/imports/column-match"
import { FIELDS } from "@/lib/imports/fields"
import { requirePermission } from "@/lib/session"

export const maxDuration = 20

const bodySchema = z.object({
  dataType: z.enum(DATA_TYPES),
  headers: z.array(z.string().max(200)).max(80),
  sampleRows: z.array(z.array(z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).max(80)).max(10),
  base: z.record(z.string(), z.string()),
})

export async function POST(req: Request) {
  let user
  try {
    user = await requirePermission("imports:manage")
  } catch (e) {
    return apiError(e)
  }
  const noStore = { "Cache-Control": "no-store" }
  let body: z.infer<typeof bodySchema>
  try {
    body = bodySchema.parse(await req.json())
  } catch {
    return Response.json({ error: "Bad request." }, { status: 400, headers: noStore })
  }
  // Deterministic mapping only when the model is not configured: same screen as before.
  if (!openRouterConfig()) return Response.json({ mapping: body.base, matched: 0 }, { headers: noStore })
  const limited = rateLimit(`import-match:${user.id}`, 10, 60_000)
  if (!limited.ok) return Response.json({ mapping: body.base, matched: 0 }, { headers: noStore })

  const fields = FIELDS[body.dataType]
  const validKeys = new Set(fields.map((f) => f.key))
  const base = Object.fromEntries(
    Object.entries(body.base).filter(([k, v]) => validKeys.has(k) && body.headers.includes(v)),
  )
  const result = await matchColumns(
    { headers: body.headers, rows: body.sampleRows, fields, base },
    async ({ system, user: prompt }, signal) => {
      const { text } = await complete(
        [
          { role: "system", content: system },
          { role: "user", content: prompt },
        ],
        { maxTokens: 800, temperature: 0, timeoutMs: MATCH_TIMEOUT_MS, withinTimeout: true, signal },
      )
      return text
    },
  )
  return Response.json(result, { headers: noStore })
}
