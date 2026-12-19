/**
 * When may chat data leave Meptor for an external AI model?
 *
 * The organisation switch (`organisation_settings.ai_enabled`, default off) is the explicit
 * opt-in: an owner/admin turns it on in Settings → AI assistant after reading the privacy note.
 * That deliberate choice is the gate, so the deployment switch no longer has to be set as well —
 * an unset `AI_ASSISTANT_ENABLED` does not silently block an organisation that opted in and has
 * OpenRouter configured. Setting `AI_ASSISTANT_ENABLED=off` remains a deployment-wide kill
 * switch that wins over every organisation switch.
 *
 * Fail-closed throughout: no OpenRouter key, kill switch on, organisation switch off (or the
 * settings row missing/unreadable) all mean no provider call. The built-in help guide and the
 * keyword search keep working in every blocked state.
 *
 * Pure and client-safe so the route, the settings page and tests share one definition.
 */

export type AiGateBlock = "deployment_off" | "not_configured" | "org_off"

export type AiGate = { allowed: true; block: null } | { allowed: false; block: AiGateBlock }

/** Values that count as the deployment kill switch being deliberately thrown. */
const KILL_SWITCH_VALUES = new Set(["off", "false", "0", "no", "disabled"])

export function isDeploymentKillSwitch(envValue: string | undefined | null): boolean {
  return KILL_SWITCH_VALUES.has(envValue?.trim().toLowerCase() ?? "")
}

/**
 * Decide the gate. `orgAiEnabled` is `null` when it has not been read yet (greetings and guide
 * answers must not touch the database): then only the deployment/config blocks can be reported,
 * and `allowed` stays false until the organisation switch is confirmed on.
 */
export function evaluateAiGate(input: {
  envValue: string | undefined | null
  openRouterConfigured: boolean
  orgAiEnabled: boolean | null
}): AiGate {
  if (isDeploymentKillSwitch(input.envValue)) return { allowed: false, block: "deployment_off" }
  if (!input.openRouterConfigured) return { allowed: false, block: "not_configured" }
  if (input.orgAiEnabled !== true) return { allowed: false, block: "org_off" }
  return { allowed: true, block: null }
}

/** Only an organisation owner/admin holds `org:settings:manage` and may flip the switch. */
export function canManageAiAssistant(orgRole: string | null | undefined): boolean {
  return orgRole === "owner" || orgRole === "admin"
}

/** Where the switch lives, said the same way in the chat, the settings page and the docs. */
export const AI_SETTINGS_PATH = "Settings → AI assistant"

/**
 * Plain-English reason the AI could not answer, for the chat window. Admins are told exactly
 * where to fix it; other staff get one simple line and no deployment details.
 */
export function aiGateMessage(block: AiGateBlock, opts: { canManage: boolean }): string {
  if (!opts.canManage) return "The AI assistant is not switched on yet. Please ask an administrator to enable it."
  switch (block) {
    case "org_off":
      return `The AI assistant is switched off for your organisation. Turn it on in ${AI_SETTINGS_PATH} (the "AI assistant" switch).`
    case "not_configured":
      return "The AI assistant is not set up on this deployment yet (no OpenRouter key is configured). Please ask whoever manages the deployment to add OPENROUTER_API_KEY."
    case "deployment_off":
      return "The AI assistant is switched off for this whole deployment (AI_ASSISTANT_ENABLED=off). Remove that setting, or set it to on, to let organisations use the assistant."
  }
}
