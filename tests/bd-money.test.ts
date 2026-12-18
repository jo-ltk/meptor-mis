import { describe, expect, it } from "vitest"
import {
  computeQuoteLine,
  computeQuoteTotals,
  parseMinorAmount,
  parseNonNegativeMinorAmount,
  parseQuantity,
  parseTaxRate,
  validateAllocation,
  validateInvoiceTotal,
} from "@/lib/business-development/rules"

const line = (q: string, price: string, discount = "0", tax = "0", description = "Item") => ({
  description,
  quantityMilli: parseQuantity(q),
  unitPriceMinor: parseNonNegativeMinorAmount(price),
  discountMinor: parseNonNegativeMinorAmount(discount),
  taxRateBp: parseTaxRate(tax),
})

describe("BD money: parsing to integer minor units", () => {
  it("parses amounts exactly, without floating point drift", () => {
    expect(parseMinorAmount("0.10")).toBe(10)
    expect(parseMinorAmount("0.29")).toBe(29) // 0.29 * 100 = 28.999999999999996 in floating point
    expect(parseMinorAmount("1,234,567.89")).toBe(123456789)
    expect(parseMinorAmount("19.9")).toBe(1990)
  })
  it("rejects negative, zero, malformed and over-precise amounts", () => {
    for (const bad of ["-1", "0", "0.00", "1.234", "abc", "", "1e3", "NaN"]) expect(() => parseMinorAmount(bad)).toThrow()
  })
  it("parses quantities (thousandths) and tax rates (basis points)", () => {
    expect(parseQuantity("1.5")).toBe(1500)
    expect(parseQuantity("2")).toBe(2000)
    expect(() => parseQuantity("0")).toThrow()
    expect(() => parseQuantity("1.2345")).toThrow()
    expect(parseTaxRate("18")).toBe(1800)
    expect(parseTaxRate("12.5%")).toBe(1250)
    expect(parseTaxRate("")).toBe(0)
    expect(() => parseTaxRate("101")).toThrow()
    expect(() => parseTaxRate("-5")).toThrow()
  })
})

describe("BD money: quotation line items", () => {
  it("two items of 5,000.00 total 10,000.00", () => {
    const t = computeQuoteTotals([line("1", "5000"), line("1", "5000")])
    expect(t).toMatchObject({ subtotalMinor: 1_000_000, discountMinor: 0, taxMinor: 0, totalMinor: 1_000_000 })
  })
  it("applies discount before tax and rounds tax half away from zero per line", () => {
    // 3 × 333.33 = 999.99; − 99.99 = 900.00; 18% = 162.00; total 1062.00
    expect(computeQuoteLine(line("3", "333.33", "99.99", "18"))).toMatchObject({
      grossMinor: 99999,
      netMinor: 90000,
      taxMinor: 16200,
      totalMinor: 106200,
    })
    // 1 × 0.05 at 50% tax = 0.025 → 0.03 (half rounds up)
    expect(computeQuoteLine(line("1", "0.05", "0", "50")).taxMinor).toBe(3)
    // 1 × 0.03 at 50% = 0.015 → 0.02
    expect(computeQuoteLine(line("1", "0.03", "0", "50")).taxMinor).toBe(2)
  })
  it("fractional quantity rounds the gross to the minor unit", () => {
    // 1.333 × 10.00 = 13.33
    expect(computeQuoteLine(line("1.333", "10")).grossMinor).toBe(1333)
    // 0.005 × 1.00 = 0.005 → 0.01
    expect(computeQuoteLine(line("0.005", "1")).grossMinor).toBe(1)
  })
  it("grand total always equals subtotal − discount + tax and the sum of line totals", () => {
    const t = computeQuoteTotals([line("2", "1250.50", "1.00", "18"), line("0.75", "999.99", "0", "5"), line("10", "0.10", "0.05", "12.5")])
    expect(t.totalMinor).toBe(t.subtotalMinor - t.discountMinor + t.taxMinor)
    expect(t.totalMinor).toBe(t.lines.reduce((s, l) => s + l.totalMinor, 0))
  })
  it("handles large amounts beyond 2^53 intermediate products exactly", () => {
    // 1,000,000 units × 9,999,999.99: intermediate 1e9 milli × 999999999 minor ≈ 1e18 (> 2^53) — BigInt keeps it exact
    expect(computeQuoteLine(line("1000000", "9999999.99")).grossMinor).toBe(999_999_999_000_000)
  })
  it("rejects a discount larger than the line, empty items, zero total and too many lines", () => {
    expect(() => computeQuoteLine(line("1", "100", "100.01"))).toThrow(/exceeds/)
    expect(() => computeQuoteTotals([])).toThrow()
    expect(() => computeQuoteTotals([line("1", "0")])).toThrow(/greater than zero/)
    expect(() => computeQuoteTotals([line("1", "100", "100")])).toThrow(/greater than zero/)
    expect(() => computeQuoteLine({ ...line("1", "1"), description: "  " })).toThrow()
    expect(() => computeQuoteTotals(Array.from({ length: 51 }, () => line("1", "1")))).toThrow(/50/)
  })
})

describe("BD money: invoices, partial payments and over-allocation", () => {
  it("invoice total cannot exceed the work order amount across partial invoices", () => {
    expect(() => validateInvoiceTotal(40000, 60000, 100000)).not.toThrow()
    expect(() => validateInvoiceTotal(40001, 60000, 100000)).toThrow(/cannot exceed/)
  })
  it("partial allocations are allowed; over-allocation against payment or invoice is refused", () => {
    expect(() => validateAllocation(25000, 100000, 100000)).not.toThrow()
    expect(() => validateAllocation(100001, 100000, 200000)).toThrow(/payment/)
    expect(() => validateAllocation(50001, 100000, 50000)).toThrow(/invoice/)
    expect(() => validateAllocation(0, 100000, 100000)).toThrow()
    expect(() => validateAllocation(-1, 100000, 100000)).toThrow()
  })
})
