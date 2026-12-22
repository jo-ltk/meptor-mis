/**
 * First-time company onboarding: steps, company profile validation and the persisted progress state. Pure (no server imports)
 * so the wizard and the server actions validate with the same schema.
 *
 * Nothing new is stored in a new table. Three rows of the per-organisation `settings` table carry it:
 *  - `onboarding`: progress (`in_progress` + furthest step, or `completed`),
 *  - `company`: the profile fields that have no home yet (business type, industry, phone, address, country),
 *  - and the existing `branding` (name, email, website, tagline, colours, theme, preferences), `modules` and `timeZone` rows.
 *
 * An organisation with no `onboarding` row is a legacy organisation and counts as completed, so existing organisations are
 * never sent through the wizard. Only organisations created through the onboarding page start as `in_progress`.
 */
import { z } from "zod"
import { brandingInputSchema } from "@/lib/branding/model"

export const ONBOARDING_STEPS = [
  { key: "welcome", title: "Welcome" },
  { key: "company", title: "Company" },
  { key: "branding", title: "Branding" },
  { key: "modules", title: "Modules" },
  { key: "preferences", title: "Preferences" },
  { key: "team", title: "Team" },
  { key: "review", title: "Review" },
] as const
export type OnboardingStepKey = (typeof ONBOARDING_STEPS)[number]["key"]
export const LAST_STEP = ONBOARDING_STEPS.length - 1

export const BUSINESS_TYPES = ["Recruitment agency", "Staffing and HR services", "HR consulting", "Professional services", "Other"] as const

export const COUNTRIES = [
  { code: "IN", name: "India" },
  { code: "AE", name: "United Arab Emirates" },
  { code: "AU", name: "Australia" },
  { code: "BD", name: "Bangladesh" },
  { code: "CA", name: "Canada" },
  { code: "DE", name: "Germany" },
  { code: "FR", name: "France" },
  { code: "GB", name: "United Kingdom" },
  { code: "ID", name: "Indonesia" },
  { code: "IE", name: "Ireland" },
  { code: "KE", name: "Kenya" },
  { code: "LK", name: "Sri Lanka" },
  { code: "MY", name: "Malaysia" },
  { code: "NG", name: "Nigeria" },
  { code: "NP", name: "Nepal" },
  { code: "NZ", name: "New Zealand" },
  { code: "OM", name: "Oman" },
  { code: "PH", name: "Philippines" },
  { code: "PK", name: "Pakistan" },
  { code: "QA", name: "Qatar" },
  { code: "SA", name: "Saudi Arabia" },
  { code: "SG", name: "Singapore" },
  { code: "US", name: "United States" },
  { code: "ZA", name: "South Africa" },
  { code: "OTHER", name: "Another country" },
] as const
const COUNTRY_CODES = COUNTRIES.map((c) => c.code) as string[]

/** Any IANA zone the runtime knows (the platform list names some zones by their legacy alias, e.g. Asia/Calcutta). */
export function isTimeZone(v: string): boolean {
  if (typeof v !== "string" || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(v)) return false
  try {
    new Intl.DateTimeFormat("en", { timeZone: v })
    return true
  } catch {
    return false
  }
}
/** Zones offered in the picker: the platform list, plus the app's own default and UTC. */
export const timeZoneList = (): string[] =>
  [...new Set(["UTC", "Asia/Kolkata", ...(typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [])])]
    .filter(isTimeZone)
    .sort()

const identity = brandingInputSchema.shape.identity.shape

/** What the company step submits. Strict: an organisation id or any other extra field is rejected. */
export const companyInputSchema = z
  .object({
    companyName: z.string().trim().min(2, "Enter your company name.").pipe(identity.companyName),
    businessType: z.enum(BUSINESS_TYPES, { error: "Choose the type of business." }),
    industry: z.string().trim().max(80, "Industry must be 80 characters or fewer."),
    contactEmail: identity.contactEmail.refine((v) => v !== "", "Enter the company contact email."),
    phone: z
      .string()
      .trim()
      .refine((v) => v === "" || /^\+?[0-9][0-9\s().-]{5,23}$/.test(v), "Enter a valid phone number, for example +91 98765 43210."),
    website: identity.website,
    address: z.string().trim().max(300, "Address must be 300 characters or fewer."),
    country: z.string().refine((v) => COUNTRY_CODES.includes(v), "Choose a country."),
    timeZone: z.string().refine(isTimeZone, "Choose a valid time zone."),
  })
  .strict()
export type CompanyInput = z.output<typeof companyInputSchema>

/**
 * Settings > General: the same details, but an organisation that never had a contact email can save its other details
 * without one (a missing email blocked every other change). One that is there cannot be blanked.
 */
export const companyProfileSchema = (savedEmail: string) =>
  savedEmail ? companyInputSchema : companyInputSchema.extend({ contactEmail: identity.contactEmail })

/** The part of the company step stored in the `company` row (the rest lives in branding identity and the time zone setting). */
export type CompanyProfile = Pick<CompanyInput, "businessType" | "industry" | "phone" | "address" | "country">
export const DEFAULT_COMPANY: CompanyProfile = { businessType: "Recruitment agency", industry: "", phone: "", address: "", country: "IN" }

export function normaliseCompany(raw: unknown): CompanyProfile {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const parsed = companyInputSchema.shape
  const pick = <K extends keyof CompanyProfile>(k: K): CompanyProfile[K] => {
    const v = (parsed[k] as z.ZodType<CompanyProfile[K]>).safeParse(r[k])
    return v.success ? v.data : DEFAULT_COMPANY[k]
  }
  return {
    businessType: pick("businessType"),
    industry: pick("industry"),
    phone: pick("phone"),
    address: pick("address"),
    country: pick("country"),
  }
}

export type OnboardingState =
  | { status: "in_progress"; step: number; startedAt: string }
  | { status: "completed"; completedAt: string | null; completedBy: string | null }

/** Legacy organisations (no row) and anything unreadable count as completed: a damaged row must never trap people in the wizard. */
export const LEGACY_ONBOARDING: OnboardingState = { status: "completed", completedAt: null, completedBy: null }

export function normaliseOnboarding(raw: unknown): OnboardingState {
  if (!raw || typeof raw !== "object") return LEGACY_ONBOARDING
  const r = raw as Record<string, unknown>
  if (r.status === "in_progress") {
    const step = typeof r.step === "number" && Number.isInteger(r.step) ? Math.min(Math.max(r.step, 0), LAST_STEP) : 0
    return { status: "in_progress", step, startedAt: typeof r.startedAt === "string" ? r.startedAt : new Date(0).toISOString() }
  }
  return {
    status: "completed",
    completedAt: typeof r.completedAt === "string" ? r.completedAt : null,
    completedBy: typeof r.completedBy === "string" ? r.completedBy : null,
  }
}

export const stepInputSchema = z.number().int().min(0).max(LAST_STEP)
