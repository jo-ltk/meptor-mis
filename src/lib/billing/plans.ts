/**
 * Subscription plan management service.
 *
 * Handles platform-global subscription plans (Free, Basic, Professional, Enterprise).
 * Plans are managed by platform administrators only.
 */
import "server-only"
import { eq, and } from "drizzle-orm"
import { getDb } from "@/db"
import { subscriptionPlans } from "@/db/schema"
import { requirePlatformAdmin } from "@/lib/platform-admin"
import { z } from "zod"

const planFeaturesSchema = z.record(z.string().max(64), z.union([z.boolean(), z.number().finite()])).refine((f) => Object.keys(f).length <= 32, "Too many plan features")
const createPlanSchema = z.object({
  code: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1).max(120),
  description: z.string().max(500).optional(),
  interval: z.enum(["monthly", "yearly"]),
  currency: z.string().trim().length(3),
  priceMinor: z.number().int().min(0).max(100_000_000),
  trialDays: z.number().int().min(0).max(365).optional(),
  features: planFeaturesSchema,
})
const updatePlanSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(500).optional(),
  priceMinor: z.number().int().min(0).max(100_000_000).optional(),
  trialDays: z.number().int().min(0).max(365).optional(),
  features: planFeaturesSchema.optional(),
  status: z.enum(["active", "inactive"]).optional(),
})

export interface PlanFeature {
  enabled: boolean
  limit?: number
}

export interface PlanFeatures {
  maxUsers?: number
  maxCandidates?: number
  maxActiveJobs?: number
  maxStorageGb?: number
  aiEnabled?: boolean
  reportExportEnabled?: boolean
  integrationsEnabled?: boolean
  [key: string]: boolean | number | undefined
}

export interface CreatePlanInput {
  code: string
  name: string
  description?: string
  interval: "monthly" | "yearly"
  currency: string
  priceMinor: number
  trialDays?: number
  features: PlanFeatures
}

export interface UpdatePlanInput {
  name?: string
  description?: string
  priceMinor?: number
  trialDays?: number
  features?: PlanFeatures
  status?: "active" | "inactive"
}

export interface PlanOutput {
  id: string
  code: string
  name: string
  description: string | null
  interval: string
  currency: string
  priceMinor: number
  trialDays: number | null
  features: PlanFeatures
  status: string
  version: number
  createdAt: Date
  updatedAt: Date
}

/**
 * List all active subscription plans.
 * Public endpoint for plan comparison.
 */
export async function listActivePlans(): Promise<PlanOutput[]> {
  const rows = await getDb()
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.status, "active"))
    .orderBy(subscriptionPlans.priceMinor)

  return rows.map(parsePlanRow)
}

/**
 * Get a single plan by code.
 */
export async function getPlanByCode(code: string): Promise<PlanOutput | null> {
  const row = await getDb()
    .select()
    .from(subscriptionPlans)
    .where(and(eq(subscriptionPlans.code, code), eq(subscriptionPlans.status, "active")))
    .limit(1)

  if (!row[0]) return null
  return parsePlanRow(row[0])
}

/**
 * Create a new subscription plan.
 * Platform admin only.
 */
export async function createPlan(rawInput: CreatePlanInput): Promise<PlanOutput> {
  await requirePlatformAdmin()
  const input = createPlanSchema.parse(rawInput)

  const featuresJson = JSON.stringify(input.features)

  const [created] = await getDb()
    .insert(subscriptionPlans)
    .values({
      code: input.code,
      name: input.name,
      description: input.description,
      interval: input.interval,
      currency: input.currency,
      priceMinor: input.priceMinor,
      trialDays: input.trialDays,
      featuresJson,
      status: "active",
      version: 1,
    })
    .returning()

  if (!created) throw new Error("Plan insert returned no row.")
  return parsePlanRow(created)
}

/**
 * Update an existing plan.
 * Platform admin only.
 *
 * IMPORTANT: Updating a plan creates a new version.
 * Existing subscriptions continue on their locked version.
 */
export async function updatePlan(code: string, rawInput: UpdatePlanInput): Promise<PlanOutput> {
  await requirePlatformAdmin()
  const input = updatePlanSchema.parse(rawInput)

  const current = await getDb()
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, code))
    .orderBy(subscriptionPlans.version)
    .limit(1)

  if (!current[0]) {
    throw new Error("Plan not found")
  }

  const featuresJson = input.features ? JSON.stringify(input.features) : current[0].featuresJson

  const [updated] = await getDb()
    .insert(subscriptionPlans)
    .values({
      code: current[0].code,
      name: input.name ?? current[0].name,
      description: input.description ?? current[0].description,
      interval: current[0].interval,
      currency: current[0].currency,
      priceMinor: input.priceMinor !== undefined ? input.priceMinor : Number(current[0].priceMinor),
      trialDays: input.trialDays !== undefined ? input.trialDays : current[0].trialDays,
      featuresJson,
      status: input.status ?? current[0].status,
      version: current[0].version + 1,
    })
    .returning()

  if (!updated) throw new Error("Plan update returned no row.")
  return parsePlanRow(updated)
}

/**
 * Deactivate a plan (soft delete).
 * Platform admin only.
 *
 * Existing subscriptions remain active.
 * New subscriptions cannot be created.
 */
export async function deactivatePlan(code: string): Promise<void> {
  await requirePlatformAdmin()

  await getDb().update(subscriptionPlans).set({ status: "inactive", updatedAt: new Date() }).where(eq(subscriptionPlans.code, code))
}

/**
 * Parse a plan row from the database.
 */
function parsePlanRow(row: typeof subscriptionPlans.$inferSelect): PlanOutput {
  let features: PlanFeatures = {}
  try {
    features = JSON.parse(row.featuresJson) as PlanFeatures
  } catch {
    // If parsing fails, use empty features
  }

  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    interval: row.interval,
    currency: row.currency,
    priceMinor: row.priceMinor,
    trialDays: row.trialDays,
    features,
    status: row.status,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}
