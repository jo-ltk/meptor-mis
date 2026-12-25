/** Business Development redesign: next step, number and split suggestions, and reading a pasted message. */
import { describe, expect, it } from "vitest"
import {
  enquiryStep,
  followingNumber,
  invoiceNumberCandidates,
  invoiceStep,
  MAX_SPLIT,
  quotationStep,
  spreadPayment,
  suggestedDueDate,
  workStep,
  type OpenInvoice,
} from "@/lib/business-development/next-step"
import { itemName, readEnquiry, readPayment } from "@/lib/business-development/paste"

const all = { manage: true, finance: true, write: true }
const none = { manage: false, finance: false, write: false }

describe("one next step", () => {
  it.each([
    ["New", "quote"], ["Follow-up Required", "quote"], ["Interested", "quote"],
    ["Quoted", undefined], ["Work Confirmed", undefined], ["Not Interested", undefined], ["Closed - No Response", undefined],
  ])("enquiry %s", (status, kind) => expect(enquiryStep({ id: "e", status, company: "A" }, all)?.kind).toBe(kind))
  it.each([["Draft", "send"], ["Sent", "accept"], ["Accepted", undefined], ["Rejected", undefined], ["Expired", undefined]])("quotation %s", (status, kind) =>
    expect(quotationStep({ id: "q", status, number: "Q" }, all)?.kind).toBe(kind),
  )
  it("work: start, finish, then invoice until all of it is invoiced", () => {
    const step = (status: string, remainingMinor = 100, can = all) => workStep({ id: "w", status, number: "W", remainingMinor }, can)
    expect(step("Not Started")?.kind).toBe("start")
    expect(step("On Hold")?.kind).toBe("start")
    expect(step("In Progress")).toMatchObject({ kind: "finish", invoice: true })
    expect(step("In Progress", 0)).toMatchObject({ kind: "finish", invoice: false })
    expect(step("Completed")?.kind).toBe("invoice")
    expect(step("Completed", 0)).toBeNull()
    expect(step("Cancelled")).toBeNull()
    expect(step("Completed", 100, { ...all, finance: false })).toBeNull()
    expect(step("In Progress", 100, { ...all, finance: false })).toMatchObject({ kind: "finish", invoice: false })
  })
  it("offers nothing the role may not do", () => {
    expect(enquiryStep({ id: "e", status: "New", company: "A" }, none)).toBeNull()
    expect(quotationStep({ id: "q", status: "Draft", number: "Q" }, none)).toBeNull()
    for (const status of ["Not Started", "In Progress", "Completed"]) expect(workStep({ id: "w", status, number: "W", remainingMinor: 1 }, none)).toBeNull()
    expect(invoiceStep({ id: "i", companyId: "c", number: "I", outstandingMinor: 1 }, none)).toBeNull()
  })
  it("a paid invoice asks for nothing", () => {
    expect(invoiceStep({ id: "i", companyId: "c", number: "I", outstandingMinor: 0 }, all)).toBeNull()
    expect(invoiceStep({ id: "i", companyId: "c", number: "I", outstandingMinor: 1 }, all)).toMatchObject({ kind: "pay", invoiceId: "i" })
  })
})

describe("suggested invoice number and due date", () => {
  it.each([["INV-2026-009", "INV-2026-010"], ["99", "100"], ["MEP/26-27/0007", "MEP/26-27/0008"], ["A12-B", "A13-B"], ["Final", null]])("%s → %s", (a, b) =>
    expect(followingNumber(a)).toBe(b),
  )
  it("starts a series without an earlier number, and always offers several", () => {
    expect(invoiceNumberCandidates(null, "2026-12-25", 2)).toEqual(["INV-2026-0001", "INV-2026-0002"])
    expect(invoiceNumberCandidates("Final", "2026-12-25", 1)).toEqual(["INV-2026-0001"])
  })
  it("keeps the previous term, else 15 days", () => {
    expect(suggestedDueDate("2026-12-25", null)).toBe("2027-01-09")
    expect(suggestedDueDate("2026-12-25", { invoiceDate: "2026-11-01", dueDate: "2026-12-01" })).toBe("2027-01-24")
    expect(suggestedDueDate("2026-12-25", { invoiceDate: "2026-11-01", dueDate: null })).toBe("2027-01-09")
  })
})

describe("splitting a payment over invoices", () => {
  const inv = (id: string, dueDate: string | null, outstandingMinor: number, currency = "INR"): OpenInvoice => ({ id, number: id, currency, invoiceDate: "2026-10-01", dueDate, outstandingMinor })
  const list = [inv("new", "2026-12-20", 500), inv("old", "2026-11-01", 300), inv("usd", "2026-01-01", 900, "USD")]
  it("oldest first, never more than is due, never another currency", () => {
    expect(spreadPayment(400, list, "INR")).toEqual({ old: 300, new: 100 })
    expect(spreadPayment(5000, list, "INR")).toEqual({ old: 300, new: 500 })
    expect(spreadPayment(100, list, "EUR")).toEqual({})
  })
  it("the invoice it was opened from comes first", () => expect(spreadPayment(600, list, "INR", "new")).toEqual({ new: 500, old: 100 }))
  it("stays within what one payment may hold, and nothing for nothing", () => {
    expect(Object.keys(spreadPayment(1e6, Array.from({ length: 30 }, (_, i) => inv(`i${i}`, null, 1)), "INR"))).toHaveLength(MAX_SPLIT)
    expect(spreadPayment(0, list, "INR")).toEqual({})
  })
})

describe("a pasted enquiry", () => {
  const known = {
    companies: [{ id: "c1", name: "Hark Traders" }, { id: "c2", name: "Hark Traders Kochi" }],
    services: [{ id: "1", name: "Payroll" }, { id: "2", name: "HR Compliance" }],
    sources: [{ id: "9", name: "WhatsApp" }, { id: "8", name: "Referral" }],
  }
  it("WhatsApp message", () => {
    const r = readEnquiry("[12/12/2026, 10:15 am] Asha Nair: Hi, I am Asha from Blue Lagoon Resorts. We need payroll for 40 staff. Call 98470 12345", known)
    expect(r).toMatchObject({ company: "Blue Lagoon Resorts", contact: "Asha", phone: "98470 12345", serviceTypeId: "1", leadSourceId: "9" })
    expect(r.description).toBe("We need payroll for 40 staff.")
    expect(r.notes).toBe("Hi, I am Asha from Blue Lagoon Resorts. We need payroll for 40 staff. Call 98470 12345")
  })
  it("e-mail with a signature", () => {
    const r = readEnquiry("Dear team,\nPlease quote for HR compliance.\n\nRegards,\nRavi Menon\nManager\nSunrise Foods Pvt Ltd\nravi@sunrise.example\n+91 98765 43210", known)
    expect(r).toMatchObject({ company: "Sunrise Foods Pvt Ltd", contact: "Ravi Menon", email: "ravi@sunrise.example", phone: "+91 98765 43210", serviceTypeId: "2" })
    expect(r.description).toBe("Please quote for HR compliance.")
  })
  it.each([
    ["Hello\nWe need:\n- 2 nurses\n- 1 driver\nThanks", "We need:\n- 2 nurses\n- 1 driver"],
    ["Hi, I am Joy and we need a cook. My email is joy@a.example", "I am Joy and we need a cook."],
    ["This is Joy", "This is Joy"],
  ])("keeps what they ask for: %j", (message, description) => expect(readEnquiry(message, known).description).toBe(description))
  it.each([
    ["We need payroll setup for 40 staff.", "Payroll setup for 40 staff"],
    ["Please quote for HR compliance.", "HR compliance"],
    ["We are looking for:\n2 nurses", "We are looking for: 2 nurses"],
    ["I want to hire a cook", "I want to hire a cook"],
    ["", ""],
  ])("quotation line of %j", (description, item) => expect(itemName(description)).toBe(item))
  it("a company already on file wins, the longest name first", () => {
    expect(readEnquiry("hark traders kochi wants a quote", known).company).toBe("Hark Traders Kochi")
    expect(readEnquiry("Company: New Place\nName: Joy", known)).toMatchObject({ company: "New Place", contact: "Joy" })
  })
  it("invents nothing", () => {
    expect(readEnquiry("please call me back about staff", known)).toEqual({
      company: undefined, contact: undefined, phone: undefined, email: undefined, description: "please call me back about staff", serviceTypeId: undefined, leadSourceId: undefined,
    })
    expect(readEnquiry("  ", known)).toEqual({})
  })
})

describe("a pasted bank message", () => {
  const known = { today: "2026-12-25", companies: [{ id: "c1", name: "Hark Traders Pvt Ltd" }], invoices: [{ id: "i1", number: "INV-2026-0007" }] }
  it("UPI credit: the amount, not the balance", () => {
    expect(readPayment("Rs.25,000.50 credited to a/c XX1234 on 23-12-26 by HARK TRADERS (UPI Ref No 634512349876). Avl Bal Rs 1,90,000.00", known)).toEqual({
      amount: "25000.50", paymentDate: "2026-12-23", reference: "634512349876", method: "UPI", company: known.companies[0], invoiceId: undefined,
    })
  })
  it("balance written first, NEFT with a letter in its number, invoice named", () => {
    const r = readPayment("Avl Bal: INR 90,000. INR 5000 received on 20Dec26 via NEFT UTR: SBIN526123456 for inv-2026-0007", known)
    expect(r).toMatchObject({ amount: "5000", paymentDate: "2026-12-20", method: "Bank transfer", reference: "SBIN526123456", invoiceId: "i1" })
  })
  it("refuses money going out, and leaves out a future date", () => {
    expect(readPayment("Rs 500 debited from a/c XX1 on 23-12-26", known)).toBeNull()
    expect(readPayment("₹500 received on 30/12/2026", known)).toMatchObject({ amount: "500", paymentDate: undefined })
  })
  it("nothing found is not a guess", () =>
    expect(readPayment("hello", known)).toEqual({ amount: undefined, paymentDate: undefined, reference: undefined, method: undefined, company: undefined, invoiceId: undefined }))
})
