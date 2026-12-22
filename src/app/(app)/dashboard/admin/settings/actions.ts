"use server"

import { and, asc, eq, gt, isNotNull, sql } from "drizzle-orm"
import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getDb } from "@/db"
import { requireCurrentOrgId } from "@/db/rls"
import * as s from "@/db/schema"
import { runAction } from "@/lib/api"
import { audit } from "@/lib/audit"
import { DEFAULT_SETTINGS } from "@/lib/config/defaults"
import { isISODate } from "@/lib/dates"
import { LEAD_TYPES, LOOKUP_LISTS, normaliseKey, PLATFORMS, STAGE_CATEGORIES } from "@/lib/domain"
import { RENAME_PENDING, renameOrganisation } from "@/lib/organisation-context"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { PermissionError, requirePermission } from "@/lib/session"
import { getSettings, setSetting } from "@/lib/settings"
import { readCompany, saveCompanyProfile } from "@/lib/onboarding/service"

async function admin(action: string, details: Record<string, unknown>) {
  const me = await requirePermission("settings:manage")
  return async () => {
    await audit({ userId: me.id, userEmail: me.email, action, entity: "settings", details })
    revalidatePath("/dashboard", "layout")
  }
}

const slug = (v: string) =>
  normaliseKey(v)
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 40)

// ───────────────────────────── stages
export async function updateStage(input: {
  id: number
  label: string
  reportLabel: string | null
  dateField: string | null
  isActive: boolean
}) {
  return runAction(async (tx) => {
    const done = await admin("settings.stage_update", input)
    const organisationId = requireCurrentOrgId()
    const label = z.string().trim().min(1).max(60).parse(input.label)
    await tx
      .update(s.stageDefinitions)
      .set({ label, reportLabel: input.reportLabel?.trim() || null, dateField: input.dateField?.trim() || null, isActive: input.isActive })
      .where(and(eq(s.stageDefinitions.id, input.id), eq(s.stageDefinitions.organisationId, organisationId)))
    await done()
    return true
  })
}

export async function addStage(input: { leadType: string; label: string; category: string; afterStageId: number | null }) {
  return runAction(async (tx) => {
    const done = await admin("settings.stage_add", input)
    const leadType = z.enum(LEAD_TYPES).parse(input.leadType)
    const category = z.enum(STAGE_CATEGORIES).parse(input.category)
    const label = z.string().trim().min(1).max(60).parse(input.label)
    const key = slug(label) || `stage_${Date.now()}`
    const [dup] = await tx
      .select()
      .from(s.stageDefinitions)
      .where(and(eq(s.stageDefinitions.leadType, leadType), eq(s.stageDefinitions.key, key)))
    if (dup) throw new PermissionError("A stage with this name already exists.")
    let rank: number | null = null
    if (category === "open" || category === "won") {
      const [after] = input.afterStageId
        ? await tx.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.id, input.afterStageId))
        : []
      const [{ max }] = await tx
        .select({ max: sql<number>`coalesce(max(${s.stageDefinitions.rank}), 0)::int` })
        .from(s.stageDefinitions)
        .where(eq(s.stageDefinitions.leadType, leadType))
      rank = after?.rank ? after.rank + 1 : max + 1
      // Shift later stages down one place. Reports always use the current order.
      await tx
        .update(s.stageDefinitions)
        .set({ rank: sql`${s.stageDefinitions.rank} + 1` })
        .where(and(eq(s.stageDefinitions.leadType, leadType), isNotNull(s.stageDefinitions.rank), gt(s.stageDefinitions.rank, rank - 1)))
    }
    const [{ maxOrder }] = await tx
      .select({ maxOrder: sql<number>`coalesce(max(${s.stageDefinitions.sortOrder}), 0)::int` })
      .from(s.stageDefinitions)
      .where(eq(s.stageDefinitions.leadType, leadType))
    await tx.insert(s.stageDefinitions).values({
      organisationId: requireCurrentOrgId(),
      leadType,
      key,
      label,
      category,
      rank,
      sortOrder: maxOrder + 1,
      reportLabel: rank ? label : null,
    })
    await resortStages(tx, leadType)
    await done()
    return true
  })
}

/** Move a pipeline stage one place up or down (swaps ranks). */
export async function moveStage(input: { id: number; direction: "up" | "down" }) {
  return runAction(async (tx) => {
    const done = await admin("settings.stage_move", input)
    const [st] = await tx.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.id, input.id))
    if (!st?.rank) throw new PermissionError("Only pipeline stages can be moved.")
    const [other] = await tx
      .select()
      .from(s.stageDefinitions)
      .where(
        and(
          eq(s.stageDefinitions.leadType, st.leadType),
          eq(s.stageDefinitions.rank, input.direction === "up" ? st.rank - 1 : st.rank + 1),
        ),
      )
    if (other) {
      await tx.update(s.stageDefinitions).set({ rank: -1 }).where(eq(s.stageDefinitions.id, st.id))
      await tx.update(s.stageDefinitions).set({ rank: st.rank }).where(eq(s.stageDefinitions.id, other.id))
      await tx.update(s.stageDefinitions).set({ rank: other.rank }).where(eq(s.stageDefinitions.id, st.id))
      await resortStages(tx, st.leadType)
    }
    await done()
    return true
  })
}

async function resortStages(tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0], leadType: string) {
  const rows = await tx
    .select()
    .from(s.stageDefinitions)
    .where(eq(s.stageDefinitions.leadType, leadType))
    .orderBy(asc(sql`coalesce(${s.stageDefinitions.rank}, 1000)`), asc(s.stageDefinitions.sortOrder))
  let i = 0
  for (const r of rows) await tx.update(s.stageDefinitions).set({ sortOrder: ++i }).where(eq(s.stageDefinitions.id, r.id))
}

export async function addStageAlias(input: { stageId: number; alias: string }) {
  return runAction(async (tx) => {
    const done = await admin("settings.stage_alias_add", input)
    const organisationId = requireCurrentOrgId()
    const alias = normaliseKey(input.alias)
    if (!alias) throw new PermissionError("Enter the name used in your CRM export.")
    const [st] = await tx.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.id, input.stageId))
    if (!st) throw new PermissionError("Stage not found.")
    if (st.organisationId !== organisationId) throw new PermissionError("Stage not found.")
    await tx
      .insert(s.stageAliases)
      .values({ organisationId, leadType: st.leadType, alias, stageId: st.id })
      .onConflictDoUpdate({
        target: [s.stageAliases.organisationId, s.stageAliases.leadType, s.stageAliases.alias],
        set: { stageId: st.id },
      })
    await done()
    return true
  })
}

export async function deleteStageAlias(id: number) {
  return runAction(async (tx) => {
    const done = await admin("settings.stage_alias_delete", { id })
    const organisationId = requireCurrentOrgId()
    await tx.delete(s.stageAliases).where(and(eq(s.stageAliases.id, id), eq(s.stageAliases.organisationId, organisationId)))
    await done()
    return true
  })
}

// ───────────────────────────── sources
export async function saveSource(input: { id: number | null; name: string; platform: string; isActive: boolean }) {
  return runAction(async (tx) => {
    const done = await admin("settings.source_save", input)
    const organisationId = requireCurrentOrgId()
    const name = z.string().trim().min(1).max(60).parse(input.name)
    const platform = z.enum(PLATFORMS).parse(input.platform)
    if (input.id)
      await tx
        .update(s.leadSources)
        .set({ name, platform, isActive: input.isActive })
        .where(and(eq(s.leadSources.id, input.id), eq(s.leadSources.organisationId, organisationId)))
    else await tx.insert(s.leadSources).values({ name, platform, isActive: true, sortOrder: 100, organisationId })
    await done()
    return true
  })
}

export async function addSourceAlias(input: { sourceId: number; alias: string }) {
  return runAction(async (tx) => {
    const done = await admin("settings.source_alias_add", input)
    const organisationId = requireCurrentOrgId()
    const alias = normaliseKey(input.alias)
    if (!alias) throw new PermissionError("Enter the value used in your CRM export.")
    const [src] = await tx.select().from(s.leadSources).where(eq(s.leadSources.id, input.sourceId))
    if (!src) throw new PermissionError("Source not found.")
    if (src.organisationId !== organisationId) throw new PermissionError("Source not found.")
    await tx
      .insert(s.sourceAliases)
      .values({ organisationId, alias, sourceId: input.sourceId })
      .onConflictDoUpdate({ target: [s.sourceAliases.organisationId, s.sourceAliases.alias], set: { sourceId: input.sourceId } })
    await done()
    return true
  })
}

export async function deleteSourceAlias(id: number) {
  return runAction(async (tx) => {
    const done = await admin("settings.source_alias_delete", { id })
    const organisationId = requireCurrentOrgId()
    await tx.delete(s.sourceAliases).where(and(eq(s.sourceAliases.id, id), eq(s.sourceAliases.organisationId, organisationId)))
    await done()
    return true
  })
}

// ───────────────────────────── lookup lists
export async function addLookup(input: { list: string; value: string }) {
  return runAction(async (tx) => {
    const done = await admin("settings.list_add", input)
    const organisationId = requireCurrentOrgId()
    const list = z.enum(LOOKUP_LISTS).parse(input.list)
    const value = z.string().trim().min(1).max(80).parse(input.value)
    await tx
      .insert(s.lookupValues)
      .values({ list, value, sortOrder: 100, organisationId })
      .onConflictDoUpdate({ target: [s.lookupValues.organisationId, s.lookupValues.list, s.lookupValues.value], set: { isActive: true } })
    await done()
    return true
  })
}

export async function toggleLookup(input: { id: number; isActive: boolean }) {
  return runAction(async (tx) => {
    const done = await admin("settings.list_toggle", input)
    const organisationId = requireCurrentOrgId()
    await tx
      .update(s.lookupValues)
      .set({ isActive: input.isActive })
      .where(and(eq(s.lookupValues.id, input.id), eq(s.lookupValues.organisationId, organisationId)))
    await done()
    return true
  })
}

// ───────────────────────────── reporting settings & currencies
const settingsSchema = z.object({
  weekStartDay: z.coerce.number().int().min(1).max(7),
  fyStartMonth: z.coerce.number().int().min(1).max(12),
  timeZone: z.string().min(3).max(60),
  baseCurrency: z.string().regex(/^[A-Z]{3}$/),
  currencies: z
    .array(z.string().regex(/^[A-Z]{3}$/))
    .min(1)
    .max(20),
  maxUploadMb: z.coerce.number().int().min(1).max(50),
  maxImportRows: z.coerce.number().int().min(100).max(100000),
  overdueIncludesOnHold: z.boolean(),
})

export async function saveReportingSettings(input: z.input<typeof settingsSchema>) {
  return runAction(async () => {
    const me = await requirePermission("settings:manage")
    const v = settingsSchema.parse(input)
    try {
      new Intl.DateTimeFormat("en", { timeZone: v.timeZone })
    } catch {
      throw new PermissionError("Unknown time zone. Use a name such as Asia/Kolkata.")
    }
    if (!v.currencies.includes(v.baseCurrency)) v.currencies.unshift(v.baseCurrency)
    const before = await getSettings()
    for (const k of Object.keys(v) as (keyof typeof v)[]) {
      if (k in DEFAULT_SETTINGS) await setSetting(k, v[k] as never, me.id)
    }
    await audit({ userId: me.id, userEmail: me.email, action: "settings.reporting", entity: "settings", details: { before, after: v } })
    revalidatePath("/dashboard", "layout")
    return true
  })
}

// ───────────────────────────── AI assistant (organisation opt-in)
/**
 * Turns the AI assistant on/off for the signed-in user's organisation
 * (`organisation_settings.ai_enabled`, default off). Owner/admin only: the settings page
 * permission plus `org:settings:manage` in the active organisation, like the licence actions.
 * The organisation comes from the verified membership, never from the input. Upserts so an
 * organisation without a settings row yet still gets the switch saved, and checks the row
 * actually came back — a write refused by row-level security must not report success.
 */
export async function saveAiAssistantEnabled(input: { enabled: boolean }) {
  return runAction(async (tx) => {
    const me = await requirePermission("settings:manage")
    const { membership } = await requireOrganisationPermission("org:settings:manage")
    const enabled = z.boolean().parse(input.enabled)
    const now = new Date()
    const [row] = await tx
      .insert(s.organisationSettings)
      .values({ organisationId: membership.organisationId, aiEnabled: enabled, updatedAt: now })
      .onConflictDoUpdate({
        target: s.organisationSettings.organisationId,
        set: { aiEnabled: enabled, updatedAt: now },
      })
      .returning({ aiEnabled: s.organisationSettings.aiEnabled })
    if (!row || row.aiEnabled !== enabled)
      throw new PermissionError(
        "The AI assistant setting could not be saved. Please try again, and contact your administrator if it keeps happening.",
      )
    await audit(
      {
        userId: me.id,
        userEmail: me.email,
        organisationId: membership.organisationId,
        action: enabled ? "settings.ai_assistant_enabled" : "settings.ai_assistant_disabled",
        entity: "organisation",
        entityId: membership.organisationId,
        details: { aiEnabled: enabled },
      },
      tx,
    )
    revalidatePath("/dashboard", "layout")
    return { aiEnabled: row.aiEnabled }
  })
}

export async function addExchangeRate(input: {
  fromCurrency: string
  rate: number
  effectiveFrom: string
  source: string
  verified: boolean
}) {
  return runAction(async (tx) => {
    const me = await requirePermission("settings:manage")
    const organisationId = requireCurrentOrgId()
    const settings = await getSettings(tx)
    const from = z
      .string()
      .regex(/^[A-Z]{3}$/)
      .parse(input.fromCurrency)
    if (from === settings.baseCurrency) throw new PermissionError("Choose a currency other than the reporting currency.")
    const rate = z.coerce.number().positive().max(1e6).parse(input.rate)
    if (!isISODate(input.effectiveFrom)) throw new PermissionError("Choose the date the rate applies from.")
    if (input.verified && !input.source.trim())
      throw new PermissionError("A verified rate needs a source (for example the bank or RBI reference rate).")
    await tx
      .insert(s.exchangeRates)
      .values({
        organisationId,
        fromCurrency: from,
        toCurrency: settings.baseCurrency,
        rate,
        effectiveFrom: input.effectiveFrom,
        verified: input.verified,
        source: input.source.trim() || null,
        createdBy: me.id,
      })
      .onConflictDoUpdate({
        target: [s.exchangeRates.organisationId, s.exchangeRates.fromCurrency, s.exchangeRates.toCurrency, s.exchangeRates.effectiveFrom],
        set: { rate, verified: input.verified, source: input.source.trim() || null, createdBy: me.id },
      })
    await audit({
      userId: me.id,
      userEmail: me.email,
      action: "settings.fx_add",
      entity: "exchange_rate",
      details: { ...input, to: settings.baseCurrency },
    })
    revalidatePath("/dashboard", "layout")
    return true
  })
}

export async function deleteExchangeRate(id: number) {
  return runAction(async (tx) => {
    const done = await admin("settings.fx_delete", { id })
    const organisationId = requireCurrentOrgId()
    await tx.delete(s.exchangeRates).where(and(eq(s.exchangeRates.id, id), eq(s.exchangeRates.organisationId, organisationId)))
    await done()
    return true
  })
}

export async function deleteMapping(id: number) {
  return runAction(async (tx) => {
    const done = await admin("settings.mapping_delete", { id })
    const organisationId = requireCurrentOrgId()
    await tx.delete(s.importMappings).where(and(eq(s.importMappings.id, id), eq(s.importMappings.organisationId, organisationId)))
    await done()
    return true
  })
}

// ───────────────────────────── invoice issuer (Business Development invoice PDFs)
const issuerText = (max: number) => z.string().trim().max(max)
/** Logos are stored inline as data URLs so the PDF renderer needs no file access; PNG/JPEG only (react-pdf). */
const LOGO_MAX_BYTES = 300 * 1024
const invoiceIssuerSchema = z.object({
  logo: z
    .string()
    .max(Math.ceil((LOGO_MAX_BYTES * 4) / 3) + 40, "The logo must be 300 KB or smaller.")
    .regex(/^$|^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/, "Upload the logo as a PNG or JPEG image."),
  logoWidth: z.coerce.number().int().min(60).max(220),
  name: issuerText(120).min(1, "Enter the business name printed on invoices."),
  address: issuerText(500),
  phone: issuerText(60),
  email: z.union([z.literal(""), z.email().max(160)]),
  website: issuerText(160),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^$|^[0-9]{2}[A-Z0-9]{13}$/, "GSTIN must be 15 characters."),
  pan: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^$|^[A-Z]{5}[0-9]{4}[A-Z]$/, "PAN must look like ABCDE1234F."),
  bankName: issuerText(120),
  accountName: issuerText(120),
  accountNumber: z
    .string()
    .trim()
    .regex(/^$|^[0-9A-Za-z -]{4,40}$/, "Check the account number."),
  ifsc: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^$|^[A-Z]{4}0[A-Z0-9]{6}$/, "IFSC must look like HDFC0001234."),
  branch: issuerText(120),
  upiId: issuerText(80),
  paymentTerms: issuerText(1000),
  notes: issuerText(1000),
})

export async function saveInvoiceIssuer(input: z.input<typeof invoiceIssuerSchema>) {
  return runAction(async () => {
    const me = await requirePermission("settings:manage")
    const v = invoiceIssuerSchema.parse(input)
    const before = (await getSettings()).invoiceIssuer
    await setSetting("invoiceIssuer", v, me.id)
    await audit({
      userId: me.id,
      userEmail: me.email,
      action: "settings.invoice_issuer",
      entity: "settings",
      details: { before, after: v },
    })
    revalidatePath("/dashboard", "layout")
    return true
  })
}

// ───────────────────────────── organisation profile
/**
 * Settings > General > Organisation: name, contact details, address, business type and time zone. Owner/admin only
 * (org:settings:manage). Reuses the onboarding company storage (branding identity + `company` + `timeZone` settings rows), and
 * keeps the organisation's own name (shown in the header and organisation switcher) in step with the company name.
 */
export async function saveOrganisationProfile(input: unknown) {
  return runAction(async (tx) => {
    const me = await requirePermission("settings:manage")
    const { membership } = await requireOrganisationPermission("org:settings:manage")
    const organisationId = membership.organisationId
    const before = await readCompany(tx, organisationId)
    const { company } = await saveCompanyProfile(tx, { organisationId, userId: me.id, input })
    // Only a name the user really changed may stop the save: editing just the industry must not fail because of it.
    const renamed = await renameOrganisation(tx, organisationId, company.companyName)
    if (!renamed && company.companyName !== before.companyName) throw new PermissionError(RENAME_PENDING)
    await audit(
      {
        userId: me.id,
        userEmail: me.email,
        organisationId,
        action: "settings.organisation_profile",
        entity: "organisation",
        entityId: organisationId,
        details: { before, after: company },
      },
      tx,
    )
    revalidatePath("/dashboard", "layout")
    return company
  })
}
