import { describe, expect, it } from "vitest"
import { contactLockKeys, emailKey, phoneKey, phoneProblem } from "@/lib/contact-keys"

describe("contact keys (one duplicate rule for forms and imports)", () => {
  it("phone numbers match regardless of country code, trunk prefix and formatting", () => {
    const k = phoneKey("+44 7700 900123")
    expect(k).toBe("7700900123")
    expect(phoneKey("07700 900123")).toBe(k)
    expect(phoneKey("(7700) 900-123")).toBe(k)
    expect(phoneKey("+91 98111 22233")).toBe(phoneKey("9811122233"))
  })
  it("too-short numbers and empty values never match", () => {
    expect(phoneKey("12345")).toBeNull()
    expect(phoneKey("")).toBeNull()
    expect(phoneKey(null)).toBeNull()
    expect(emailKey("  A@B.com ")).toBe("a@b.com")
    expect(emailKey("")).toBeNull()
  })
  it("typed phone validation: digits and separators only, 7-15 digits", () => {
    for (const ok of ["", "+44 7700 900123", "0484-2345678", "(0484) 234 5678", "98111 22233"]) expect(phoneProblem(ok)).toBeNull()
    for (const bad of ["call me maybe", "12345", "+44 7700 900123 ext 5", "1234567890123456", "98111x22233"])
      expect(phoneProblem(bad)).toMatch(/valid phone number/)
  })
  it("a phone number must be complete: 10-digit mobile (+91 / 0 allowed) or + country code", () => {
    for (const ok of ["9847043210", "+91 98470 43210", "+919847043210", "919847043210", "09847043210", "0091 98470 43210", "+1 555 0100 000", "+971 50 123 4567"])
      expect(phoneProblem(ok)).toBeNull()
    for (const bad of ["984704321", "98470 4321", "+91 98470 4321", "+91 98470 432100", "+1234567", "0984704321", "98470432101"])
      expect(phoneProblem(bad)).toMatch(/valid phone number/)
  })
  it("lock keys are scoped by record type and sorted (no lock-order deadlock)", () => {
    expect(contactLockKeys("candidate", "7700900123", "a@b.com")).toEqual(["lead:candidate:e:a@b.com", "lead:candidate:p:7700900123"])
    expect(contactLockKeys("employer", null, null)).toEqual([])
  })
})
