/**
 * Smart column matching for Excel imports – POST /api/imports/match-columns
 * Body: { dataType, sheetName, headers, sampleRows, base } where sampleRows are a few rows of the
 * sheet and base is the deterministic mapping already applied. dataType null = "which section is
 * this?": the reply then names the section too, or keeps null when the model is not sure.
 *
 * Runs outside the import transaction so a slow model never holds a DB connection.
 * Only header names and column value-shapes reach OpenRouter (see column-match.ts);
 * nothing is stored or logged. Any failure returns the base mapping unchanged, so the
 * import screen behaves exactly as it did before this existed. No AI wording in replies.
 */
import { z } from "zod"
import { apiError } from "@/lib/api"
import { complete, FREE_IMPORT_MODELS, IMPORT_MAX_PRICE, importModels, openRouterConfig, OpenRouterError } from "@/lib/assistant/openrouter"
import { rateLimit } from "@/lib/assistant/rate-limit"
import { DATA_TYPE_DESCRIPTION, DATA_TYPES, type DataType } from "@/lib/domain"
import { importableTypes } from "@/lib/imports/access"
import { matchColumns, MATCH_TIMEOUT_MS, UNDERSTAND_TIMEOUT_MS, understandSheet, type Ask } from "@/lib/imports/column-match"
import { FIELDS } from "@/lib/imports/fields"
import { organisationAllowsAi } from "@/lib/assistant/org-ai"
import { requirePermission } from "@/lib/session"

export const maxDuration = 30

const bodySchema = z.object({
  dataType: z.enum(DATA_TYPES).nullable(),
  sheetName: z.string().max(200).default(""),
  headers: z.array(z.string().max(200)).max(80),
  sampleRows: z.array(z.array(z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).max(80)).max(10),
  base: z.record(z.string(), z.string()),
})

export async function POST(req: Request) {
  let user
  let allowed: DataType[]
  try {
    user = await requirePermission("imports:manage")
    allowed = await importableTypes(user)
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
  const unchanged = () => Response.json({ dataType: body.dataType, mapping: body.base, matched: 0 }, { headers: noStore })
  // One request per worksheet of a workbook. Without the AI, phone and e-mail columns are still found by their values.
  const aiReady = !!openRouterConfig() && rateLimit(`import-match:${user.id}`, 30, 60_000).ok && (await organisationAllowsAi(user))

  const ask: Ask = async ({ system, user: prompt }, signal) => {
    if (!aiReady) throw new Error("AI not available")
    const messages = [
      { role: "system" as const, content: system },
      { role: "user" as const, content: prompt },
    ]
    const options = {
      maxTokens: 1200,
      temperature: 0,
      timeoutMs: body.dataType ? MATCH_TIMEOUT_MS : UNDERSTAND_TIMEOUT_MS,
      withinTimeout: true,
      signal,
      extra: { reasoning: { effort: "low", exclude: true }, response_format: { type: "json_object" } },
    }
    try {
      return (await complete(messages, { ...options, models: importModels(), maxPrice: IMPORT_MAX_PRICE })).text
    } catch (e) {
      // No credit on the account: a free model may still answer.
      if (!(e instanceof OpenRouterError) || e.kind !== "billing") throw e
      return (await complete(messages, { ...options, models: FREE_IMPORT_MODELS })).text
    }
  }

  if (!body.dataType) {
    const sections = allowed.map((t) => ({ key: t, description: DATA_TYPE_DESCRIPTION[t], fields: FIELDS[t] }))
    const found = await understandSheet({ sheetName: body.sheetName, headers: body.headers, rows: body.sampleRows, sections }, ask)
    if (!found) return unchanged()
    return Response.json(
      { dataType: found.section, mapping: found.mapping, matched: Object.keys(found.mapping).length },
      { headers: noStore },
    )
  }

  const fields = FIELDS[body.dataType]
  const validKeys = new Set(fields.map((f) => f.key))
  const base = Object.fromEntries(Object.entries(body.base).filter(([k, v]) => validKeys.has(k) && body.headers.includes(v)))
  const result = await matchColumns({ headers: body.headers, rows: body.sampleRows, fields, base }, ask)
  return Response.json({ dataType: body.dataType, ...result }, { headers: noStore })
}
