"use server"

import { friendlyError, type ActionResult } from "@/lib/api"
import { complete, openRouterConfig, OpenRouterError, visionModels } from "@/lib/assistant/openrouter"
import { organisationAllowsAi } from "@/lib/assistant/org-ai"
import { dbRateLimit } from "@/lib/assistant/rate-limit"
import { AssetRejectedError, IMAGE_MIME, validateAsset } from "@/lib/branding/assets"
import { normaliseHex } from "@/lib/branding/colour"
import { logoMessages, parseLogoSuggestion, type LogoSuggestion } from "@/lib/branding/logo-suggestion"
import { requirePermission } from "@/lib/session"

/**
 * Reads an uploaded logo with a vision model (OpenRouter) and suggests a theme: main colour, palette, a theme name, a mood
 * line and tagline ideas. Nothing is saved here; the branding is only stored when the person continues.
 *
 * `data: null` means "no AI suggestion" (AI not configured, every model busy, or an unreadable answer): the caller keeps
 * the colours it measured from the logo in the browser, so the step always works. The logo is validated with the same
 * rules as a saved logo, and no database transaction is held open while the model answers.
 */
export async function suggestBrandingFromLogoAction(form: FormData): Promise<ActionResult<LogoSuggestion | null>> {
  try {
    const me = await requirePermission("settings:manage")
    if (!openRouterConfig() || !(await organisationAllowsAi(me))) return { ok: true, data: null }
    const file = form.get("logo")
    if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose a logo first." }
    const bytes = new Uint8Array(await file.arrayBuffer())
    const type = validateAsset("logo", bytes)
    const limited = await dbRateLimit(`brand-logo:${me.id}`, 8, 10 * 60_000)
    if (!limited.ok) return { ok: false, error: `You have checked several logos in a row. Try again in ${limited.retryAfter} seconds.` }
    const company = String(form.get("company") ?? "")
    const measured = String(form.get("measured") ?? "")
      .split(",")
      .map((c) => normaliseHex(c))
      .filter((c): c is string => !!c)
      .slice(0, 4)
    const image = `data:${IMAGE_MIME[type]};base64,${Buffer.from(bytes).toString("base64")}`
    const { text } = await complete(logoMessages(image, company, measured), {
      maxTokens: 350,
      temperature: 0.4,
      timeoutMs: 25_000,
      models: visionModels(),
    })
    return { ok: true, data: parseLogoSuggestion(text) }
  } catch (e) {
    if (e instanceof AssetRejectedError) return { ok: false, error: e.message }
    if (e instanceof OpenRouterError) return { ok: true, data: null }
    return { ok: false, error: friendlyError(e) }
  }
}
