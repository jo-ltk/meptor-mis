import { describe, expect, it } from "vitest"
import { candidateInput, incomeRecordSchema, leadCreateSchema, targetSchema } from "@/lib/entry-validation"

const base = { name: "Anjali", enquiryDate: "2026-01-05", sourceId: "1", stageId: "1", phone: "", email: "", jobRole: "", location: "", assignedTo: "", notes: "" }

describe("hostile text in entry fields", () => {
  it.each([
    ["emoji", "Anjali 😀👍🏽"],
    ["Malayalam", "അഞ്ജലി നായർ"],
    ["XSS", `<script>alert(1)</script><img src=x onerror=alert(1)>`],
    ["SQL-shaped", `Robert'); DROP TABLE candidates;--`],
  ])("accepts %s as plain text", (_n, v) => {
    expect(candidateInput.safeParse({ ...base, name: v }).success).toBe(true)
  })

  it("rejects NUL bytes (Postgres cannot store \\u0000) with a field message", () => {
    for (const field of ["name", "notes", "jobRole", "location", "assignedTo"]) {
      const r = candidateInput.safeParse({ ...base, [field]: "bad\u0000text" })
      expect(r.success, field).toBe(false)
    }
    expect(leadCreateSchema.safeParse({ ...base, leadType: "employer", contactPerson: "a\u0000b", phone: "", email: "", positionsRequired: "", paymentModel: "", feeDiscussion: "", serviceType: "", conversionStatus: "", followUpDate: "", confirmDuplicate: false, recruitmentStatus: "", placementStatus: "", consultationStatus: "", commercialDetails: "", proposalAgreementStatus: "", followUpStatus: "" }).success).toBe(false)
    expect(incomeRecordSchema.safeParse({ externalId: "a\u0000", incomeDate: "2026-01-01", incomeType: "candidate", status: "paid", amount: "10", currency: "INR", invoiceDate: "", relatedExternalId: "", notes: "" }).success).toBe(false)
    expect(targetSchema.safeParse({ periodType: "month", periodStart: "2026-01-01", incomeType: "all", currency: "INR", targetAmount: "10", notes: "x\u0000" }).success).toBe(false)
  })

  it("rejects huge text", () => {
    expect(candidateInput.safeParse({ ...base, notes: "x".repeat(4001) }).success).toBe(false)
    expect(candidateInput.safeParse({ ...base, name: "x".repeat(181) }).success).toBe(false)
  })

  it("money: hex / exponent / blank strings are not amounts", () => {
    const inc = (amount: unknown) => incomeRecordSchema.safeParse({ externalId: "a", incomeDate: "2026-01-01", incomeType: "candidate", status: "paid", amount, currency: "INR", invoiceDate: "", relatedExternalId: "", notes: "" }).success
    for (const bad of ["0x10", "", " ", "-5", "0", "1e3", "NaN", "Infinity", "1,000", null]) expect(inc(bad), String(bad)).toBe(false)
    for (const ok of ["10", "10.5", "1000.00", 10]) expect(inc(ok), String(ok)).toBe(true)
  })
})
