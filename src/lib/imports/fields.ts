/**
 * Import field registry: the internal fields each data type can receive from Excel / CSV.
 * Drives the downloadable template, automatic column matching, the mapping screen and validation.
 * Client-safe.
 *
 * Only a few fields are required. Any file column that is not mapped is kept in the record's
 * `extra` data – never silently dropped.
 */
import {
  HR_CONSULTATION_STATUSES,
  HR_CONVERSION_STATUSES,
  HR_FOLLOW_UP_STATUSES,
  HR_PROPOSAL_AGREEMENT_STATUSES,
  normaliseKey,
  type DataType,
} from "@/lib/domain"

export type FieldType = "text" | "date" | "number" | "integer" | "email" | "phone" | "stage" | "source" | "currency" | "lookup" | "enum"

export type FieldDef = {
  key: string
  label: string
  type: FieldType
  required?: boolean
  /** Alternative header names used to auto-match columns. */
  aliases?: string[]
  help?: string
  /** For lookup fields: the editable list it is checked against. */
  lookup?: "hr_service_type" | "non_conversion_reason" | "payment_model"
  /** For enum fields: allowed values (normalised match). */
  options?: string[]
  /** Included in the downloadable template. */
  template?: boolean
}

const common = {
  external_id: {
    key: "external_id",
    label: "Record ID (from your CRM)",
    type: "text",
    aliases: ["id", "lead id", "record id", "crm id", "enquiry id", "reference", "ref no", "lead no"],
    help: "The unique ID your CRM gives this record. Strongly recommended: it lets us update the same record next week instead of creating a duplicate.",
    template: true,
  },
  enquiry_date: {
    key: "enquiry_date",
    label: "Enquiry date",
    type: "date",
    help: "Optional. If missing or unreadable, today's date is used.",
    aliases: ["date", "created", "created on", "created date", "lead date", "enquiry on", "date of enquiry", "inquiry date"],
    template: true,
  },
  phone: {
    key: "phone",
    label: "Phone",
    type: "phone",
    aliases: ["mobile", "phone number", "contact number", "mobile number", "whatsapp", "mob no", "mobile no", "phone no", "contact no", "whatsapp number", "cell", "telephone", "whatsapp no", "ph", "ph no", "tel", "tel no", "mob", "mobile/whatsapp", "phone / whatsapp", "contact details"],
    template: true,
  },
  email: { key: "email", label: "Email", type: "email", aliases: ["email id", "e-mail", "mail", "email address"], template: true },
  source: {
    key: "source",
    label: "Lead source",
    type: "source",
    aliases: ["lead source", "channel", "platform", "medium", "utm source", "source", "came from", "lead from"],
    help: "Optional. Google, Meta (Facebook / Instagram), Website… Missing or unknown values are saved as Other.",
    template: true,
  },
  current_stage: {
    key: "current_stage",
    label: "Current stage",
    type: "stage",
    aliases: ["stage", "status", "lead status", "pipeline stage", "current status", "candidate status", "applicant status", "progress", "lead stage", "pipeline"],
    help: "Optional. Missing or unknown stage names start at New Enquiry.",
    template: true,
  },
  stage_date: {
    key: "stage_date",
    label: "Date current stage was reached",
    type: "date",
    aliases: ["stage date", "status date", "status changed on", "last status change", "stage changed on"],
    help: "Optional. If your CRM exports it, the current stage is stored as confirmed history.",
  },
  location: { key: "location", label: "Location", type: "text", aliases: ["city", "place", "branch", "current city", "current location", "town", "district", "area", "township", "place of work", "work location", "native", "native place", "residence", "address"], template: true },
  assigned_to: {
    key: "assigned_to",
    label: "Assigned to",
    type: "text",
    aliases: ["owner", "lead owner", "recruiter", "consultant", "assigned", "executive"],
    template: true,
  },
  next_follow_up_date: {
    key: "next_follow_up_date",
    label: "Next follow-up date",
    type: "date",
    aliases: ["follow up", "follow-up date", "next follow up", "followup date"],
  },
  last_contacted_date: {
    key: "last_contacted_date",
    label: "Last contacted date",
    type: "date",
    aliases: ["last contacted", "last contact", "last called"],
  },
  non_conversion_reason: {
    key: "non_conversion_reason",
    label: "Non-conversion reason",
    type: "lookup",
    lookup: "non_conversion_reason",
    aliases: ["lost reason", "reason", "reason for non conversion", "drop reason"],
  },
  notes: {
    key: "notes",
    label: "Notes",
    type: "text",
    aliases: ["remarks", "comments", "comment", "note", "other", "others", "other notes", "other / notes", "other/notes"],
    template: true,
  },
} satisfies Record<string, FieldDef>

export const FIELDS: Record<DataType, FieldDef[]> = {
  candidate: [
    common.external_id,
    common.enquiry_date,
    {
      key: "candidate_name",
      label: "Candidate name",
      type: "text",
      required: true,
      aliases: ["name", "full name", "candidate", "applicant name", "applicant", "candidate full name", "person", "employee name", "staff name", "name of candidate", "candidate's name", "name of applicant", "applicant's name"],
      template: true,
    },
    // "Contact" is the phone in most candidate sheets; it stays a person's name for employers and BD.
    { ...common.phone, aliases: [...(common.phone.aliases ?? []), "contact"] },
    common.email,
    common.source,
    common.current_stage,
    {
      key: "job_role",
      label: "Job role",
      type: "text",
      aliases: ["role", "position", "designation", "job title", "applied for", "work type", "job type", "occupation", "profession", "post", "post applied", "post applied for", "position applied", "position applied for", "job", "looking for", "vacancy"],
      template: true,
    },
    common.location,
    common.assigned_to,
    {
      key: "cv_shared_date",
      label: "CV shared date",
      type: "date",
      aliases: ["cv shared", "cv sent date", "resume shared date"],
      template: true,
    },
    { key: "interview_date", label: "Interview date", type: "date", aliases: ["interview", "interview on"], template: true },
    { key: "selection_date", label: "Selection date", type: "date", aliases: ["selected on", "selection", "offer date"], template: true },
    { key: "joining_date", label: "Joining date", type: "date", aliases: ["joined on", "date of joining", "doj"], template: true },
    common.stage_date,
    common.next_follow_up_date,
    common.last_contacted_date,
    common.non_conversion_reason,
    common.notes,
  ],
  employer: [
    common.external_id,
    common.enquiry_date,
    {
      key: "employer_name",
      label: "Employer name",
      type: "text",
      required: true,
      aliases: ["company", "company name", "organisation", "organization", "client", "employer", "client name", "customer", "customer name", "business name", "firm", "organisation name", "organization name", "name of company", "company/client"],
      template: true,
    },
    {
      key: "contact_person",
      label: "Contact person",
      type: "text",
      aliases: ["contact", "contact name", "hr name", "spoc"],
      template: true,
    },
    common.phone,
    common.email,
    common.source,
    {
      key: "positions_required",
      label: "Positions required",
      type: "integer",
      aliases: ["positions", "no of positions", "vacancies", "openings", "headcount", "requirement positions", "requirement position", "no of vacancies", "number of vacancies", "staff needed", "no of staff", "staff required"],
      template: true,
    },
    common.current_stage,
    { key: "fee_discussion", label: "Fee discussion", type: "text", aliases: ["fee", "fees", "fee discussed"], template: true },
    {
      key: "payment_model",
      label: "Payment model",
      type: "lookup",
      lookup: "payment_model",
      aliases: ["payment terms", "fee model", "billing model"],
      template: true,
    },
    { key: "proposal_date", label: "Proposal date", type: "date", aliases: ["proposal sent", "proposal sent on"], template: true },
    {
      key: "agreement_date",
      label: "Agreement date",
      type: "date",
      aliases: ["agreement signed", "agreement signed on", "contract date"],
      template: true,
    },
    { key: "recruitment_status", label: "Recruitment status", type: "text", aliases: ["recruitment"], template: true },
    { key: "placement_status", label: "Placement status", type: "text", aliases: ["placement", "placements"], template: true },
    {
      key: "joining_date",
      label: "Joining date",
      type: "date",
      aliases: ["joining confirmed on", "date of joining", "doj"],
      template: true,
    },
    common.location,
    common.assigned_to,
    common.stage_date,
    common.next_follow_up_date,
    common.last_contacted_date,
    common.non_conversion_reason,
    common.notes,
  ],
  bd_enquiry: [
    {
      key: "company_name",
      label: "Company name",
      type: "text",
      required: true,
      aliases: ["company", "client", "organisation", "organization", "employer", "account", "client name", "customer", "customer name", "business name", "firm", "organisation name", "organization name", "name of company", "company/client"],
    },
    { key: "contact_person", label: "Contact person", type: "text", aliases: ["contact", "contact name", "spoc", "name", "person"] },
    common.phone,
    common.email,
    common.enquiry_date,
    {
      key: "description",
      label: "What they asked for",
      type: "text",
      aliases: ["requirement", "requirements", "enquiry", "inquiry", "enquiry details", "details", "enquiry description", "need", "project", "scope", "query"],
    },
    { key: "service_name", label: "Service", type: "text", aliases: ["service", "service type", "service required", "product", "interested in"] },
    { key: "source_name", label: "Lead source", type: "text", aliases: ["source", "lead source", "channel", "came from", "lead from", "referred by"] },
    { key: "priority", label: "Priority", type: "enum", options: ["low", "normal", "high"], aliases: ["urgency", "importance"] },
    { key: "industry", label: "Industry", type: "text", aliases: ["sector", "business type", "nature of business"] },
    { key: "address", label: "Address", type: "text", aliases: ["company address", "location", "city", "place"] },
    common.notes,
  ],
  hr_service: [
    common.external_id,
    common.enquiry_date,
    {
      key: "employer_name",
      label: "Employer name",
      type: "text",
      required: true,
      aliases: ["company", "company name", "organisation", "organization", "client", "client name", "customer", "customer name", "business name", "firm", "organisation name", "organization name", "name of company", "company/client"],
      template: true,
    },
    common.location,
    common.source,
    {
      key: "service_type",
      label: "HR service type",
      type: "lookup",
      lookup: "hr_service_type",
      aliases: [
        "service",
        "service type",
        "hr service",
        "type of service",
        "type of hr service needed",
        "type of hr service",
        "hr service needed",
      ],
      template: true,
    },
    common.current_stage,
    { key: "consultation_date", label: "Consultation date", type: "date", aliases: ["consultation", "consultation on"], template: true },
    {
      key: "commercial_discussion_date",
      label: "Commercial discussion date",
      type: "date",
      aliases: ["commercial discussion", "commercials"],
      template: true,
    },
    { key: "proposal_date", label: "Proposal date", type: "date", aliases: ["proposal sent", "proposal sent on"], template: true },
    { key: "agreement_date", label: "Agreement date", type: "date", aliases: ["agreement signed", "agreement"], template: true },
    {
      key: "follow_up_date",
      label: "Follow-up date",
      type: "date",
      aliases: ["follow up", "follow-up", "next follow up", "followup date"],
      template: true,
    },
    {
      key: "consultation_status",
      label: "Consultation status",
      type: "enum",
      options: [...HR_CONSULTATION_STATUSES],
      aliases: ["consultation state", "consultation done"],
      template: true,
    },
    {
      key: "commercial_details",
      label: "Commercial details",
      type: "text",
      aliases: ["commercials", "commercial", "fee details", "pricing", "quote details"],
      template: true,
    },
    {
      key: "proposal_agreement_status",
      label: "Proposal / agreement status",
      type: "enum",
      options: [...HR_PROPOSAL_AGREEMENT_STATUSES],
      aliases: ["proposal status", "agreement status", "proposal agreement status", "proposal/agreement", "proposal/agreement status"],
      template: true,
    },
    {
      key: "follow_up_status",
      label: "Follow-up status",
      type: "enum",
      options: [...HR_FOLLOW_UP_STATUSES],
      aliases: ["follow up status", "followup status"],
      template: true,
    },
    {
      key: "conversion_status",
      label: "Conversion status",
      type: "enum",
      options: [...HR_CONVERSION_STATUSES],
      aliases: ["conversion", "converted"],
      template: true,
    },
    { ...common.non_conversion_reason, template: true },
    { key: "contact_person", label: "Contact person", type: "text", aliases: ["contact", "contact name", "spoc"] },
    common.phone,
    common.email,
    common.assigned_to,
    common.stage_date,
    common.last_contacted_date,
    common.notes,
  ],
  income: [
    {
      ...common.external_id,
      required: true,
      help: "Required for income so that the same income record and its payments are never counted twice.",
    },
    {
      key: "income_date",
      label: "Income date",
      type: "date",
      required: true,
      aliases: ["date", "entry date", "record date"],
      template: true,
    },
    {
      key: "income_type",
      label: "Income type",
      type: "enum",
      required: true,
      options: ["candidate", "employer", "hr_service"],
      aliases: ["type", "stream", "income stream", "category"],
      help: "Candidate, Employer or HR Service.",
      template: true,
    },
    {
      key: "related_record_external_id",
      label: "Related lead record ID",
      type: "text",
      aliases: ["lead id", "related id", "client id"],
      template: true,
    },
    {
      key: "status",
      label: "Status",
      type: "enum",
      required: true,
      options: ["proposed", "expected", "invoiced", "partly_paid", "paid", "cancelled"],
      aliases: ["income status", "payment status"],
      template: true,
    },
    {
      key: "amount",
      label: "Amount",
      type: "number",
      required: true,
      aliases: ["value", "total", "invoice amount", "fee amount"],
      template: true,
    },
    {
      key: "currency",
      label: "Currency",
      type: "currency",
      aliases: ["curr", "ccy"],
      template: true,
      help: "Required unless a default currency is chosen for the whole file.",
    },
    { key: "invoice_date", label: "Invoice date", type: "date", aliases: ["invoiced on", "bill date"], template: true },
    {
      key: "paid_date",
      label: "Payment date",
      type: "date",
      aliases: ["payment date", "paid on", "received on", "receipt date"],
      template: true,
    },
    {
      key: "paid_amount",
      label: "Amount paid",
      type: "number",
      aliases: ["payment amount", "received amount", "amount received"],
      template: true,
    },
    {
      key: "payment_reference",
      label: "Payment reference",
      type: "text",
      aliases: ["receipt no", "transaction id", "utr", "payment ref"],
      template: true,
    },
    {
      key: "consultant_email",
      label: "Consultant (user e-mail)",
      type: "email",
      aliases: ["consultant", "consultant email", "assigned consultant", "consultant e-mail"],
      help: "Optional. The e-mail of an existing Meptor MIS user; used to assign HR-service income to a consultant.",
      template: true,
    },
    common.notes,
  ],
  targets: [
    {
      key: "period_type",
      label: "Period type",
      type: "enum",
      options: ["month", "quarter", "year"],
      aliases: ["period", "type"],
      help: "month (default), quarter or year.",
      template: true,
    },
    {
      key: "period_start",
      label: "Period start date",
      type: "date",
      required: true,
      aliases: ["month", "start date", "period start", "from"],
      template: true,
    },
    {
      key: "income_type",
      label: "Income type",
      type: "enum",
      required: true,
      options: ["candidate", "employer", "hr_service", "all"],
      aliases: ["stream", "income stream", "category"],
      template: true,
    },
    { key: "target_amount", label: "Target amount", type: "number", required: true, aliases: ["target", "amount"], template: true },
    { key: "currency", label: "Currency", type: "currency", aliases: ["curr", "ccy"], template: true },
    {
      key: "shortfall_reason",
      label: "Reason for not achieving target",
      type: "text",
      aliases: ["shortfall reason", "reason for shortfall", "reason for not achieving", "barrier"],
      template: true,
    },
    {
      key: "improvement_suggestion",
      label: "Suggestion to overcome the barrier",
      type: "text",
      aliases: ["suggestion", "suggestions", "improvement suggestion", "how to improve"],
      template: true,
    },
    common.notes,
  ],
}

/** The column a section cannot do without. */
export const PRIMARY_FIELD: Record<DataType, string> = {
  candidate: "candidate_name",
  employer: "employer_name",
  hr_service: "employer_name",
  bd_enquiry: "company_name",
  income: "amount",
  targets: "target_amount",
}

/** Name field per lead data type. */
export const NAME_FIELD: Record<"candidate" | "employer" | "hr_service", string> = {
  candidate: "candidate_name",
  employer: "employer_name",
  hr_service: "employer_name",
}

/** Header used in the downloadable template = the field key (stable, easy to auto-match). */
export function templateColumns(type: DataType): string[] {
  return FIELDS[type].filter((f) => f.template).map((f) => f.key)
}

/**
 * Suggest a column for each field from the file headers: exact key, label, then aliases.
 * A header is used at most once.
 */
export function suggestMapping(type: DataType, headers: string[]): Record<string, string> {
  const byNorm = new Map<string, string>()
  for (const h of headers) {
    const n = normaliseKey(h)
    if (n && !byNorm.has(n)) byNorm.set(n, h)
  }
  const used = new Set<string>()
  const out: Record<string, string> = {}
  const pass = (cands: (f: FieldDef) => string[]) => {
    for (const f of FIELDS[type]) {
      if (out[f.key]) continue
      for (const c of cands(f)) {
        const h = byNorm.get(normaliseKey(c))
        if (h && !used.has(h)) {
          out[f.key] = h
          used.add(h)
          break
        }
      }
    }
  }
  pass((f) => [f.key, f.key.replace(/_/g, " ")])
  pass((f) => [f.label])
  pass((f) => f.aliases ?? [])
  return out
}

/** Every header we know in any section, for finding the heading row of a sheet with titles or logos above it. */
const KNOWN_HEADERS = new Set(
  Object.values(FIELDS).flatMap((fields) => fields.flatMap((f) => [f.key, f.label, ...(f.aliases ?? [])].map(normaliseKey))),
)
export function countKnownHeaders(cells: unknown[]): number {
  return new Set(cells.map(normaliseKey).filter((c) => KNOWN_HEADERS.has(c))).size
}

export const TEMPLATE_SHEETS: { type: DataType; sheet: string }[] = [
  { type: "candidate", sheet: "Candidate Leads" },
  { type: "employer", sheet: "Employer Leads" },
  { type: "hr_service", sheet: "Other HR Services" },
  { type: "income", sheet: "Income" },
  { type: "targets", sheet: "Targets" },
]

/** The template's help worksheet ("Instructions"): never imported as data. */
export function isInstructionsSheet(name: string): boolean {
  return /^\s*(instructions?|read ?me|help)\s*$/i.test(name)
}
