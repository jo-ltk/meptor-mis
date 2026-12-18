import { describe, expect, it, vi } from "vitest"
import { z } from "zod"

vi.mock("server-only", () => ({}))

import { friendlyError } from "@/lib/api"

const DEFAULT_ZOD = /^(Too small|Too big|Invalid input|Invalid (string|option|format|UUID|email))/i

function errorOf(schema: z.ZodType, value: unknown) {
  const r = schema.safeParse(value)
  if (r.success) throw new Error("expected a parse failure")
  return r.error
}

describe("friendlyError turns library-default Zod messages into plain ones", () => {
  const schema = z.object({ invoiceNumber: z.string().trim().min(1).max(5), workOrderId: z.uuid(), count: z.number() })

  it("never shows Zod's default wording", () => {
    for (const bad of [{ invoiceNumber: "", workOrderId: "x", count: 1 }, { invoiceNumber: "toolong", workOrderId: "x", count: 1 }, { invoiceNumber: "ok", workOrderId: "nope", count: 1 }, { invoiceNumber: "ok", workOrderId: crypto.randomUUID() }]) {
      expect(friendlyError(errorOf(schema, bad))).not.toMatch(DEFAULT_ZOD)
    }
  })

  it("names the field and the problem", () => {
    expect(friendlyError(errorOf(schema, { invoiceNumber: "", workOrderId: crypto.randomUUID(), count: 1 }))).toBe("Invoice number is required.")
    expect(friendlyError(errorOf(schema, { invoiceNumber: "toolong", workOrderId: crypto.randomUUID(), count: 1 }))).toBe(
      "Invoice number is too long (at most 5 characters).",
    )
  })

  it("keeps messages the schema author wrote", () => {
    expect(friendlyError(errorOf(z.object({ a: z.string().min(1, "Enter the candidate's name.") }), { a: "" }))).toBe("Enter the candidate's name.")
  })
})
