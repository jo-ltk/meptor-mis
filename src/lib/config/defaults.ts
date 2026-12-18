/**
 * Default configuration loaded into an empty database. Everything here is editable later in
 * Administration → Settings; nothing in the code depends on these exact labels.
 *
 * Stage baseline = the Frappe MIS pipeline (frappe-hr/apps/meptor_mis/meptor_mis/pipeline.py) and the
 * Weekly Update Sheet rows (SHEET_ROWS). Kept 1:1 – no stage was removed or merged.
 */
import { DEFAULT_DASHBOARD, type DashboardConfig } from "@/lib/dashboard/registry"
import { DEFAULT_BRANDING, type Branding } from "@/lib/branding/model"
import { DEFAULT_MODULES, type ModulesConfig } from "@/lib/modules/config"
import { DEFAULT_COMPANY, LEGACY_ONBOARDING, type CompanyProfile, type OnboardingState } from "@/lib/onboarding/model"
import type { LeadType, LookupList, Platform, StageCategory } from "@/lib/domain"

export type DefaultStage = {
  key: string
  label: string
  category: StageCategory
  reportLabel?: string
  dateField?: string
  aliases?: string[]
}

const SIDE: DefaultStage[] = [
  { key: "on_hold", label: "On Hold", category: "on_hold", aliases: ["hold", "paused"] },
  { key: "rejected", label: "Rejected", category: "lost" },
  { key: "not_interested", label: "Not Interested", category: "lost" },
  { key: "lost", label: "Lost", category: "lost", aliases: ["closed lost", "dropped"] },
]

export const DEFAULT_STAGES: Record<LeadType, DefaultStage[]> = {
  candidate: [
    { key: "new_enquiry", label: "New Enquiry", category: "open", aliases: ["new", "new lead", "enquiry", "fresh"] },
    { key: "contacted", label: "Contacted", category: "open", reportLabel: "Contacted" },
    { key: "screening", label: "Screening", category: "open", reportLabel: "Screening" },
    { key: "registered", label: "Registered", category: "open", reportLabel: "Registration", aliases: ["registration"] },
    {
      key: "suitable",
      label: "Suitable for Vacancy",
      category: "open",
      reportLabel: "Suitable for vacancies",
      aliases: ["suitable", "suitable for vacancies", "shortlisted"],
    },
    {
      key: "cv_shared",
      label: "CV Shared",
      category: "open",
      reportLabel: "CV shared",
      dateField: "cv_shared_date",
      aliases: ["cv sent", "resume shared"],
    },
    {
      key: "interview",
      label: "Interview",
      category: "open",
      reportLabel: "Interview",
      dateField: "interview_date",
      aliases: ["interview scheduled", "interviewed"],
    },
    {
      key: "selected",
      label: "Selected",
      category: "open",
      reportLabel: "Selection",
      dateField: "selection_date",
      aliases: ["selection", "offer"],
    },
    { key: "joined", label: "Joined", category: "won", reportLabel: "Joining", dateField: "joining_date", aliases: ["joining", "placed"] },
    ...SIDE,
  ],
  employer: [
    { key: "new_enquiry", label: "New Enquiry", category: "open", aliases: ["new", "new lead", "enquiry"] },
    { key: "contacted", label: "Contacted", category: "open", reportLabel: "Contacted" },
    {
      key: "requirement_received",
      label: "Requirement Received",
      category: "open",
      reportLabel: "Requirement positions (requirements received)",
      aliases: ["requirement", "requirements received"],
    },
    { key: "fee_discussion", label: "Fee Discussion", category: "open", reportLabel: "Fee discussion" },
    {
      key: "payment_model_agreed",
      label: "Payment Model Agreed",
      category: "open",
      reportLabel: "Payment model agreed",
      aliases: ["payment model"],
    },
    {
      key: "proposal_sent",
      label: "Proposal Sent",
      category: "open",
      reportLabel: "Proposal sent",
      dateField: "proposal_date",
      aliases: ["proposal"],
    },
    {
      key: "agreement_signed",
      label: "Agreement Signed",
      category: "open",
      reportLabel: "Agreement signed",
      dateField: "agreement_date",
      aliases: ["agreement"],
    },
    {
      key: "recruitment_active",
      label: "Recruitment Active",
      category: "open",
      reportLabel: "Recruitment status (recruitment active)",
      aliases: ["recruitment in progress", "active"],
    },
    { key: "placement", label: "Placement", category: "open", reportLabel: "Placement status (placements)", aliases: ["placed"] },
    {
      key: "joining_confirmed",
      label: "Joining Confirmed",
      category: "won",
      reportLabel: "Joining",
      dateField: "joining_date",
      aliases: ["joined", "joining"],
    },
    ...SIDE,
  ],
  hr_service: [
    { key: "new_enquiry", label: "New Enquiry", category: "open", aliases: ["new", "new lead", "enquiry"] },
    { key: "contacted", label: "Contacted", category: "open", reportLabel: "Contacted" },
    { key: "consultation", label: "Consultation", category: "open", reportLabel: "Consultation", dateField: "consultation_date" },
    {
      key: "commercial_discussion",
      label: "Commercial Discussion",
      category: "open",
      reportLabel: "Commercial discussion",
      dateField: "commercial_discussion_date",
    },
    {
      key: "proposal_sent",
      label: "Proposal Sent",
      category: "open",
      reportLabel: "Proposal sent",
      dateField: "proposal_date",
      aliases: ["proposal"],
    },
    {
      key: "agreement_signed",
      label: "Agreement Signed",
      category: "open",
      reportLabel: "Agreement",
      dateField: "agreement_date",
      aliases: ["agreement"],
    },
    { key: "follow_up", label: "Follow-up", category: "open", reportLabel: "Follow-up stage", aliases: ["follow up", "followup"] },
    { key: "converted", label: "Converted", category: "won", reportLabel: "Converted", aliases: ["won", "closed won"] },
    ...SIDE,
    { key: "not_converted", label: "Not Converted", category: "lost", aliases: ["not converted"] },
  ],
}

export const DEFAULT_SOURCES: { name: string; platform: Platform; aliases: string[] }[] = [
  { name: "Google Ads", platform: "google", aliases: ["google", "google ad", "adwords", "google search", "gads"] },
  { name: "Meta Ads", platform: "meta", aliases: ["meta", "facebook", "fb", "instagram", "ig", "facebook ads", "instagram ads"] },
  { name: "Website", platform: "other", aliases: ["web", "website form", "site"] },
  { name: "Referral", platform: "other", aliases: ["reference", "referred"] },
  { name: "Walk-in", platform: "other", aliases: ["walk in", "walkin"] },
  { name: "Other", platform: "other", aliases: ["others", "misc"] },
]

export const DEFAULT_LOOKUPS: Record<LookupList, string[]> = {
  hr_service_type: [
    "HR Consultancy",
    "Payroll Management",
    "Employee Onboarding",
    "Training & Development",
    "Performance Management",
    "HR Compliance",
    "Other HR Services",
  ],
  non_conversion_reason: [
    "No response",
    "Fee not acceptable",
    "Budget constraints",
    "Chose another provider",
    "Requirement cancelled",
    "Requirement on hold",
    "Not a fit",
    "Candidate not interested",
    "Salary mismatch",
    "Location mismatch",
    "Duplicate enquiry",
    "Other",
  ],
  payment_model: ["% of annual CTC", "Fixed fee per position", "Retainer", "Milestone-based", "Candidate-paid", "Other"],
}

export type AppSettings = {
  weekStartDay: number // 1 = Monday … 7 = Sunday (ISO)
  fyStartMonth: number // 4 = April
  timeZone: string
  baseCurrency: string
  currencies: string[]
  dataMode: "live" | "demo"
  maxUploadMb: number
  maxImportRows: number
  overdueIncludesOnHold: boolean
  invoiceIssuer: InvoiceIssuer
  /** Organisation identity, colours, theme and layout preferences (see src/lib/branding). */
  branding: Branding
  /** Which optional business modules the organisation has switched on (see src/lib/modules). */
  modules: ModulesConfig
  /** Organisation default dashboard arrangement (src/lib/dashboard). Per-user choices live in dashboard_preferences. */
  dashboard: DashboardConfig
  /** Company profile fields collected by onboarding (see src/lib/onboarding). */
  company: CompanyProfile
  /** Onboarding progress. No stored row = a legacy organisation, which counts as completed. */
  onboarding: OnboardingState
}

/** Sender ("from") details and payment instructions printed on Business Development invoice PDFs. Empty fields are omitted. */
export type InvoiceIssuer = {
  /** PNG/JPEG data URL (max ~300 KB), or "" to use the built-in Meptor mark (assets/brand/meptor-logo.png). */
  logo: string
  /** Logo width on the PDF, in points (60–220). */
  logoWidth: number
  name: string
  address: string
  phone: string
  email: string
  website: string
  gstin: string
  pan: string
  bankName: string
  accountName: string
  accountNumber: string
  ifsc: string
  branch: string
  upiId: string
  paymentTerms: string
  notes: string
}

export const DEFAULT_INVOICE_ISSUER: InvoiceIssuer = {
  logo: "",
  logoWidth: 96,
  name: "Meptor HR Solutions",
  address: "",
  phone: "",
  email: "",
  website: "",
  gstin: "",
  pan: "",
  bankName: "",
  accountName: "",
  accountNumber: "",
  ifsc: "",
  branch: "",
  upiId: "",
  paymentTerms: "",
  notes: "Thank you for your business.",
}

export const DEFAULT_SETTINGS: AppSettings = {
  weekStartDay: 1,
  fyStartMonth: 4,
  timeZone: "Asia/Kolkata",
  baseCurrency: "INR",
  currencies: ["INR", "AED", "USD", "SGD"],
  dataMode: "live",
  maxUploadMb: 10,
  maxImportRows: 20000,
  overdueIncludesOnHold: true,
  invoiceIssuer: DEFAULT_INVOICE_ISSUER,
  branding: DEFAULT_BRANDING,
  modules: DEFAULT_MODULES,
  dashboard: DEFAULT_DASHBOARD,
  company: DEFAULT_COMPANY,
  onboarding: LEGACY_ONBOARDING,
}
