/**
 * The local reading of each section: text in, form values out. Pure and client-safe, so it runs while something is being pasted and
 * nothing is sent. Every value is copied from the text or is one of the form's choices; what is not there stays empty.
 * `check` names the values that are only likely: the form shows "Please check" at them.
 */
import { itemName, readEnquiry as readBdEnquiry, readPayment, WHATSAPP } from "@/lib/business-development/paste"
import { parseNonNegativeMinorAmount, parseQuantity, parseTaxRate, type FollowUpOutcome } from "@/lib/business-development/rules"
import { heuristicFields, isNameLine, labelled, TITLE_WORDS, titleCase } from "@/lib/cv-autofill/heuristic"
import { readEnquiry as readHrEnquiry } from "@/lib/enquiry-autofill/parse"
import { bdPhoneProblem } from "@/lib/phone"
import { readVacancy } from "@/lib/recruitment/read-vacancy"
import { amountsIn, datesIn, followUpDay, labelledDate, plainAmount, referenceIn, totalIn } from "./find"

export type Values = Record<string, string | null | undefined>
export type Reading = {
  values: Values
  check?: string[]
  /** Said instead of "Filled in", for example why nothing was. */
  note?: string
}
type Named = { id: string; name: string }
/** Read from a picture: letters and digits may be wrong. */
type Look = { picture?: boolean }
const MAX_NOTES = 4000

export function readCandidate(raw: string): Reading {
  const text = raw.replace(WHATSAPP, "")
  const { fields, confidence } = heuristicFields(text)
  return { values: fields, check: Object.keys(fields).filter((k) => confidence[k as keyof typeof fields] === "low") }
}

/** A visiting card has no "I am …" and no signature: the line shaped like a person's name is the contact. */
function nameOnCard(text: string, company: string | null | undefined): string | null {
  if (text.length > 500) return null
  const same = (l: string) => l.toLowerCase() === company?.toLowerCase()
  const name = heuristicFields(text).fields.name
  if (name && !same(name)) return name
  // The company stands first: the person is the line right above their job title. A slogan or a street has none below it.
  const lines = text.split("\n").map((l) => l.trim())
  const person = lines.find((l, i) => {
    const below = lines[i + 1] ?? ""
    return !same(l) && isNameLine(l) && below.length <= 80 && TITLE_WORDS.test(below) && !/@|\d{5,}/.test(below)
  })
  return person ? titleCase(person) : null
}
/** A card often has the company in capitals: the same rules on "Acme Foods Pvt Ltd", the answer as it is written. */
function companyInCapitals(text: string): string | null {
  if (text.length > 500) return null
  const titled = text.replace(/^[^\p{Ll}\n]+$/gmu, (l) => l.toLowerCase().replace(/(?<!\p{L})\p{L}/gu, (c) => c.toUpperCase()))
  const name = readHrEnquiry(titled, []).name
  const at = name ? titled.indexOf(name) : -1
  return at < 0 ? null : text.slice(at, at + name!.length)
}
const industryIn = (text: string, known: readonly string[]) => {
  const said = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `
  const listed = [...known]
    .sort((a, b) => b.length - a.length)
    .find((x) =>
      said.includes(
        ` ${x
          .toLowerCase()
          .replace(/[^\p{L}\p{N}]+/gu, " ")
          .trim()} `,
      ),
    )
  return listed ?? labelled(text, "industry|sector|nature of business", 120)
}

export function readEmployer(text: string, industries: readonly string[]): Reading {
  const who = readHrEnquiry(text, [])
  const job = readVacancy(text)
  const company = who.name ?? companyInCapitals(text)
  const card = who.contactPerson ? null : nameOnCard(text, company)
  return {
    values: {
      name: company,
      contactPerson: who.contactPerson ?? card,
      phone: who.phone,
      email: who.email,
      location: who.location,
      industry: industryIn(text, industries),
      vacancyTitle: job.title,
      positionsRequired: job.positions ? String(job.positions) : null,
      vacancyRequirements: job.title ? text.trim().slice(0, MAX_NOTES) : null,
    },
    check: card ? ["contactPerson"] : [],
  }
}

/** The lines of a postal address: labelled, or the ones around a PIN code. */
function addressIn(text: string): string | null {
  const said = labelled(text, "(?:office |registered |company )?address", 600)
  if (said) return said
  const lines = text.split("\n").map((l) => l.trim())
  const pin = lines.findIndex(
    (l) => /(?<!\d)[1-9]\d{2}\s?\d{3}(?!\d)/.test(l) && /\p{L}{3}/u.test(l) && !/@|\b(?:ph|phone|mob|mobile|tel|call)\b/i.test(l),
  )
  if (pin < 0) return null
  const before = lines[pin - 1] ?? ""
  const street = /\b(?:road|rd|street|st|lane|building|bldg|floor|tower|nagar|junction|near|opp|complex|estate|avenue|p\.?o)\b/i.test(
    before,
  )
  return [street ? before : "", lines[pin]].filter(Boolean).join(", ").replace(/,\s*,/g, ",").slice(0, 600)
}

export function readCompany(text: string): Reading {
  const who = readHrEnquiry(text, [])
  const company = who.name ?? companyInCapitals(text)
  const card = who.contactPerson ? null : nameOnCard(text, company)
  return {
    values: {
      name: company,
      contact: who.contactPerson ?? card,
      phone: who.phone && !bdPhoneProblem(who.phone) ? who.phone : null,
      email: who.email,
      industry: industryIn(text, []),
      address: addressIn(text),
    },
    check: card ? ["contact"] : [],
  }
}

export function readHrService(text: string, services: readonly string[]): Reading {
  return { values: { ...readHrEnquiry(text, services), notes: text.trim().slice(0, MAX_NOTES) } }
}

export function readEnquiry(text: string, known: Parameters<typeof readBdEnquiry>[1]): Reading {
  return { values: readBdEnquiry(text, known) }
}

export function readVacancyText(text: string, employers: readonly { id: string; name: string; location?: string | null }[]): Reading {
  const found = readVacancy(text, employers)
  return {
    values: {
      employerLeadId: found.employerLeadId,
      title: found.title,
      positions: found.positions ? String(found.positions) : null,
      location: found.location ?? employers.find((x) => x.id === found.employerLeadId)?.location,
      requirements: text.trim().slice(0, MAX_NOTES),
    },
  }
}

// ── money ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const PAID_OUT = "This message says money was paid out, not received, so nothing was filled in."

export function readPaymentText(
  text: string,
  known: Parameters<typeof readPayment>[1],
  { picture }: Look = {},
): Reading & { company?: Named; invoiceId?: string } {
  const found = readPayment(text, known)
  if (!found) return { values: {}, note: PAID_OUT }
  const amount = found.amount ?? totalIn(text)?.amount
  return {
    values: { amount, paymentDate: found.paymentDate, reference: found.reference, method: found.method, company: found.company?.name },
    // The rupee sign in a picture is easily read as a digit (₹5,000 as 25,000).
    check: picture || (amount && !found.amount) ? ["amount", ...(picture ? ["reference", "paymentDate"] : [])] : [],
    note: amount
      ? undefined
      : picture
        ? "The amount was not clear in the picture. Please type it."
        : "No amount was found. Please type it.",
    company: found.company,
    invoiceId: found.invoiceId,
  }
}

const INVOICE_NUMBER = /\b(?:tax\s+)?(?:invoice|inv|bill)\s*(?:(?:no|number|num|id)\b\.?|#)\s*[:#.-]*\s*\n?\s*([A-Z0-9][A-Z0-9/_-]{0,39})/gi

export function readInvoice(text: string, { picture }: Look = {}): Reading {
  const total = totalIn(text)
  const only = amountsIn(text)
  const amount = total?.amount ?? (only.length === 1 ? only[0].amount : undefined)
  const invoiceDate = labelledDate(text, "(?:tax )?(?:invoice|bill) date|date of (?:invoice|issue)|dated|date")
  const dueDate = labelledDate(text, "due date|due on|due by|pay(?:ment)? (?:by|due)|payable by")
  return {
    values: {
      amount,
      invoiceNumber: [...text.matchAll(INVOICE_NUMBER)].map((m) => m[1].replace(/[-/_]+$/, "")).find((n) => /\d/.test(n)),
      invoiceDate: invoiceDate ?? datesIn(text).find((d) => d.date !== dueDate)?.date,
      dueDate,
    },
    check: [
      ...(picture || !total?.sure ? ["amount"] : []),
      ...(picture ? ["invoiceNumber", "invoiceDate", "dueDate"] : []),
      ...(invoiceDate ? [] : ["invoiceDate"]),
    ],
  }
}

export function readIncome(text: string, today: string, { picture }: Look = {}): Reading {
  const paid = readPayment(text, { today, companies: [], invoices: [] })
  if (!paid) return { values: {}, note: PAID_OUT }
  const total = totalIn(text)
  // A receipt or invoice names its total; in a bank message the amount comes first and the balance after it.
  const amount = total?.sure ? total.amount : (paid.amount ?? total?.amount)
  const reference = referenceIn(text)
  const invoiceDate = labelledDate(text, "(?:invoice|bill) date")
  const day = datesIn(text).find((d) => d.date <= today)?.date
  return {
    values: { amount, incomeDate: day, invoiceDate, notes: reference && `Ref ${reference}` },
    check: picture ? ["amount", "incomeDate", "invoiceDate", "notes"] : total && !total.sure && !paid.amount ? ["amount"] : [],
    note: amount ? undefined : "No amount was found. Please type it.",
  }
}

// ── quotation lines ───────────────────────────────────────────────────────────────────────────────────────────────────

export type Item = { description: string; quantity: string; unitPrice: string; discount: string; taxRate: string }
export const MAX_ITEMS = 50

const COLUMN: [keyof Item | "amount", RegExp][] = [
  ["quantity", /^(?:qty|quantity|nos?\.?|units?|count|staff|no of (?:staff|units|people)|numbers?)$/],
  ["taxRate", /^(?:gst|tax|vat|igst)(?: ?(?:%|rate|percent|percentage))*$/],
  ["discount", /^(?:discount|disc|less)(?: amount)?$/],
  ["unitPrice", /^(?:(?:unit|per unit|basic) ?)?(?:rate|price|cost|charges?|fees?)(?: ?\/? ?(?:per )?(?:unit|each|head|month|person))?$/],
  ["amount", /^(?:amount|total|line total|value|total amount)$/],
  [
    "description",
    /^(?:items?|descriptions?|particulars?|services?|products?|details?|work|scope|item (?:name|description)|service (?:name|description))$/,
  ],
]
const headerOf = (cell: unknown) => {
  const h = String(cell ?? "")
    .toLowerCase()
    .replace(/\((?:₹|rs\.?|inr|in rs\.?|in inr)\)|₹|\brs\.?\b|\binr\b/g, " ")
    .replace(/[^a-z0-9%/ .]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  return COLUMN.find(([, re]) => re.test(h))?.[0]
}
const numberIn = (v: unknown) => {
  const m = /-?\d[\d,]*(?:\.\d+)?/.exec(String(v ?? "").replace(/(?:₹|\brs\b\.?|\binr\b)/gi, " "))
  return m && Number(m[0].replace(/,/g, "")) >= 0 ? m[0].replace(/,/g, "") : ""
}
const round = (v: string) => (/\.\d{3,}$/.test(v) ? String(Math.round(Number(v) * 100) / 100) : v)
const fits = (check: () => unknown) => {
  try {
    check()
    return true
  } catch {
    return false
  }
}
const TOTAL_LINE =
  /^(?:sub[ -]?total|grand total|total|net|round(?:ed)? off|gst|cgst|sgst|igst|tax|vat|discount|advance|balance|amount in words|terms|note|bank|validity|valid)\b/i

/** A line the quotation form takes, checked with the same rules as the save. */
function item(x: { description: string; quantity?: string; unitPrice?: string; discount?: string; taxRate?: string }): Item | null {
  const description = x.description
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–:|•*.)]+|[\s\-–:|@,=(]+$/g, "")
    .trim()
    .slice(0, 500)
  const line = {
    description,
    quantity: x.quantity || "1",
    unitPrice: round(x.unitPrice ?? ""),
    discount: round(x.discount ?? ""),
    taxRate: x.taxRate ?? "",
  }
  if (!/\p{L}{2}/u.test(description) || TOTAL_LINE.test(description) || !line.unitPrice) return null
  if (!fits(() => parseQuantity(line.quantity)) || !fits(() => parseNonNegativeMinorAmount(line.unitPrice))) return null
  if (!fits(() => parseNonNegativeMinorAmount(line.discount))) line.discount = ""
  if (!fits(() => parseTaxRate(line.taxRate))) line.taxRate = ""
  return line
}

/** The rows of a rate sheet. `rows` start with the headings; without headings that say so, the text column and the last number are used. */
export function itemsFromTable(rows: unknown[][]): Item[] {
  let columns: ReturnType<typeof headerOf>[] = []
  const at = rows.findIndex((r) => {
    columns = r.map(headerOf)
    return columns.includes("description") && (columns.includes("unitPrice") || columns.includes("amount"))
  })
  if (at < 0) return []
  const cell = (r: unknown[], name: (typeof columns)[number]) => {
    const i = columns.indexOf(name)
    return i < 0 ? "" : r[i]
  }
  return rows.slice(at + 1).flatMap((r) => {
    const quantity = numberIn(cell(r, "quantity")) || "1"
    const amount = numberIn(cell(r, "amount"))
    // Excel keeps 18% as 0.18.
    const tax = numberIn(cell(r, "taxRate"))
    const unitPrice = numberIn(cell(r, "unitPrice")) || (amount && Number(quantity) ? String(Number(amount) / Number(quantity)) : "")
    const line = item({
      description: String(cell(r, "description") ?? ""),
      quantity,
      unitPrice,
      discount: numberIn(cell(r, "discount")),
      taxRate: tax && Number(tax) > 0 && Number(tax) < 1 ? String(Math.round(Number(tax) * 10000) / 100) : tax,
    })
    return line ? [line] : []
  })
}

const UNIT_WORD =
  "nos?|pcs|pieces|units?|staff|employees?|people|persons?|heads?|candidates?|positions?|hours?|hrs?|days?|months?|visits?|sessions?|users?|licen[cs]es?"
const PRICE = String.raw`(?:₹|\brs\b\.?|\binr\b)?\s*(\d[\d,]*(?:\.\d+)?)(?:\s*(lakhs?|lacs?|crores?|cr|k)\b)?\s*(?:/[-=])?`

/** "Payroll setup – 40 staff @ Rs 150 + 18% GST", "Offer letters: ₹5,000", "Training 2 x 7500". */
export function itemInLine(raw: string): { item: Item; sure: boolean } | null {
  let line = raw.replace(/^\s*(?:\d{1,2}[.)]\s+|[-*•–]\s*)/, "").trim()
  const tax = /(?:\+|plus|incl\.?|@|gst|tax)?\s*(\d{1,2}(?:\.\d{1,2})?)\s*%\s*(?:gst|tax|igst|vat)?/i.exec(line)
  if (tax) line = line.replace(tax[0], " ")
  line = line.replace(/\+\s*(?:gst|tax)\b|\bplus (?:gst|tax)\b/gi, " ").trim()
  const each =
    new RegExp(String.raw`(\d+(?:\.\d+)?)\s*(?:${UNIT_WORD})?\s*(?:@|[x×*]|at)\s*${PRICE}(?:\s*(?:each|per|/)\s*\w*)?`, "i").exec(line) ??
    new RegExp(String.raw`(?:qty|quantity)\s*[:=-]?\s*(\d+(?:\.\d+)?)\D{1,20}?${PRICE}`, "i").exec(line)
  if (each) {
    const found = item({
      description: line.replace(each[0], " "),
      quantity: each[1],
      unitPrice: plainAmount(each[2], each[3]) ?? "",
      taxRate: tax?.[1],
    })
    if (found) return { item: found, sure: true }
  }
  // Without a quantity: the price has to look like money, or stand at the end after a dash, colon or gap.
  const money = amountsIn(line).at(-1)
  const end = money ? null : new RegExp(String.raw`(?:[:=–|\t-]|\s{2,})\s*${PRICE}\s*$`, "i").exec(line)
  const price = money?.amount ?? (end ? plainAmount(end[1], end[2]) : null)
  if (!price) return null
  const description = money
    ? line.slice(0, money.index) + (/^\s*(?:only|each|per\b.*)?\s*$/i.test(line.slice(money.end)) ? "" : line.slice(money.end))
    : line.slice(0, end!.index)
  const found = item({ description, unitPrice: price, taxRate: tax?.[1] })
  // "40 staff – Rs 6,000" may be the price for one or for all of them.
  return found && { item: found, sure: !new RegExp(String.raw`\d+\s*(?:${UNIT_WORD})\b`, "i").test(description) }
}

export function readItems(text: string): { items: Item[]; sure: boolean } {
  const lines = text.split("\n").filter((l) => l.trim())
  const table = itemsFromTable(
    lines.map((l) => l.split(/\t|\s*\|\s*|\s{2,}/).filter((c, i, all) => c.trim() || (i > 0 && i < all.length - 1))),
  )
  if (table.length) return { items: table.slice(0, MAX_ITEMS), sure: true }
  const found = lines.flatMap((l) => itemInLine(l) ?? [])
  return { items: found.slice(0, MAX_ITEMS).map((x) => x.item), sure: found.every((x) => x.sure) }
}

// ── follow-up ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const OUTCOMES: [FollowUpOutcome, RegExp][] = [
  [
    "Not Interested",
    /\bnot interested\b|\bno (?:longer|more) (?:need|interested|looking)|\b(?:don'?t|do not) (?:need|want)\b|\balready (?:hired|filled|found|have (?:a|an|another) (?:vendor|agency|consultant))/i,
  ],
  [
    "No Response",
    /\bno (?:answer|response|reply)\b|\bnot (?:picking|picked|answering|answered|reachable|responding|attending)\b|\b(?:did|does)(?:n'?t| not) (?:pick|answer|attend|respond)|\bswitched off\b|\bunreachable\b/i,
  ],
  [
    "Callback Requested",
    /\bcall\s?back\b|\bcall (?:me |us |him |her |them )?(?:back|again|later|after|on|next|tomorrow)\b|\b(?:asked|said|told) (?:me |us )?to call\b/i,
  ],
  [
    "Interested",
    /\binterested\b|\b(?:send|share|want|wants|need|needs|asked for) (?:me |us )?(?:the |a |your )?(?:quote|quotation|proposal|price|rates?)\b/i,
  ],
]

export async function readFollowUp(raw: string, today: string): Promise<Reading & { outcome?: FollowUpOutcome }> {
  const text = raw.replace(WHATSAPP, "").trim()
  const day = await followUpDay(text, today)
  const outcome = OUTCOMES.find(([, re]) => re.test(text))?.[0]
  const sentence = day && text.split(/(?<=[.!?])\s+|\n/).find((s) => s.toLowerCase().includes(day.text.toLowerCase()))
  // A closed enquiry has no next call.
  const next = outcome === "Not Interested" ? null : day
  return {
    outcome,
    values: {
      outcome,
      notes: text.slice(0, MAX_NOTES),
      date: next?.date,
      nextAction: next || outcome === "Callback Requested" ? itemName(sentence ?? "Call back").slice(0, 500) : null,
    },
    // Read from ordinary words, so staff look at it; "Not Interested" closes the enquiry.
    check: ["outcome", "nextAction", ...(next && !next.sure ? ["date"] : [])],
  }
}
