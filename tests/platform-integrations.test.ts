import { describe, expect, it } from "vitest"
import { decryptSecret, encryptSecret, isIntegrationProvider, maskSecret } from "@/lib/integrations"
import { isPlatformAdmin } from "@/lib/platform-admin"

describe("platform admin & integration security", () => {
  it("separates platform admin from ordinary users and org owners", () => {
    expect(isPlatformAdmin({ role: "admin", email: "admin@meptor.test" })).toBe(true)
    expect(isPlatformAdmin({ role: "manager", email: "mgr@meptor.test" })).toBe(false)
    expect(isPlatformAdmin({ role: "employee", email: "emp@meptor.test" })).toBe(false)
    expect(isPlatformAdmin({ role: "viewer", email: "owner@meptor.test" })).toBe(false)
    expect(isPlatformAdmin(null)).toBe(false)
  })

  it("encrypts and decrypts integration secrets with AES-256-GCM and masks hints", () => {
    const raw = "re_test_secret_key_987654"
    const encrypted = encryptSecret(raw)
    expect(encrypted).not.toContain(raw)
    expect(encrypted.split(":")).toHaveLength(3)
    expect(decryptSecret(encrypted)).toBe(raw)
    expect(maskSecret(raw)).toBe("••••7654")
    expect(maskSecret("abc")).toBe("••••")
  })

  it("validates supported integration providers", () => {
    expect(isIntegrationProvider("resend")).toBe(true)
    expect(isIntegrationProvider("openrouter")).toBe(true)
    expect(isIntegrationProvider("webhook")).toBe(true)
    expect(isIntegrationProvider("unknown_provider")).toBe(false)
  })
})
