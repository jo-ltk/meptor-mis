/**
 * Reads a pasted enquiry (WhatsApp message, e-mail, ad lead form) into the fields of the HR service form. Client-safe, no network:
 * it runs while the text is being pasted. Every value is copied from the text, or is one of the services in Settings. What it cannot
 * find stays null, and only that is asked of the AI (service.ts).
 */
import { EMAIL_RE, findPhone, labelled, PLACES } from "@/lib/cv-autofill/heuristic"
import { phoneProblem, plainDigits } from "@/lib/phone"

export const ENQUIRY_FIELDS = ["name", "contactPerson", "phone", "email", "serviceType", "location"] as const
export type EnquiryField = (typeof ENQUIRY_FIELDS)[number]
export type Enquiry = Record<EnquiryField, string | null>
export const ENQUIRY_LABEL: Record<EnquiryField, string> = {
  name: "company",
  contactPerson: "contact person",
  phone: "phone",
  email: "email",
  serviceType: "service",
  location: "location",
}
/** What the AI may be asked for. Phone numbers and e-mail addresses are never sent to it. */
export const AI_FIELDS = ["name", "contactPerson", "serviceType", "location"] as const satisfies readonly EnquiryField[]
export type AiField = (typeof AI_FIELDS)[number]
export const ENQUIRY_MAX = 4000

const NAME = String.raw`\p{Lu}[\p{L}.'’-]*(?:[ \t]+\p{Lu}[\p{L}.'’-]*){0,3}`
const COMPANY_END = String.raw`(?:Pvt\.?\s*Ltd\.?|Private\s+Limited|Limited|Ltd\.?|LLP|Inc\.?|LLC|Hospitals?|Clinics?|Industries|Enterprises|Solutions|Technologies|Systems|Constructions?|Builders|Group|Associates|Hotels?|Resorts?|Foods|Traders|Exports|Logistics|Textiles|Motors|Pharma|Bank|School|College)`
const COMPANY = new RegExp(String.raw`(?<![\p{L}\d])((?:[\p{Lu}\d][\p{L}\d&.'’-]*[ \t]+){1,6}${COMPANY_END})(?![\p{L}\d])`, "u")
const INTRODUCED = new RegExp(String.raw`(?:\b[Ii] am|\b[Ii]['’]m|\b[Tt]his is|\b[Mm]yself|\b[Mm]y name is)[ \t]+(${NAME})`, "u")
const FROM = new RegExp(
  String.raw`\b(?:from|with|at|of|representing|behalf of)[ \t]+((?:[\p{Lu}\d][\p{L}\d&.'’-]*)(?:[ \t]+[\p{Lu}\d&][\p{L}\d&.'’-]*){0,5})`,
  "u",
)
const SIGNED = new RegExp(
  String.raw`(?:regards|thanks|thank you|sincerely|cheers|warmly)[ \t]*[,.!-]*[ \t]*\n+[ \t]*(${NAME})[ \t]*(?:\n|,|$)`,
  "iu",
)

/** Words that say nothing about which service is meant. */
const COMMON = new Set("and the for services service hr other management consultancy consulting support related solutions".split(" "))
const words = (s: string) =>
  s
    .toLowerCase()
    .match(/\p{L}{3,}/gu)
    ?.filter((w) => !COMMON.has(w)) ?? []
/** "recruiting" and "recruitment", "policy" and "policies" are the same word here. */
const stem = (w: string) => (w.length > 5 ? w.slice(0, Math.max(5, w.length - 3)) : w)

/** What people write when they mean one of the usual services. */
const MEANS: [RegExp, string][] = [
  [/\b(?:pf|epf|esi|esic|statutory|labou?r law)\b/i, "compliance"],
  [/\b(?:salary|salaries|payslips?|wages)\b/i, "payroll"],
  [/\b(?:induction|joining formalities)\b/i, "onboarding"],
  [/\b(?:appraisals?|kpis?)\b/i, "performance"],
  [/\bworkshops?\b/i, "training"],
]

/** The service the text talks about most: its whole name, else the one that shares the most telling words. */
export function findService(text: string, services: readonly string[]): string | null {
  const lower = text.toLowerCase()
  const whole = services.filter((x) => lower.includes(x.toLowerCase())).sort((a, b) => b.length - a.length)[0]
  if (whole) return whole
  // What was said plainly counts; the other wordings only decide when nothing was.
  const plain = words(text)
  return (
    best(plain, services) ??
    best(
      MEANS.flatMap(([said, word]) => (said.test(text) ? [word] : [])),
      services,
    )
  )
}

function best(from: string[], services: readonly string[]): string | null {
  const said = new Set(from.map(stem))
  const scored = services
    .map((service) => {
      const all = [...new Set(words(service).map(stem))].sort()
      const hit = all.filter((w) => said.has(w))
      return { service, hit: hit.join(), hits: hit.length, extra: all.length - hit.length }
    })
    .filter((x) => x.hits)
    .sort((a, b) => b.hits - a.hits || a.extra - b.extra)
  const [top, ...others] = scored
  // "payroll" means "Payroll Management", not the "Payroll Advisory" somebody typed once. Two different services that fit equally
  // well are left to the person.
  const tied = others.some((x) => x.hits === top.hits && (x.hit !== top.hit || x.extra === top.extra))
  return top && !tied ? top.service : null
}

const tidy = (v: string | undefined | null, max = 180) =>
  v
    ?.replace(/\s+/g, " ")
    .replace(/[\s,;:.-]+$/, "")
    .trim()
    .slice(0, max) || null
/** "Pvt. Ltd." keeps its last dot. */
const company = (v: string | undefined | null) => tidy(v)?.replace(/\b(Ltd|Inc)$/, (x) => (v!.includes(`${x}.`) ? `${x}.` : x)) ?? null

export function readEnquiry(raw: string, services: readonly string[]): Enquiry {
  const text = plainDigits(raw.slice(0, ENQUIRY_MAX)).replace(/\r\n?/g, "\n")
  const introduced = INTRODUCED.exec(text)
  // "This is Asha from Acme Foods": the company follows the person.
  const after = introduced ? FROM.exec(text.slice(introduced.index + introduced[0].length).split(/[.\n]/)[0])?.[1] : null
  const contactPerson =
    labelled(text, "contact (?:person|name)|(?:your |full[ _])?name|person", 180) ?? introduced?.[1] ?? SIGNED.exec(text)?.[1] ?? null
  const name =
    labelled(text, "(?:name of (?:the )?)?(?:company|organi[sz]ation|business|firm|employer)(?:[ _]name)?", 180) ??
    COMPANY.exec(text)?.[1] ??
    (after && !PLACES.test(after) ? after : null)
  const phone = findPhone(text)
  const wanted = labelled(
    text,
    "(?:hr )?services?(?: (?:needed|required|type|interested in))?|requirements?|looking for|interested in|need",
    180,
  )
  return {
    name: company(name),
    contactPerson: contactPerson && COMPANY.test(contactPerson) ? null : tidy(contactPerson),
    // A number the form would refuse is left out here; it is still in the notes.
    phone: phone && !phoneProblem(phone) ? phone : null,
    email: EMAIL_RE.exec(text)?.[0].toLowerCase() ?? null,
    serviceType: findService(wanted ?? "", services) ?? findService(text, services),
    location: tidy(
      labelled(text, "location|city|place|address|town|district", 180) ??
        PLACES.exec(text)?.[0]?.replace(/^\p{Ll}/u, (c) => c.toUpperCase()),
    ),
  }
}

/** The text without phone numbers and e-mail addresses. */
export const withoutContacts = (text: string) =>
  text.replace(new RegExp(EMAIL_RE.source, "g"), "[email]").replace(/\+?\(?\d[\d\s().\-/]{6,}\d/g, "[number]")
