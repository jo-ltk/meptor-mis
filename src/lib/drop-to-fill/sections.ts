/** Drop-to-Fill, one entry per section. The component, the file reading and the AI step are the same for all of them. Client-safe. */
import type { DataType } from "@/lib/domain"

export type FileKind = "pdf" | "word" | "image" | "sheet"
/** One thing the AI may be asked for when the local rules did not find it. */
type AiField = {
  ask: string
  /** The answer has to be one of the form's choices. */
  choice?: true
  number?: true
  /** A summary in the model's own words: always shown as "Please check". */
  summary?: true
}
export type Section = {
  title: string
  paste: string
  files: FileKind[]
  /** Names used in "Filled in: …". */
  labels: Record<string, string>
  /** Left out for money: such a section has no way to the AI, in the browser or on the server. */
  ai?: { who: string; fields: Record<string, AiField> }
  /** How the columns of an Excel or CSV file map to the form (import field -> form field). */
  sheet?: { type: DataType; columns: Record<string, string>; bulk?: true }
  /** The rows belong to one record (the lines of a quotation), so none has to be chosen. */
  wholeSheet?: true
}

const LEAD_COLUMNS = {
  phone: "phone",
  email: "email",
  location: "location",
  source: "sourceId",
  assigned_to: "assignedTo",
  next_follow_up_date: "followUpDate",
  notes: "notes",
}

export const SECTIONS = {
  candidate: {
    title: "Drop CV here",
    paste: "Or paste the CV or message here",
    files: ["pdf", "word", "image", "sheet"],
    labels: { name: "name", phone: "phone", email: "email", jobRole: "position", location: "location", notes: "notes" },
    ai: {
      who: "a job candidate's CV or message",
      fields: {
        name: { ask: "the candidate's full name" },
        jobRole: { ask: "the job title the candidate holds now or is applying for" },
        location: { ask: "the candidate's current city or town" },
        notes: { ask: "at most 3 short lines on qualifications, years of experience and key skills stated in the text", summary: true },
      },
    },
    sheet: { type: "candidate", columns: { ...LEAD_COLUMNS, candidate_name: "name", job_role: "jobRole" }, bulk: true },
  },
  employer: {
    title: "Drop company profile or visiting card here",
    paste: "Or paste the employer's message here",
    files: ["pdf", "word", "image", "sheet"],
    labels: {
      name: "company",
      contactPerson: "contact person",
      phone: "phone",
      email: "email",
      location: "location",
      industry: "industry",
      vacancyTitle: "role needed",
      positionsRequired: "positions",
    },
    ai: {
      who: "a company profile, visiting card or message from an employer who wants to hire",
      fields: {
        name: { ask: "the company or organisation" },
        contactPerson: { ask: "the person to contact there" },
        location: { ask: "their city or town" },
        industry: { ask: "their industry", choice: true },
        vacancyTitle: { ask: "the job they want to fill" },
      },
    },
    sheet: {
      type: "employer",
      columns: {
        ...LEAD_COLUMNS,
        employer_name: "name",
        contact_person: "contactPerson",
        positions_required: "positionsRequired",
        payment_model: "paymentModel",
        fee_discussion: "feeDiscussion",
      },
      bulk: true,
    },
  },
  vacancy: {
    title: "Drop job description here",
    paste: "Or paste the employer's WhatsApp or e-mail message here",
    files: ["pdf", "word", "image"],
    labels: { employerLeadId: "employer", title: "job title", positions: "positions", location: "location", requirements: "requirements" },
    ai: {
      who: "a job description or a message an employer sent to a recruiter",
      fields: {
        title: { ask: "the job they want to fill" },
        positions: { ask: "how many people they want", number: true },
        location: { ask: "the town of the job" },
      },
    },
  },
  hr_service: {
    title: "Drop enquiry here",
    paste: "Or paste the WhatsApp message, e-mail or ad form here",
    files: ["pdf", "word", "image", "sheet"],
    labels: {
      name: "company",
      contactPerson: "contact person",
      phone: "phone",
      email: "email",
      serviceType: "service",
      location: "location",
    },
    ai: {
      who: "a message in which a company asks an HR agency for help",
      fields: {
        name: { ask: "the company or organisation that is asking" },
        contactPerson: { ask: "the person who wrote or should be contacted" },
        serviceType: { ask: "the service they ask for", choice: true },
        location: { ask: "their city or town" },
      },
    },
    sheet: {
      type: "hr_service",
      columns: {
        ...LEAD_COLUMNS,
        employer_name: "name",
        contact_person: "contactPerson",
        service_type: "serviceType",
        commercial_details: "commercialDetails",
      },
      bulk: true,
    },
  },
  enquiry: {
    title: "Drop enquiry here",
    paste: "Or paste the WhatsApp message or e-mail here",
    files: ["pdf", "word", "image", "sheet"],
    labels: {
      company: "company",
      contact: "contact person",
      phone: "phone",
      email: "email",
      description: "what they need",
      serviceTypeId: "service",
      leadSourceId: "source",
    },
    ai: {
      who: "a message or document a customer sent to a business",
      fields: {
        company: { ask: "the customer's organisation" },
        contact: { ask: "the person who wrote or should be contacted" },
        serviceTypeId: { ask: "the service they ask for", choice: true },
      },
    },
    sheet: {
      type: "bd_enquiry",
      columns: {
        company_name: "company",
        contact_person: "contact",
        phone: "phone",
        email: "email",
        description: "description",
        service_name: "serviceTypeId",
        source_name: "leadSourceId",
        notes: "notes",
      },
      bulk: true,
    },
  },
  company: {
    title: "Drop company profile or visiting card here",
    paste: "Or paste the company's details here",
    files: ["pdf", "word", "image", "sheet"],
    labels: { name: "company", contact: "contact person", phone: "phone", email: "email", industry: "industry", address: "address" },
    ai: {
      who: "a company profile, visiting card or e-mail signature",
      fields: {
        name: { ask: "the company or organisation" },
        contact: { ask: "the person to contact there" },
        industry: { ask: "the company's industry, in the words of the text" },
        address: { ask: "the postal address" },
      },
    },
    sheet: {
      type: "bd_enquiry",
      columns: {
        company_name: "name",
        contact_person: "contact",
        phone: "phone",
        email: "email",
        industry: "industry",
        address: "address",
        notes: "notes",
      },
    },
  },
  // Money: read by the local rules only.
  quotation: {
    title: "Drop rate sheet here",
    paste: "Or paste the items and prices here, one per line",
    files: ["sheet", "pdf", "word", "image"],
    labels: { items: "items" },
    wholeSheet: true,
  },
  invoice: {
    title: "Drop invoice here",
    paste: "Or paste the invoice text here",
    files: ["pdf", "word", "image"],
    labels: { amount: "amount", invoiceNumber: "invoice number", invoiceDate: "invoice date", dueDate: "pay by" },
  },
  payment: {
    title: "Drop payment screenshot here",
    paste: "Or paste the bank SMS or UPI message here",
    files: ["image", "pdf"],
    labels: { company: "who paid", amount: "amount", paymentDate: "date", method: "method", reference: "reference" },
  },
  income: {
    title: "Drop receipt here",
    paste: "Or paste the receipt or bank message here",
    files: ["image", "pdf", "sheet"],
    labels: { amount: "amount", incomeDate: "date", invoiceDate: "invoice date", notes: "reference" },
    sheet: {
      type: "income",
      columns: {
        amount: "amount",
        income_date: "incomeDate",
        invoice_date: "invoiceDate",
        currency: "currency",
        related_record_external_id: "relatedExternalId",
        external_id: "externalId",
      },
      bulk: true,
    },
  },
  follow_up: {
    title: "Drop chat screenshot here",
    paste: "Or paste what was said, e.g. “call back on Friday”",
    files: ["image"],
    labels: { outcome: "what happened", notes: "notes", date: "next date", scheduledDate: "next date", nextDate: "next date", nextAction: "what to do" },
  },
} satisfies Record<string, Section>

export type SectionId = keyof typeof SECTIONS
export const section = (id: SectionId): Section => SECTIONS[id]
export const SECTION_IDS = Object.keys(SECTIONS) as [SectionId, ...SectionId[]]

/** Largest file sent to the server. Vercel functions refuse request bodies over 4.5 MB. Pictures stay in the browser and may be larger. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024
export const MAX_PICTURE_BYTES = 20 * 1024 * 1024
export const MAX_TEXT = 15_000
export const COULD_NOT_READ = "Could not read this. Please fill the form."

const EXTENSIONS: Record<FileKind, string[]> = {
  pdf: [".pdf"],
  word: [".docx", ".doc"],
  sheet: [".xlsx", ".csv"],
  image: [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".bmp"],
}
const NAMES: Record<FileKind, string> = { pdf: "PDF", word: "Word", sheet: "Excel", image: "photo" }

export const acceptOf = (id: SectionId) =>
  section(id).files.flatMap((k) => (k === "image" ? ["image/*", ...EXTENSIONS.image] : EXTENSIONS[k]))
/** "PDF, Word, photo or Excel" */
export function kindsText(id: SectionId) {
  const names = section(id).files.map((k) => NAMES[k])
  const text = names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0]
  return text[0].toUpperCase() + text.slice(1)
}
export function kindOfFile(file: { name: string; type: string }): FileKind | null {
  const ext = /\.[a-z0-9]+$/i.exec(file.name)?.[0].toLowerCase() ?? ""
  const known = (Object.keys(EXTENSIONS) as FileKind[]).find((k) => EXTENSIONS[k].includes(ext))
  return known ?? (file.type.startsWith("image/") ? "image" : null)
}

/** One Excel or CSV sheet as the read route returns it. `total` counts the rows that were not sent too; `bulk`: this user may import them all. */
export type Sheet = { headers: string[]; rows: Record<string, unknown>[]; total: number; bulk?: boolean }
export type ReadAnswer = { text: string } | { sheet: Sheet } | { scan: true }
export const MAX_SHEET_ROWS = 100
