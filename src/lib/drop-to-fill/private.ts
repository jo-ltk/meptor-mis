/**
 * What may never reach an AI. Pure and client-safe: the browser checks before it asks, and the server checks again (ask-ai.ts).
 *
 * Bank and payment messages are refused whole. The check is meant to be too strict: anything that might be one counts as one, and
 * the form is then filled by the local rules alone. Everything else is sent without phone numbers, e-mail addresses and id numbers.
 */
import { plainDigits } from "@/lib/phone"

/** One of these is enough. */
const BANK = [
  /\b(?:credited|debited|withdrawn|remitted)\b/i,
  /\b(?:upi|neft|rtgs|imps|utr|rrn|vpa|ifsc|bhim|micr|swift code)\b/i,
  /\b(?:google\s*pay|g\s?pay|phone\s?pe|paytm|amazon\s*pay|razorpay)\b/i,
  /\b(?:avl|avail(?:able)?|a\/?c|account|closing|opening|ledger|clear|current)\.?\s*bal(?:ance)?\b/i,
  /\b(?:a\/c|acct|account)\.?\s*(?:no\.?|number|#|ending|xx)?\s*[:.-]?\s*(?:in\s+)?[x*•.]{0,12}\d{3,}/i,
  /\b(?:bank\s+(?:account|statement|transfer|details)|passbook|cheque|chq|net\s?banking)\b/i,
  /\b(?:transaction|txn|payment|transfer)\s*(?:id|ref(?:erence)?|no|number|successful|success|completed|received|failed|of\s+(?:rs|inr|₹))\b/i,
  /\b(?:paid|sent|received|transferred|deposited)\s+(?:successfully|to|from|by|via|rs\b|inr\b|₹)[^\n]{0,60}(?:₹|\brs\b|\binr\b|\d{4,})/i,
  /(?:₹|\brs\b\.?|\binr\b)\s*[\d,.]+[^\n]{0,40}\b(?:paid|sent|received|transferred|deposited)\b/i,
  /\b(?:paid|received|deposited|transferred)\b[^\n]{0,40}(?:₹|\brs\b\.?|\binr\b)\s*[\d,.]+/i,
  /\b(?:otp|cvv|atm|debit card|credit card)\b/i,
  // name@okaxis, 98470…@ybl: a payment address has no dot after the @.
  /[\w.-]{2,}@(?!\S*\.[a-z])[a-z]{2,}\b/i,
  /\b[A-Z]{4}0[A-Z0-9]{6}\b/,
]
const MONEY = /(?:₹|\brs\b\.?|\binr\b)\s*[\d,.]+/i
const BANK_WORD = /\b(?:bank|balance|transaction|txn|payment|receipt|statement|branch)\b/i

/** True for a bank or payment message, and for anything that could be one. */
export function looksLikeBankMessage(text: string): boolean {
  // Runs of spaces are shortened first: some patterns below take minutes on a long one.
  const t = plainDigits(text).replace(/\s{2,}/g, (run) => (run.includes("\n") ? "\n" : " "))
  return BANK.some((re) => re.test(t)) || (MONEY.test(t) && BANK_WORD.test(t))
}

/** The text without phone numbers, e-mail and web addresses, Aadhaar, PAN, GSTIN, passport, card and account numbers. */
export function maskPrivate(text: string): string {
  return (
    plainDigits(text)
      .replace(/[\w.%+-]+@[\w-]+(?:\.[\w-]+)*/g, "[email]")
      .replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[link]")
      .replace(/\b\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]\b/gi, "[id]")
      .replace(/\b[A-Z]{5}\s?\d{4}\s?[A-Z]\b/gi, "[id]")
      .replace(/\b[A-Z]\d{7}\b/gi, "[id]")
      // "2018-2024" is a period, not a number to hide.
      .replace(/\+?\(?\d[\d\s().\-/]{6,}\d/g, (n) => (/^(?:19|20)\d\d\s*[-/]\s*(?:19|20)\d\d$/.test(n) ? n : "[number]"))
      .replace(/(?<![\p{L}\d])(?=(?:[\p{L}]*\d){6})[\p{L}\d]+/gu, "[number]")
  )
}
