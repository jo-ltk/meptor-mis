import { describe, expect, it } from "vitest"
import { normaliseInvoiceIssuer } from "@/lib/business-development/invoice-document"
import { locationForPath } from "@/lib/nav"

describe("invoice bank details from settings", () => {
  it("keeps bank fields from a partial stored issuer", () => {
    const iss = normaliseInvoiceIssuer({ bankName: "HDFC Bank", accountNumber: "50200012345678", ifsc: "HDFC0001234" })
    expect(iss.bankName).toBe("HDFC Bank")
    expect(iss.accountNumber).toBe("50200012345678")
    expect(iss.ifsc).toBe("HDFC0001234")
    expect(iss.name).toBeTruthy()
  })

  it("recovers bank fields from double-encoded JSON settings", () => {
    const iss = normaliseInvoiceIssuer(JSON.stringify({ bankName: "SBI", upiId: "meptor@upi" }))
    expect(iss.bankName).toBe("SBI")
    expect(iss.upiId).toBe("meptor@upi")
  })

  it("falls back to defaults for junk values", () => {
    const iss = normaliseInvoiceIssuer({ bankName: 42, logoWidth: "wide" })
    expect(iss.bankName).toBe("")
    expect(iss.logoWidth).toBeGreaterThan(0)
  })
})

describe("breadcrumb areas", () => {
  it("does not call imports, ads or the dashboard Recruitment", () => {
    expect(locationForPath("/dashboard/imports/history")?.module).toBe("data")
    expect(locationForPath("/dashboard/meta-ads")?.module).toBe("ads")
    expect(locationForPath("/dashboard")?.module).toBe("overview")
    expect(locationForPath("/dashboard/candidates")?.module).toBe("recruitment")
    expect(locationForPath("/dashboard/companies/abc/balance")).toMatchObject({
      module: "business-development",
      section: "Companies",
      nested: true,
    })
    expect(locationForPath("/dashboard/leads/new")).toMatchObject({ module: "recruitment", nested: true })
  })
})
