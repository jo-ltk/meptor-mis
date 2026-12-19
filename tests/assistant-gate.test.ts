/**
 * AI assistant gate: the organisation opt-in (Settings → AI assistant, default off) is what
 * lets chat data go to OpenRouter. An unset deployment switch must not block an opted-in
 * organisation; AI_ASSISTANT_ENABLED=off is a kill switch; no key / org off fail closed.
 */
import { describe, expect, it } from "vitest"
import { aiGateMessage, canManageAiAssistant, evaluateAiGate, isDeploymentKillSwitch } from "@/lib/assistant/gate"

describe("deployment kill switch", () => {
  it("is off only when explicitly set to an off value", () => {
    for (const v of ["off", "OFF", " off ", "false", "0", "no", "disabled"]) expect(isDeploymentKillSwitch(v), v).toBe(true)
    for (const v of [undefined, null, "", "on", "true", "1", "yes"]) expect(isDeploymentKillSwitch(v), String(v)).toBe(false)
  })
})

describe("evaluateAiGate", () => {
  it("allows an opted-in organisation when OpenRouter is configured and the env switch is unset", () => {
    expect(evaluateAiGate({ envValue: undefined, openRouterConfigured: true, orgAiEnabled: true })).toEqual({
      allowed: true,
      block: null,
    })
    expect(evaluateAiGate({ envValue: "", openRouterConfigured: true, orgAiEnabled: true }).allowed).toBe(true)
    expect(evaluateAiGate({ envValue: "on", openRouterConfigured: true, orgAiEnabled: true }).allowed).toBe(true)
  })

  it("fails closed when the organisation has not opted in", () => {
    for (const orgAiEnabled of [false, null] as const)
      expect(evaluateAiGate({ envValue: undefined, openRouterConfigured: true, orgAiEnabled })).toEqual({
        allowed: false,
        block: "org_off",
      })
  })

  it("fails closed with no OpenRouter key, even when the organisation opted in", () => {
    expect(evaluateAiGate({ envValue: undefined, openRouterConfigured: false, orgAiEnabled: true })).toEqual({
      allowed: false,
      block: "not_configured",
    })
  })

  it("explicit off wins over the organisation switch and a configured key", () => {
    expect(evaluateAiGate({ envValue: "off", openRouterConfigured: true, orgAiEnabled: true })).toEqual({
      allowed: false,
      block: "deployment_off",
    })
  })
})

describe("who may flip the switch", () => {
  it("is owner/admin only", () => {
    expect(canManageAiAssistant("owner")).toBe(true)
    expect(canManageAiAssistant("admin")).toBe(true)
    for (const role of ["manager", "employee", "viewer", null, undefined, ""]) expect(canManageAiAssistant(role)).toBe(false)
  })
})

describe("aiGateMessage", () => {
  it("tells an admin exactly where the organisation switch is", () => {
    const message = aiGateMessage("org_off", { canManage: true })
    expect(message).toContain("Settings → AI assistant")
    expect(message).toMatch(/switched off for your organisation/)
  })

  it("distinguishes not-configured and deployment-off for an admin", () => {
    expect(aiGateMessage("not_configured", { canManage: true })).toMatch(/not set up.*OpenRouter/)
    expect(aiGateMessage("deployment_off", { canManage: true })).toMatch(/AI_ASSISTANT_ENABLED=off/)
  })

  it("gives staff one simple line with no deployment details, whatever the block", () => {
    for (const block of ["org_off", "not_configured", "deployment_off"] as const) {
      const message = aiGateMessage(block, { canManage: false })
      expect(message).toBe("The AI assistant is not switched on yet. Please ask an administrator to enable it.")
      expect(message).not.toMatch(/OPENROUTER|AI_ASSISTANT|Settings/)
    }
  })
})
