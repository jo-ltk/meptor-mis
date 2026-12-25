/**
 * Licence model: editions, features, statuses and the exact state transitions. Pure (no server imports) so the licence page, the platform
 * administration page, the enforcement layer and the tests share one definition.
 *
 * Architecture (see docs/LICENSING.md): ONE licence system. A licence belongs to exactly one organisation and is stored in
 * `organisation_licences`. It enters that table by one of two intake paths that produce the same row and the same enforcement:
 *   - "token": a customer activates a vendor-signed licence token (Ed25519, verified offline with a public key; customer-owned deployments);
 *   - "platform": a platform administrator grants/edits it directly (vendor-hosted deployments).
 * Licence entitlements, module switches (Phase 2) and permissions (Phase 4) stay three separate checks.
 */
import { z } from "zod"
import { MODULE_IDS, type ModuleId } from "@/lib/modules/registry"

export const EDITIONS = ["starter", "professional", "enterprise"] as const
export type Edition = (typeof EDITIONS)[number]

/** A licensed capability. Modules reuse the Phase 2 ids; the others are the other places the app actually enforces a licence. */
export const FEATURES = [...MODULE_IDS, "dashboard-customization"] as const
export type Feature = (typeof FEATURES)[number]
export const isModuleFeature = (f: Feature): f is ModuleId => (MODULE_IDS as readonly string[]).includes(f)

export const FEATURE_LABEL: Record<Feature, string> = {
  recruitment: "Recruitment",
  "hr-services": "HR Services",
  "business-development": "Business Development",
  "dashboard-customization": "Dashboard customisation",
}

export type EditionDefinition = { id: Edition; name: string; description: string; features: readonly Feature[]; maxUsers: number | null }

/** Edition boundaries follow what the product already separates: the three modules, personal dashboards and team size. */
export const EDITION_DEFINITIONS: Record<Edition, EditionDefinition> = {
  starter: {
    id: "starter",
    name: "Starter",
    description: "Recruitment and HR Services for a small team.",
    features: ["recruitment", "hr-services"],
    maxUsers: 5,
  },
  professional: {
    id: "professional",
    name: "Professional",
    description: "Adds Business Development and dashboard customisation.",
    features: ["recruitment", "hr-services", "business-development", "dashboard-customization"],
    maxUsers: 25,
  },
  enterprise: {
    id: "enterprise",
    name: "Enterprise",
    description: "Everything, with no user limit.",
    features: [...FEATURES],
    maxUsers: null,
  },
}

/* ---------------------------------- status ---------------------------------- */

export const LICENCE_STATUSES = ["pending", "active", "suspended", "expired", "revoked", "deactivated"] as const
export type LicenceStatus = (typeof LICENCE_STATUSES)[number]
export const LICENCE_STATUS_LABEL: Record<LicenceStatus, string> = {
  pending: "Pending activation",
  active: "Active",
  suspended: "Suspended",
  expired: "Expired",
  revoked: "Revoked",
  deactivated: "Deactivated",
}

/**
 * Permitted transitions (the only ones; anything else is refused):
 *  pending     → active (activate) | revoked
 *  active      → suspended | deactivated | revoked | expired (recorded when the expiry date passes)
 *  suspended   → active (reinstate) | deactivated | revoked
 *  expired     → active (renewal: only with a new future expiry or none) | revoked
 *  deactivated → active (re-activate) | revoked
 *  revoked     → pending (administrative "reissue" by a platform administrator only; it must be activated again)
 */
const TRANSITIONS: Record<LicenceStatus, readonly LicenceStatus[]> = {
  pending: ["active", "revoked"],
  active: ["suspended", "deactivated", "revoked", "expired"],
  suspended: ["active", "deactivated", "revoked"],
  expired: ["active", "revoked"],
  deactivated: ["active", "revoked"],
  revoked: ["pending"],
}

export type TransitionActor = "platform" | "organisation"

export function canTransition(from: LicenceStatus, to: LicenceStatus, actor: TransitionActor): boolean {
  if (!TRANSITIONS[from].includes(to)) return false
  // An organisation administrator may only activate (a verified token) a pending, expired or deactivated licence, or deactivate its own active one.
  // Suspension, revocation and reinstatement are the product administrator's: a suspended or revoked licence cannot be bypassed by pasting another token.
  if (actor === "organisation")
    return (
      (to === "active" && (from === "pending" || from === "expired" || from === "deactivated")) ||
      (to === "deactivated" && from === "active")
    )
  return true
}

/** The status that counts: a stored "active" licence whose expiry date has passed is expired, whatever the row says. */
export function effectiveStatus(l: { status: string; expiresAt: Date | null }, now = new Date()): LicenceStatus {
  const s = (LICENCE_STATUSES as readonly string[]).includes(l.status) ? (l.status as LicenceStatus) : "revoked" // unknown value: fail safe
  return s === "active" && l.expiresAt && l.expiresAt.getTime() <= now.getTime() ? "expired" : s
}

/* ---------------------------------- policy ---------------------------------- */

/**
 * What a licence state means for access (applies only when enforcement is on; see enforcement.ts):
 *  active   → the licensed features, for reading and writing.
 *  anything else (pending, suspended, expired, revoked, deactivated, or no licence) → READ-ONLY: every page and all existing data stay
 *             visible and exportable, the licence page stays available to administrators, but changes to business records, imports,
 *             and team growth are refused. Nothing is deleted or altered.
 */
export function isWritable(status: LicenceStatus | "none"): boolean {
  return status === "active"
}

/** Permissions that change business data: refused while the licence is not active (reads and exports are unaffected). */
export const LICENCE_WRITE_PERMISSIONS = [
  "leads:edit",
  "imports:manage",
  "targets:manage",
  "mappings:manage",
  "bd:manage",
  "bd:assigned:write",
  "bd:finance",
  "bd:reopen",
  "bd:settings",
  "records:archive",
] as const

/* ---------------------------------- records ---------------------------------- */

const featureSchema = z.enum(FEATURES as unknown as [Feature, ...Feature[]])

/** What an administrator or a verified token may set. Features null = the edition's own list. */
export const licenceTermsSchema = z
  .object({
    customerName: z.string().trim().min(2, "Enter the customer name.").max(120),
    edition: z.enum(EDITIONS),
    features: z.array(featureSchema).max(FEATURES.length).nullable(),
    maxUsers: z.number().int().min(1).max(100_000).nullable(),
    expiresAt: z.date().nullable(),
  })
  .strict()
  .refine((t) => !t.features || new Set(t.features).size === t.features.length, {
    message: "A feature is listed twice.",
    path: ["features"],
  })
export type LicenceTerms = z.infer<typeof licenceTermsSchema>

export type LicenceEntitlements = { features: readonly Feature[]; maxUsers: number | null }

/** Explicit features/limit on the licence win; otherwise the edition's. */
export function entitlementsOf(l: Pick<LicenceTerms, "edition" | "features" | "maxUsers">): LicenceEntitlements {
  const ed = EDITION_DEFINITIONS[l.edition]
  return { features: l.features ?? ed.features, maxUsers: l.maxUsers === null ? ed.maxUsers : l.maxUsers }
}

/** A licence bought as a plan (migration 0067). Only the payment webhook issues this reference. */
export const isPlanLicence = (l: { ref: string }) => l.ref.startsWith("PLAN-")

/** Human-readable reference shown to people instead of any secret, e.g. MEP-7F3K-92QD-XC4A. */
export function newLicenceRef(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
  const bytes = random(12)
  const chars = Array.from(bytes, (b) => alphabet[b % alphabet.length])
  return `MEP-${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 12).join("")}`
}
