import { describe, expect, it } from "vitest"
import { computeQuoteLine, computeQuoteTotals, outstandingAsOf, parseMinorAmount, parseQuantity, parseTaxRate, validateAllocation, validateInvoiceTotal } from "@/lib/business-development/rules"

/**
 * Independent oracle for BD money maths. Expected values below were worked out by hand (decimal arithmetic, round half
 * away from zero to the paisa) and are NOT produced by the app's own helpers. The randomized check compares against a
 * separately written exact-rational implementation that works on decimal strings.
 */

// --- independent reference: decimal strings -> exact rationals over 10^7, round half away from zero to 2 dp ---
const SCALE = BigInt(10) ** BigInt(7)
function dec(s: string): bigint {
  const [w, f = ""] = s.split(".")
  return BigInt(w) * SCALE + BigInt((f + "0000000").slice(0, 7))
}
/** Exact n/d for non-negative values, rounded half away from zero via the remainder. */
function roundDiv(n: bigint, d: bigint): bigint {
  const q = n / d, r = n % d
  return r * BigInt(2) >= d ? q + BigInt(1) : q
}
function oracleLine(qty: string, price: string, discountPaise: number, ratePct: string) {
  // qty * price in rupees is scaled by 10^14; one paisa is 10^12 of that.
  const gross = roundDiv(dec(qty) * dec(price), BigInt(10) ** BigInt(12))
  const net = gross - BigInt(discountPaise)
  // tax paise = net * rate / 100; rate is scaled by 10^7.
  const tax = roundDiv(net * dec(ratePct), BigInt(100) * SCALE)
  return { gross: Number(gross), net: Number(net), tax: Number(tax), total: Number(net + tax) }
}

const line = (qty: string, price: string, discount: string, rate: string) =>
  computeQuoteLine({ description: "Item", quantityMilli: parseQuantity(qty), unitPriceMinor: parseMinorAmount(price), discountMinor: discount === "0" ? 0 : parseMinorAmount(discount), taxRateBp: parseTaxRate(rate) })

describe("BD money oracle: hand-computed quotation lines (INR, GST)", () => {
  it.each([
    // qty, unit price, discount, tax%, gross, net, tax, total (all in rupees, worked by hand)
    ["3", "1234.56", "100.00", "18", 3703.68, 3603.68, 648.66, 4252.34],   // tax 648.6624 -> 648.66
    ["2.5", "999.99", "0", "18", 2499.98, 2499.98, 450.0, 2949.98],        // gross 2499.975 -> 2499.98; tax 449.9964 -> 450.00
    ["0.333", "100.00", "0", "5", 33.3, 33.3, 1.67, 34.97],                // tax 1.665 -> 1.67 (half away from zero)
    ["1", "0.01", "0", "50", 0.01, 0.01, 0.01, 0.02],                      // tax 0.005 -> 0.01
    ["1", "10.10", "0", "12.5", 10.1, 10.1, 1.26, 11.36],                  // tax 1.2625 -> 1.26
    ["4", "25000.00", "5000.00", "18", 100000, 95000, 17100, 112100],
  ] as const)("%s x %s, discount %s, tax %s%%", (qty, price, disc, rate, gross, net, tax, total) => {
    const l = line(qty, price, disc, rate)
    expect([l.grossMinor, l.netMinor, l.taxMinor, l.totalMinor]).toEqual([gross, net, tax, total].map((r) => Math.round(r * 100)))
  })

  it("quotation totals are the sums of the hand-computed lines", () => {
    const t = computeQuoteTotals([
      { description: "A", quantityMilli: 3000, unitPriceMinor: 123456, discountMinor: 10000, taxRateBp: 1800 },
      { description: "B", quantityMilli: 2500, unitPriceMinor: 99999, discountMinor: 0, taxRateBp: 1800 },
    ])
    // subtotal 3703.68 + 2499.98 = 6203.66; discount 100.00; tax 648.66 + 450.00 = 1098.66; total 4252.34 + 2949.98 = 7202.32
    expect({ sub: t.subtotalMinor, disc: t.discountMinor, tax: t.taxMinor, total: t.totalMinor }).toEqual({ sub: 620366, disc: 10000, tax: 109866, total: 720232 })
  })

  it("matches an independent exact-rational implementation on 5,000 random lines", () => {
    let seed = 20261218
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
    for (let i = 0; i < 5000; i++) {
      const qty = `${rnd(500)}.${String(rnd(1000)).padStart(3, "0")}`.replace(/^0\.000$/, "0.001")
      const price = `${rnd(2_000_000)}.${String(rnd(100)).padStart(2, "0")}`
      const rate = ["0", "5", "12", "18", "28", "12.5", "0.25", "99.99"][rnd(8)]
      const o = oracleLine(qty, price, 0, rate)
      const l = computeQuoteLine({ description: "x", quantityMilli: parseQuantity(qty), unitPriceMinor: price === "0.00" ? 0 : parseMinorAmount(price), discountMinor: 0, taxRateBp: parseTaxRate(rate) })
      expect([l.grossMinor, l.taxMinor, l.totalMinor], `${qty} x ${price} @ ${rate}%`).toEqual([o.gross, o.tax, o.total])
    }
  })
})

describe("BD money oracle: invoice -> partial payments -> outstanding -> overpayment refused", () => {
  // Work order agreed 7,202.32. Invoiced in two stages: 5,000.00 then 2,202.32.
  const agreed = 720232
  it("staged invoices may reach but never exceed the work order amount", () => {
    expect(() => validateInvoiceTotal(500000, 0, agreed)).not.toThrow()
    expect(() => validateInvoiceTotal(220232, 500000, agreed)).not.toThrow()
    expect(() => validateInvoiceTotal(1, 720232, agreed)).toThrow(/cannot exceed/)
    expect(() => validateInvoiceTotal(220233, 500000, agreed)).toThrow(/cannot exceed/)
  })

  it("two partial payments leave the hand-computed balance; a third larger than the balance is refused", () => {
    const invoices = [{ id: "inv-1", amountMinor: 500000 }, { id: "inv-2", amountMinor: 220232 }]
    const pay = (invoiceId: string, amountMinor: number, paymentDate: string, reverses: string | null = null) =>
      ({ allocation: { invoiceId, amountMinor, allocatedAt: `${paymentDate}T06:00:00Z`, reversesAllocationId: reverses }, payment: { paymentDate } })
    const allocations = [pay("inv-1", 200000, "2026-12-01"), pay("inv-1", 300000, "2026-12-05"), pay("inv-2", 100000, "2026-12-10")]
    // inv-1 fully paid (2,000 + 3,000 = 5,000); inv-2 has 2,202.32 - 1,000.00 = 1,202.32 left.
    expect(outstandingAsOf(invoices, allocations, "2026-12-18")).toBe(120232)
    // As of 3 Dec only the first 2,000 counts: 5,000 - 2,000 + 2,202.32 = 5,202.32.
    expect(outstandingAsOf(invoices, allocations, "2026-12-03")).toBe(520232)
    // A reversal of the 1,000.00 restores inv-2 to its full amount.
    expect(outstandingAsOf(invoices, [...allocations, pay("inv-2", 100000, "2026-12-12", "a3")], "2026-12-18")).toBe(220232)
    // Overpayment: 1,500.00 against the 1,202.32 balance is refused; exactly 1,202.32 is accepted.
    expect(() => validateAllocation(150000, 150000, 120232)).toThrow(/more than the invoice still needs/)
    expect(() => validateAllocation(120232, 150000, 120232)).not.toThrow()
    // A payment cannot be applied beyond its own unallocated amount.
    expect(() => validateAllocation(120232, 120231, 120232)).toThrow(/money left in this payment/)
  })

  it("rejects invalid money input", () => {
    for (const bad of ["-1", "0", "0.00", "1.234", "abc", "1e5", "", " ", "NaN", "Infinity", "99999999999999999999"]) expect(() => parseMinorAmount(bad), bad).toThrow()
    expect(parseMinorAmount("1,00,000.50")).toBe(10000050)
    expect(() => parseTaxRate("100.01")).toThrow()
    expect(() => parseQuantity("0")).toThrow()
  })
})
