/** Onboarding persistence. Server only. Every function takes the organisation explicitly and runs on the caller's (RLS-scoped) transaction. */
import { and, eq } from "drizzle-orm"
import type { DbOrTx } from "@/db"
import * as s from "@/db/schema"
import { brandingToInput } from "@/lib/branding/model"
import { readBranding, saveBranding } from "@/lib/branding/service"
import { setSetting } from "@/lib/settings"
import {
  companyInputSchema,
  companyProfileSchema,
  isTimeZone,
  LAST_STEP,
  normaliseCompany,
  normaliseOnboarding,
  stepInputSchema,
  DEFAULT_COMPANY,
  type CompanyInput,
  type CompanyProfile,
  type OnboardingState,
} from "./model"
import { inTurn } from "@/lib/in-turn"

/** A rule of the onboarding flow was broken (already complete, not started, steps out of order). Plain-English message. */
export class OnboardingStateError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "OnboardingStateError"
  }
}

async function readRow(db: DbOrTx, organisationId: string, key: string): Promise<unknown> {
  const [row] = await db
    .select({ value: s.settings.value })
    .from(s.settings)
    .where(and(eq(s.settings.organisationId, organisationId), eq(s.settings.key, key)))
  return row?.value
}

/** Progress of one explicit organisation. Under RLS another organisation's row is simply not visible. */
export async function readOnboarding(db: DbOrTx, organisationId: string): Promise<OnboardingState> {
  return normaliseOnboarding(await readRow(db, organisationId, "onboarding"))
}

/** The whole saved company step: profile row + branding identity + time zone. Defaults fill whatever is missing. */
export async function readCompany(db: DbOrTx, organisationId: string, fallbackName = ""): Promise<CompanyInput> {
  const [profile, branding, tz] = await inTurn(
    () => readRow(db, organisationId, "company"),
    () => readBranding(db, organisationId),
    () => readRow(db, organisationId, "timeZone"),
  )
  const p: CompanyProfile = profile ? normaliseCompany(profile) : DEFAULT_COMPANY
  return {
    companyName: branding.identity.companyName || fallbackName,
    contactEmail: branding.identity.contactEmail,
    website: branding.identity.website,
    ...p,
    timeZone: typeof tz === "string" && isTimeZone(tz) ? tz : "Asia/Kolkata",
  }
}

type Who = { organisationId: string; userId: string | null }

/**
 * Marks a brand-new organisation as being set up. Only writes when no progress row exists, so calling it twice, or for an
 * organisation that is already onboarded or legacy, never resets anything.
 */
export async function startOnboarding(db: DbOrTx, p: Who): Promise<boolean> {
  if ((await readRow(db, p.organisationId, "onboarding")) !== undefined) return false
  await setSetting("onboarding", { status: "in_progress", step: 0, startedAt: new Date().toISOString() }, p.userId, db, p.organisationId)
  return true
}

async function requireInProgress(db: DbOrTx, organisationId: string) {
  const state = await readOnboarding(db, organisationId)
  if (state.status !== "in_progress") throw new OnboardingStateError("Setup is already complete.")
  return state
}

async function raiseStep(db: DbOrTx, p: Who, state: Extract<OnboardingState, { status: "in_progress" }>, to: number) {
  if (to > state.step) await setSetting("onboarding", { ...state, step: to }, p.userId, db, p.organisationId)
}

/** Saves company details (reusing the branding identity row for name, email and website) and opens the branding step. */
export async function saveCompanyStep(db: DbOrTx, p: Who & { input: unknown }) {
  const input = companyInputSchema.parse(p.input)
  const state = await requireInProgress(db, p.organisationId)
  const out = await writeCompany(db, p, input)
  await raiseStep(db, p, state, 2)
  return out
}

/**
 * Settings > General > Organisation profile: the same company details as the onboarding company step, editable at any time
 * after setup. Same validation and the same storage (branding identity + `company` + `timeZone` rows); onboarding progress is
 * never touched.
 */
export async function saveCompanyProfile(db: DbOrTx, p: Who & { input: unknown }) {
  const saved = await readBranding(db, p.organisationId)
  return writeCompany(db, p, companyProfileSchema(saved.identity.contactEmail).parse(p.input))
}

async function writeCompany(db: DbOrTx, p: Who, input: CompanyInput) {
  const before = await readBranding(db, p.organisationId)
  const { after: branding } = await saveBranding(db, {
    organisationId: p.organisationId,
    userId: p.userId,
    input: {
      ...brandingToInput(before),
      identity: { ...before.identity, companyName: input.companyName, contactEmail: input.contactEmail, website: input.website },
    },
  })
  const profile: CompanyProfile = {
    businessType: input.businessType,
    industry: input.industry,
    phone: input.phone,
    address: input.address,
    country: input.country,
  }
  await setSetting("company", profile, p.userId, db, p.organisationId)
  await setSetting("timeZone", input.timeZone, p.userId, db, p.organisationId)
  return { company: input, branding }
}

/** Records that the administrator reached a step. Only the next step can be opened: the flow cannot be jumped. */
export async function advanceOnboarding(db: DbOrTx, p: Who & { step: unknown }) {
  const to = stepInputSchema.parse(p.step)
  const state = await requireInProgress(db, p.organisationId)
  if (to > state.step + 1) throw new OnboardingStateError("Finish the earlier steps first.")
  await raiseStep(db, p, state, to)
  return Math.max(state.step, to)
}

/**
 * Completes setup. Refuses unless the required company details are saved and valid, and refuses a second completion, so a
 * half-finished or already finished setup cannot be marked complete.
 */
export async function completeOnboarding(db: DbOrTx, p: Who) {
  const state = await requireInProgress(db, p.organisationId)
  if (state.step < LAST_STEP) throw new OnboardingStateError("Finish all the steps before completing setup.")
  const company = companyInputSchema.safeParse(await readCompany(db, p.organisationId))
  if (!company.success) throw new OnboardingStateError(company.error.issues[0]?.message ?? "Complete the company details first.")
  const done: OnboardingState = { status: "completed", completedAt: new Date().toISOString(), completedBy: p.userId }
  await setSetting("onboarding", done, p.userId, db, p.organisationId)
  return done
}
