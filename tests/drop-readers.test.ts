/** What Drop-to-Fill reads in each section, without AI and without a network. All names and numbers are made up. */
import { describe, expect, it } from "vitest"
import { DEFAULT_LOOKUPS } from "@/lib/config/defaults"
import { amountsIn, datesIn, followUpDay, referenceIn, totalIn } from "@/lib/drop-to-fill/find"
import {
  itemInLine,
  itemsFromTable,
  readCandidate,
  readCompany,
  readEmployer,
  readEnquiry,
  readFollowUp,
  readHrService,
  readIncome,
  readInvoice,
  readItems,
  readPaymentText,
  readVacancyText,
} from "@/lib/drop-to-fill/readers"

const TODAY = "2026-12-25" // a Friday
const filled = (values: object) => Object.fromEntries(Object.entries(values).filter(([, v]) => v))
const CARD =
  "Zephyr Foods Pvt Ltd\nAnil Kumar\nPurchase Manager\n2nd Floor, Marine Drive Road\nErnakulam 682031\nPh: 98470 43210\nanil@zephyrfoods.example"

describe("amounts, dates and references", () => {
  it.each([
    ["Rs 25,000.50 only", "25000.50"],
    ["₹1.5 lakh", "150000"],
    ["INR 2 crore", "20000000"],
    ["5000/-", "5000"],
    ["2.5 lakhs per year", "250000"],
  ])("%s", (text, amount) => expect(amountsIn(text)[0].amount).toBe(amount))
  it("a year, a phone number and a count are no money", () =>
    expect(amountsIn("since 2018, call 98470 43210, 40 staff, 682031")).toEqual([]))
  it("the grand total wins over the others", () => {
    expect(totalIn("Sub total 10,000\nGST 18% 1,800\nGrand Total: Rs 11,800.00")).toEqual({ amount: "11800.00", sure: true })
    expect(totalIn("no money here")).toBeNull()
  })
  it("reads dates day first", () => {
    for (const text of ["24/12/2026", "24-Dec-26", "24DEC26", "24th December 2026", "Dec 24, 2026", "2026-12-24"])
      expect(datesIn(`on ${text}`)[0]?.date, text).toBe("2026-12-24")
    expect(datesIn("call 98470 43210 about 5 staff")).toEqual([])
  })
  it("reads the payment reference", () => {
    expect(referenceIn("UTR No: SBIN526123456789 credited")).toBe("SBIN526123456789")
    expect(referenceIn("UPI Ref 512345678901")).toBe("512345678901")
    expect(referenceIn("thank you for the payment")).toBeUndefined()
  })
})

describe("candidate, employer, company, HR service", () => {
  it("a forwarded message about a candidate", () => {
    const { values } = readCandidate("[24/12/26, 10:15 AM] Meera: Priya Nair\nStaff Nurse\nKochi\n98470 43210\npriya@mail.example")
    expect(values).toMatchObject({
      name: "Priya Nair",
      phone: "98470 43210",
      email: "priya@mail.example",
      jobRole: "Staff Nurse",
      location: "Kochi",
    })
  })
  it("a visiting card, for an employer and for a company", () => {
    const employer = readEmployer(CARD, ["Food & Beverage", "Retail"])
    expect(employer.values).toMatchObject({
      name: "Zephyr Foods Pvt Ltd",
      contactPerson: "Anil Kumar",
      phone: "98470 43210",
      email: "anil@zephyrfoods.example",
    })
    expect(employer.check).toContain("contactPerson")
    expect(employer.values.vacancyTitle).toBeFalsy()
    expect(readCompany(CARD).values).toMatchObject({
      name: "Zephyr Foods Pvt Ltd",
      contact: "Anil Kumar",
      address: "2nd Floor, Marine Drive Road, Ernakulam 682031",
    })
  })
  it("a visiting card that opens with the company and has a general e-mail address", () => {
    const rest = "\nPh: 98470 43210\nhr@greenleaf.example"
    const who = (card: string) => {
      const { name, contactPerson } = readEmployer(card + rest, []).values
      return [name, contactPerson]
    }
    expect(who("Green Leaf Foods Pvt Ltd\nRahul Menon\nHR Manager")).toEqual(["Green Leaf Foods Pvt Ltd", "Rahul Menon"])
    expect(who("GREEN LEAF FOODS PVT LTD\nRAHUL MENON\nHR MANAGER")).toEqual(["GREEN LEAF FOODS PVT LTD", "Rahul Menon"])
    expect(who("Lotus Hospital\nDr. Asha Menon\nMedical Director")).toEqual(["Lotus Hospital", "Dr. Asha Menon"])
    // A slogan or a street is nobody.
    expect(who("Green Leaf Foods Pvt Ltd\nFresh Every Day\nKochi")).toEqual(["Green Leaf Foods Pvt Ltd", null])
    expect(who("Green Leaf Foods Pvt Ltd\nMarine Drive\nKochi")).toEqual(["Green Leaf Foods Pvt Ltd", null])
  })
  it("an employer who says what they need", () => {
    const { values } = readEmployer("This is Asha Menon from Lotus Hospital, Kochi. Need 3 staff nurses urgently. Industry: Healthcare", [
      "Healthcare",
    ])
    expect(values).toMatchObject({
      name: "Lotus Hospital",
      contactPerson: "Asha Menon",
      industry: "Healthcare",
      vacancyTitle: "Staff Nurse",
      positionsRequired: "3",
    })
  })
  it("an HR enquiry keeps the whole message in the notes", () => {
    const text = "Hi, this is Asha Menon from Acme Foods Pvt Ltd, Kochi. We need help with payroll. 98470 43210"
    const { values } = readHrService(text, DEFAULT_LOOKUPS.hr_service_type)
    expect(values).toMatchObject({
      name: "Acme Foods Pvt Ltd",
      contactPerson: "Asha Menon",
      serviceType: "Payroll Management",
      notes: text,
    })
  })
  it("a business enquiry", () => {
    const known = { companies: [], services: [{ id: "s1", name: "Payroll" }], sources: [{ id: "w", name: "WhatsApp" }] }
    const { values } = readEnquiry(
      "Hello, this is Nila from Zephyr Foods.\nWe need payroll setup for 40 staff.\n98470 43210",
      known as never,
    )
    expect(values).toMatchObject({ company: "Zephyr Foods", contact: "Nila", serviceTypeId: "s1" })
    expect(values.description).toContain("payroll setup for 40 staff")
  })
  it("a job description picks the employer already recorded and their place", () => {
    const { values } = readVacancyText("City Hospital needs 2 pharmacists, 3 years experience", [
      { id: "a", name: "City Hospital", location: "Aluva" },
    ])
    expect(values).toMatchObject({ employerLeadId: "a", positions: "2", location: "Aluva", title: "Pharmacist" })
  })
  it("finds nothing where there is nothing", () => {
    const nothing = "hello, how are you?"
    expect(filled(readCandidate(nothing).values)).toEqual({})
    expect(filled(readEmployer(nothing, ["Retail"]).values)).toEqual({})
    expect(filled(readCompany(nothing).values)).toEqual({})
  })
})

describe("payments, invoices and income", () => {
  const known = { today: TODAY, companies: [{ id: "c", name: "Zephyr Foods" }], invoices: [{ id: "i", number: "INV-2026-12" }] }
  it.each([
    [
      "Rs.10,000.00 credited to a/c XX1234 on 24-12-26 by UPI Ref 512345678901. Avl Bal Rs 95,000.00",
      { amount: "10000.00", paymentDate: "2026-12-24", method: "UPI", reference: "512345678901" },
    ],
    [
      "INR 45,000 credited via NEFT from ZEPHYR FOODS UTR SBIN526123456789 on 23DEC26 for INV-2026-12",
      { amount: "45000", paymentDate: "2026-12-23", reference: "SBIN526123456789", company: "Zephyr Foods" },
    ],
  ])("%s", (text, values) => expect(readPaymentText(text, known).values).toMatchObject(values))
  it("finds the invoice named in the message", () => expect(readPaymentText("Rs 500 credited for INV-2026-12", known).invoiceId).toBe("i"))
  it("money paid out fills nothing", () => {
    const out = readPaymentText("Rs 5000 debited from a/c XX1 on 24-12-26 and credited to RAHUL", known)
    expect(out.values).toEqual({})
    expect(out.note).toMatch(/paid out/)
  })
  it("amounts from a picture are always to be checked", () => {
    expect(readPaymentText("₹5,000 paid UPI Ref 512345678901", known, { picture: true }).check).toEqual(
      expect.arrayContaining(["amount", "reference"]),
    )
    expect(readPaymentText("₹5,000 paid UPI Ref 512345678901", known).check).toEqual([])
  })
  it("an invoice", () => {
    const { values, check } = readInvoice(
      "TAX INVOICE\nInvoice No: MC/2026/114\nInvoice Date: 20/12/2026\nDue Date: 04/01/2027\nPayroll setup 1 25,000.00\nCGST 9% 2,250.00\nSGST 9% 2,250.00\nGrand Total Rs 29,500.00",
    )
    expect(values).toEqual({ amount: "29500.00", invoiceNumber: "MC/2026/114", invoiceDate: "2026-12-20", dueDate: "2027-01-04" })
    expect(check).toEqual([])
  })
  it("a receipt, and a bank message whose balance is not the income", () => {
    expect(readIncome("Receipt\nDate: 22/12/2026\nTotal amount received: Rs 18,000\nRef No 99887766", TODAY).values).toMatchObject({
      amount: "18000",
      incomeDate: "2026-12-22",
      notes: "Ref 99887766",
    })
    expect(readIncome("Rs 7,500 credited to A/c XX12 on 21-12-26. Avl Bal Rs 88,000", TODAY).values).toMatchObject({
      amount: "7500",
      incomeDate: "2026-12-21",
    })
  })
})

describe("quotation lines", () => {
  it.each([
    ["Payroll setup – 40 staff @ Rs 150 + 18% GST", { description: "Payroll setup", quantity: "40", unitPrice: "150", taxRate: "18" }],
    ["1. Offer letters: ₹5,000", { description: "Offer letters", quantity: "1", unitPrice: "5000" }],
    ["Training 2 x 7500", { description: "Training", quantity: "2", unitPrice: "7500" }],
    ["HR policy manual - 12000/-", { description: "HR policy manual", quantity: "1", unitPrice: "12000" }],
    ["Annual retainer Rs 1.5 lakh", { description: "Annual retainer", quantity: "1", unitPrice: "150000" }],
  ])("%s", (line, item) => expect(itemInLine(line)?.item).toMatchObject(item))
  it("leaves out totals and lines without a price", () => {
    expect(readItems("Payroll: Rs 5,000\nGST 18%: Rs 900\nTotal: Rs 5,900\nThank you").items).toHaveLength(1)
    expect(itemInLine("Payroll for 40 staff")).toBeNull()
  })
  it("a price that may be for one or for all is to be checked", () =>
    expect(itemInLine("Payroll for 40 staff – Rs 6,000")).toMatchObject({ sure: false, item: { quantity: "1", unitPrice: "6000" } }))
  it("a rate sheet with a title, a total row and tax as Excel keeps it", () => {
    const rows = [
      ["Rate sheet"],
      ["Sl", "Particulars", "Qty", "Rate (Rs)", "GST %", "Amount"],
      [1, "Payroll setup", 40, 150, 0.18, 6000],
      [2, "HR audit", "", "", 18, 25000],
      ["", "Total", "", "", "", 31000],
    ]
    expect(itemsFromTable(rows)).toEqual([
      { description: "Payroll setup", quantity: "40", unitPrice: "150", discount: "", taxRate: "18" },
      { description: "HR audit", quantity: "1", unitPrice: "25000", discount: "", taxRate: "18" },
    ])
    expect(
      itemsFromTable([
        ["Name", "Phone"],
        ["Priya", "98470"],
      ]),
    ).toEqual([])
  })
  it("a table copied from Excel or Word", () => {
    expect(readItems("Item\tQty\tRate\nPayroll setup\t2\t1,500\nAudit\t1\t9000").items).toMatchObject([
      { quantity: "2", unitPrice: "1500" },
      { unitPrice: "9000" },
    ])
  })
})

describe("follow-ups", () => {
  it.each([
    ["Call back on Monday", "2026-12-28"],
    ["call me tomorrow", "2026-12-26"],
    ["day after tomorrow please", "2026-12-27"],
    ["ring them after 3 days", "2026-12-28"],
    ["meeting on 05/01/2027 at 11", "2027-01-05"],
    ["we will decide by 30 December", "2026-12-30"],
  ])("%s", async (text, date) => expect((await followUpDay(text, TODAY))?.date).toBe(date))
  it("no day is no date", async () => {
    for (const text of ["2 years of experience", "will call later", "5 staff needed"])
      expect(await followUpDay(text, TODAY), text).toBeNull()
  })
  it("what happened, to be checked by staff", async () => {
    const back = await readFollowUp("She was busy, asked to call back on Monday about the quotation.", TODAY)
    expect(back).toMatchObject({ outcome: "Callback Requested", values: { date: "2026-12-28" } })
    expect(back.values.nextAction).toBeTruthy()
    expect(back.check).toContain("outcome")
    const no = await readFollowUp("They are not interested, maybe next Monday", TODAY)
    expect([no.outcome, no.values.date]).toEqual(["Not Interested", undefined])
    expect((await readFollowUp("Phone switched off", TODAY)).outcome).toBe("No Response")
    expect((await readFollowUp("They want a quotation", TODAY)).outcome).toBe("Interested")
  })
})
