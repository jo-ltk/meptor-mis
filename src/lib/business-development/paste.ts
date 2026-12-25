/** Reads a pasted WhatsApp, e-mail or bank message into form values. Plain rules, in the browser: works without AI and sends nothing. */
import { parseDate } from "@/lib/dates"
import { companyNameKey, normalisePaymentMethod, type PaymentMethod } from "./rules"

type Named = { id: string; name: string }
export type EnquiryFields = {
  company?: string
  contact?: string
  phone?: string
  email?: string
  description?: string
  notes?: string
  serviceTypeId?: string
  leadSourceId?: string
}

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/
const PHONE = /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?)?\d{3,5}[\s-]?\d{4,6}/g
/** "[12/12/2026, 10:15 am] Asha: " and "12/12/26, 10:15 - Asha: ", as WhatsApp copies them. */
const WHATSAPP = /^\[?\d{1,2}[/.]\d{1,2}[/.]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?\]?\s*(?:-\s*)?([^:\n]{1,60}):\s*/gim
const NAME = "[A-Z][\\w.'’-]*(?:[ ]+[A-Z][\\w.'’-]*){0,3}"
const ORG = "[A-Z0-9][\\w.&'’-]*(?:[ ]+(?:(?:and|of|&)[ ]+)?[A-Z0-9&][\\w.&'’()-]*){0,6}"
const SUFFIX =
  "Pvt|Private|Ltd|Limited|LLP|Inc|Corporation|Industries|Enterprises|Traders|Technologies|Solutions|Services|Hospital|Hospitals|Hotels|Resorts|Constructions|Builders|Exports|Agencies|Associates|Foods|Motors|Textiles|School|College|Group"

const labelled = (text: string, labels: string) =>
  new RegExp(`^[ \\t*-]*(?:${labels})[ \\t]*[:=-][ \\t]*(.{2,180})$`, "im").exec(text)?.[1].trim()
const trimmed = (v: string | undefined) => v?.replace(/[\s.,;:–-]+$/, "").trim() || undefined
/** Longest name first, so "Hark Traders Kochi" wins over "Hark Traders". */
function mentioned<T extends Named>(text: string, list: readonly T[]): T | undefined {
  const words = ` ${companyNameKey(text.replace(/[\n,;:!?]+/g, " "))} `
  return [...list]
    .sort((a, b) => b.name.length - a.name.length)
    .find((x) => {
      const key = companyNameKey(x.name)
      return key.length > 2 && words.includes(` ${key} `)
    })
}

const NEEDS = /\b(?:need|want|requir|look(?:ing)? for|quot|price|rates?\b|cost|interested|help|hire|hiring|provide|suppl|send|can you|could you|please)/i
const GREETING = /^(?:hi|hello|hey|dear|respected|namaste|good (?:morning|afternoon|evening|day))\b[^,.!?]{0,40}(?:[,.!?]+\s*|$)/i
const WHO = /\b(?:I am|I'm|I’m|this is|myself|my name is)\b/i
const CONTACT = /\b(?:call|contact|reach|phone|mobile|whats\s*app|e-?mail|mail)\b/i

/** What they ask for, without greeting, introduction, phone numbers and signature. "" when nothing of it is left. */
function need(lines: string[]): string {
  const asks = (sentence: string) => {
    if (NEEDS.test(sentence) && !(CONTACT.test(sentence) && /\d{5}/.test(sentence))) return true
    return !WHO.test(sentence) && !EMAIL.test(sentence) && !/\d{5}/.test(sentence)
  }
  return lines
    .filter((l) => !/^[*-]*\s*(?:name|company|company name|organi[sz]ation|firm|business|contact|contact person|contact name|person|phone|mobile|e-?mail)\s*[:=-]/i.test(l))
    .map((l) => l.replace(GREETING, "").split(/(?<=[.!?])\s+(?=[A-Z])/).filter((x) => x && asks(x)).join(" "))
    .filter(Boolean)
    .join("\n")
}

/** The line of a quotation: "We need payroll setup for 40 staff." → "Payroll setup for 40 staff". */
export function itemName(description: string): string {
  const text = description
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:please\s+)?(?:(?:we|i)(?:'re|’re|'m|’m| are| am)?\s+)?(?:need|want|require|looking for|send (?:me |us )?(?:a |your )?(?:quote|quotation|price|rates?) for|quote for)\s+(?!to\b)/i, "")
    .replace(/[.\s]+$/, "")
  return (text.charAt(0).toUpperCase() + text.slice(1)).slice(0, 500)
}

export function readEnquiry(
  pasted: string,
  known: { companies: readonly Named[]; services: readonly Named[]; sources: readonly Named[] },
): EnquiryFields {
  const sender = [...pasted.matchAll(WHATSAPP)][0]?.[1].trim()
  const text = pasted.replace(WHATSAPP, "").replace(/\r/g, "").trim()
  if (!text) return {}
  const lines = text.split("\n").map((l) => l.trim())
  const sign = lines.findIndex((l) => /^(?:thanks|thank you|regards|warm regards|best regards|kind regards|best|sincerely|yours)\b[\s\w&]*[,.!]*$/i.test(l))
  const signature = sign < 0 ? [] : lines.slice(sign + 1).filter((l) => l && !EMAIL.test(l) && !/\d{6}/.test(l))

  const intro = new RegExp(`(?:\\bI am|\\bI'm|\\bI’m|\\bThis is|\\bMyself|\\bmy name is)[ ]+(${NAME})(?:,?[ ]+(?:from|of|at|with)[ ]+(${ORG}))?`, "i").exec(text)
  // The "i" flag is for the opening words only: a name has to start with a capital.
  const capital = (v: string | undefined) => (v && /^[A-Z0-9]/.test(v) ? trimmed(v) : undefined)
  const legal = new RegExp(`\\b(${ORG}[ ]+(?:${SUFFIX})\\b\\.?(?:[ ]+(?:Ltd|Limited)\\b)?)`).exec(text)?.[1]
  const company =
    mentioned(text, known.companies)?.name ??
    trimmed(labelled(text, "company|company name|organi[sz]ation|firm|business")) ??
    capital(intro?.[2]) ??
    trimmed(legal) ??
    signature.slice(1).find((l) => new RegExp(`\\b(?:${SUFFIX})\\b`, "i").test(l))
  const senderName = sender && !/\d{5}/.test(sender) ? sender : undefined
  const contact =
    trimmed(labelled(text, "name|contact|contact person|contact name|person")) ??
    capital(intro?.[1]?.split(/ (?:from|of|at|with)\b/i)[0]) ??
    (signature[0] && signature[0].length < 60 ? trimmed(signature[0]) : undefined) ??
    senderName
  const phone = [...text.replace(EMAIL, " ").matchAll(PHONE)]
    .map((m) => m[0].trim())
    .find((p) => {
      const digits = p.replace(/\D/g, "")
      return digits.length >= 10 && digits.length <= 13
    })
  const asked = need(sign < 0 ? lines : lines.slice(0, sign)) || text
  const source = sender ? known.sources.find((x) => /whats\s*app/i.test(x.name)) : (mentioned(text, known.sources) ?? undefined)
  return {
    company,
    contact: contact && companyNameKey(contact) !== companyNameKey(company) ? contact.slice(0, 180) : undefined,
    phone: phone ?? (sender && /\d{5}/.test(sender) ? sender : undefined),
    email: EMAIL.exec(text)?.[0].replace(/\.$/, "").toLowerCase(),
    description: asked.slice(0, 4000),
    // Nothing is lost: what was left out above is in the notes.
    notes: asked === text ? undefined : text.slice(0, 4000),
    serviceTypeId: mentioned(text, known.services)?.id,
    leadSourceId: source?.id,
  }
}

export type PaymentFields = { amount?: string; paymentDate?: string; reference?: string; method?: PaymentMethod; company?: Named; invoiceId?: string }

const MONEY = /(?:₹|\brs\.?|\binr\b)\s*([\d,]+(?:\.\d{1,2})?)/gi
const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec"

/** null: the message says money went out, not in. */
export function readPayment(
  pasted: string,
  known: { today: string; companies: readonly Named[]; invoices: readonly { id: string; number: string }[] },
): PaymentFields | null {
  const text = pasted.replace(/\s+/g, " ").trim()
  if (/\bdebited\b/i.test(text) && !/\b(?:credited|received|deposited)\b/i.test(text)) return null
  // The balance after the payment is money too; it is never the amount received.
  const amounts = [...text.matchAll(MONEY)].filter((m) => !/(?:bal(?:ance)?|avl|available|limit)\W*(?:is|:)?\W*$/i.test(text.slice(0, m.index).slice(-24)))
  const day = new RegExp(`\\b\\d{1,2}[-/. ](?:\\d{1,2}|(?:${MONTHS})[a-z]*)[-/. ]\\d{2,4}\\b|\\b\\d{4}-\\d{2}-\\d{2}\\b|\\b\\d{1,2}(?:${MONTHS})\\d{2,4}\\b`, "i").exec(text)?.[0]
  const date = day ? parseDate(day.replace(new RegExp(`^(\\d{1,2})(${MONTHS})(\\d{2,4})$`, "i"), "$1-$2-$3")) : null
  const reference = /\b(?:utr|rrn|ref(?:erence)?|txn|transaction|cheque|chq)\b\.?\s*(?:no|id|number|ref)?\.?\s*[:#-]?\s*([a-z]*\d[a-z0-9]{4,24})\b/i.exec(text)?.[1]
  const word = /\b(upi|neft|rtgs|imps|cheque|cash|card)\b/i.exec(text)?.[1] ?? (/\bchq\b/i.test(text) ? "cheque" : /@(?:ok|ybl|paytm|upi|ibl|axl)/i.test(text) ? "upi" : undefined)
  const flat = (v: string) => v.toLowerCase().replace(/\s+/g, "")
  return {
    amount: amounts[0]?.[1].replace(/,/g, ""),
    paymentDate: date && date <= known.today ? date : undefined,
    reference: reference?.toUpperCase(),
    method: normalisePaymentMethod(word) ?? undefined,
    company: mentioned(text, known.companies),
    invoiceId: [...known.invoices].sort((a, b) => b.number.length - a.number.length).find((x) => x.number.length > 2 && flat(text).includes(flat(x.number)))?.id,
  }
}
