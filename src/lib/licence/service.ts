/**
 * Licence persistence and state changes. Server only. Every change is validated against the transition table (model.ts) and written
 * together with its history event; on PostgreSQL the write goes through app_licence_write() (0044), which re-verifies the actor in the
 * database. The organisation always comes from the verified session (organisation actions) or from a platform administrator's explicit
 * choice (platform actions); a token's own organisation claim must equal the caller's organisation.
 */
import "server-only"
import { and, desc, eq } from "drizzle-orm"
import { sql } from "drizzle-orm"
import { databaseKind, type DbOrTx } from "@/db"
import * as s from "@/db/schema"
import {
  canTransition,
  effectiveStatus,
  entitlementsOf,
  licenceTermsSchema,
  LICENCE_STATUSES,
  newLicenceRef,
  type Feature,
  type LicenceStatus,
  type LicenceTerms,
  type TransitionActor,
} from "./model"
import { demoTerms, newDemoRef } from "@/lib/demo/model"
import { hashLicenceToken, termsFromPayload, verifyLicenceToken } from "./token"

export type LicenceRecord = {
  id: string
  organisationId: string
  ref: string
  source: "token" | "platform"
  customerName: string
  edition: LicenceTerms["edition"]
  /** Stored status. Use `status` for decisions: it accounts for the expiry date. */
  storedStatus: LicenceStatus
  status: LicenceStatus
  features: readonly Feature[]
  explicitFeatures: Feature[] | null
  maxUsers: number | null
  explicitMaxUsers: number | null
  issuedAt: Date
  activatedAt: Date | null
  expiresAt: Date | null
  revokedAt: Date | null
  revokedReason: string | null
}

type Row = typeof s.organisationLicences.$inferSelect

export function toRecord(r: Row, now = new Date()): LicenceRecord {
  const edition = r.edition as LicenceTerms["edition"]
  const explicitFeatures = Array.isArray(r.features) ? (r.features as Feature[]) : null
  const ent = entitlementsOf({ edition, features: explicitFeatures, maxUsers: r.maxUsers })
  const stored = (LICENCE_STATUSES as readonly string[]).includes(r.status) ? (r.status as LicenceStatus) : "revoked"
  return {
    id: r.id,
    organisationId: r.organisationId,
    ref: r.licenceRef,
    source: r.source as "token" | "platform",
    customerName: r.customerName,
    edition,
    storedStatus: stored,
    status: effectiveStatus({ status: r.status, expiresAt: r.expiresAt }, now),
    features: ent.features,
    explicitFeatures,
    maxUsers: ent.maxUsers,
    explicitMaxUsers: r.maxUsers,
    issuedAt: r.issuedAt,
    activatedAt: r.activatedAt,
    expiresAt: r.expiresAt,
    revokedAt: r.revokedAt,
    revokedReason: r.revokedReason,
  }
}

/** Under RLS another organisation's licence is simply not visible; the explicit organisation filter is defence in depth. */
export async function readLicence(db: DbOrTx, organisationId: string): Promise<LicenceRecord | null> {
  const [row] = await db.select().from(s.organisationLicences).where(eq(s.organisationLicences.organisationId, organisationId))
  return row ? toRecord(row) : null
}

export type LicenceEventRow = {
  id: string
  action: string
  fromStatus: string | null
  toStatus: string | null
  actorKind: string
  actorUserId: string | null
  detail: unknown
  createdAt: Date
}

/** Newest first, capped (the page says so): history is append-only and can grow. */
export const EVENT_PAGE = 50
export async function readLicenceEvents(db: DbOrTx, organisationId: string): Promise<LicenceEventRow[]> {
  return db
    .select({
      id: s.licenceEvents.id,
      action: s.licenceEvents.action,
      fromStatus: s.licenceEvents.fromStatus,
      toStatus: s.licenceEvents.toStatus,
      actorKind: s.licenceEvents.actorKind,
      actorUserId: s.licenceEvents.actorUserId,
      detail: s.licenceEvents.detail,
      createdAt: s.licenceEvents.createdAt,
    })
    .from(s.licenceEvents)
    .where(eq(s.licenceEvents.organisationId, organisationId))
    .orderBy(desc(s.licenceEvents.createdAt))
    .limit(EVENT_PAGE)
}

export type LicenceActor = { kind: TransitionActor; userId: string }
type NextRow = {
  ref: string
  tokenHash: string | null
  source: "token" | "platform"
  terms: LicenceTerms
  status: LicenceStatus
  issuedAt: Date
  activatedAt: Date | null
  revokedAt: Date | null
  revokedReason: string | null
}

/** Writes one change plus its event atomically. `expected` is the status the caller saw: a concurrent change makes this fail instead of overwriting. */
async function persist(
  db: DbOrTx,
  p: {
    organisationId: string
    actor: LicenceActor
    expected: LicenceStatus | null
    next: NextRow
    event: string
    detail: Record<string, unknown>
  },
): Promise<LicenceRecord> {
  const row = {
    licence_ref: p.next.ref,
    token_hash: p.next.tokenHash,
    source: p.next.source,
    customer_name: p.next.terms.customerName,
    edition: p.next.terms.edition,
    status: p.next.status,
    features: p.next.terms.features,
    max_users: p.next.terms.maxUsers,
    issued_at: p.next.issuedAt.toISOString(),
    activated_at: p.next.activatedAt?.toISOString() ?? null,
    expires_at: p.next.terms.expiresAt?.toISOString() ?? null,
    revoked_at: p.next.revokedAt?.toISOString() ?? null,
    revoked_reason: p.next.revokedReason,
  }
  if (databaseKind() !== "pglite") {
    const res = await db.execute(
      sql`select public.app_licence_write(${p.organisationId}::uuid, ${p.actor.kind}, ${p.expected}, ${JSON.stringify(row)}::jsonb, ${p.event}, ${JSON.stringify(p.detail)}::jsonb) as r`,
    )
    const rows = Array.isArray(res) ? (res as unknown as { r: unknown }[]) : ((res as unknown as { rows?: { r: unknown }[] }).rows ?? [])
    const saved = await readLicenceById(db, p.organisationId)
    if (!rows[0] || !saved) throw new Error("The licence could not be saved.")
    return saved
  }
  // Local single-connection database: same rules, written directly (no verified database identity exists there).
  const [cur] = await db.select().from(s.organisationLicences).where(eq(s.organisationLicences.organisationId, p.organisationId))
  if ((cur?.status ?? null) !== p.expected) throw new LicenceConflictError()
  const values = {
    organisationId: p.organisationId,
    licenceRef: p.next.ref,
    tokenHash: p.next.tokenHash,
    source: p.next.source,
    customerName: p.next.terms.customerName,
    edition: p.next.terms.edition,
    status: p.next.status,
    features: p.next.terms.features,
    maxUsers: p.next.terms.maxUsers,
    issuedAt: p.next.issuedAt,
    activatedAt: p.next.activatedAt,
    expiresAt: p.next.terms.expiresAt,
    revokedAt: p.next.revokedAt,
    revokedReason: p.next.revokedReason,
    updatedAt: new Date(),
  }
  const [saved] = cur
    ? await db.update(s.organisationLicences).set(values).where(eq(s.organisationLicences.id, cur.id)).returning()
    : await db
        .insert(s.organisationLicences)
        .values({ ...values, createdBy: p.actor.userId })
        .returning()
  if (!saved) throw new Error("Licence write returned no row.")
  await db.insert(s.licenceEvents).values({
    organisationId: p.organisationId,
    licenceId: saved.id,
    action: p.event,
    fromStatus: cur?.status ?? null,
    toStatus: saved.status,
    actorUserId: p.actor.userId,
    actorKind: p.actor.kind,
    detail: p.detail,
  })
  return toRecord(saved)
}

async function readLicenceById(db: DbOrTx, organisationId: string) {
  return readLicence(db, organisationId)
}

export class LicenceConflictError extends Error {
  constructor() {
    super("The licence changed while you were working. Reload and try again.")
    this.name = "LicenceConflictError"
  }
}

export type LicenceResult<T = LicenceRecord> =
  | { ok: true; licence: T }
  | {
      ok: false
      code:
        | "invalid"
        | "wrong_organisation"
        | "expired"
        | "replayed"
        | "blocked"
        | "forbidden"
        | "exists"
        | "missing"
        | "conflict"
        | "no_key"
      message: string
    }
const fail = (code: Extract<LicenceResult, { ok: false }>["code"], message: string): LicenceResult<never> => ({ ok: false, code, message })

const isUniqueViolation = (e: unknown) => {
  const x = e as { code?: string; cause?: { code?: string } }
  return x?.code === "23505" || x?.cause?.code === "23505"
}

/**
 * Activates a signed licence token for the caller's organisation. The messages are deliberately generic: they never say whether a token was
 * forged, belongs to someone else or was already used, so the form cannot be used to probe licences.
 */
export async function activateLicenceToken(
  db: DbOrTx,
  p: { organisationId: string; userId: string; token: string; publicKey: string | undefined; now?: Date },
): Promise<LicenceResult> {
  const now = p.now ?? new Date()
  if (!p.publicKey) return fail("no_key", "Licence activation is not configured on this server. Contact support.")
  const verified = verifyLicenceToken(p.token, p.publicKey)
  if (!verified.ok) return fail("invalid", "This licence key is not valid.")
  const payload = verified.payload
  if (payload.org !== p.organisationId) return fail("wrong_organisation", "This licence key is not valid for this organisation.")
  if (payload.expiresAt && payload.expiresAt * 1000 <= now.getTime()) return fail("expired", "This licence has expired.")
  const terms = licenceTermsSchema.safeParse(termsFromPayload(payload))
  if (!terms.success) return fail("invalid", "This licence key is not valid.")
  const tokenHash = hashLicenceToken(p.token)
  const cur = await readLicence(db, p.organisationId)
  if (cur) {
    if (cur.ref === payload.ref && cur.storedStatus === "active") return { ok: true, licence: cur } // already active: idempotent
    if (cur.storedStatus === "suspended" || cur.storedStatus === "revoked")
      return fail("blocked", "This licence is suspended or revoked. Contact support to restore it.")
  }
  try {
    const licence = await persist(db, {
      organisationId: p.organisationId,
      actor: { kind: "organisation", userId: p.userId },
      expected: cur?.storedStatus ?? null,
      next: {
        ref: payload.ref,
        tokenHash,
        source: "token",
        terms: terms.data,
        status: "active",
        issuedAt: new Date(payload.issuedAt * 1000),
        activatedAt: now,
        revokedAt: null,
        revokedReason: null,
      },
      event: "activated",
      detail: { ref: payload.ref, edition: payload.edition, source: "token", previousRef: cur?.ref ?? null },
    })
    return { ok: true, licence }
  } catch (e) {
    if (isUniqueViolation(e)) return fail("replayed", "This licence key has already been used.")
    if (e instanceof LicenceConflictError) return fail("conflict", e.message)
    throw e
  }
}

/**
 * Gives a brand-new demo workspace its time-limited demo licence. Callers must have verified that the user is a demo account
 * (src/lib/demo/service.ts) and own the organisation; the database function re-checks that they own/administer it. Only ever creates:
 * an organisation that already has a licence of any kind is left untouched, so this can never replace or extend a customer licence.
 */
export async function grantDemoLicence(
  db: DbOrTx,
  p: { organisationId: string; userId: string; customerName: string; now?: Date },
): Promise<LicenceResult> {
  const now = p.now ?? new Date()
  if (await readLicence(db, p.organisationId)) return fail("exists", "This organisation already has a licence.")
  const terms = licenceTermsSchema.parse(demoTerms(p.customerName, now))
  try {
    const licence = await persist(db, {
      organisationId: p.organisationId,
      actor: { kind: "organisation", userId: p.userId },
      expected: null,
      next: {
        ref: newDemoRef(),
        tokenHash: null,
        source: "platform",
        terms,
        status: "active",
        issuedAt: now,
        activatedAt: now,
        revokedAt: null,
        revokedReason: null,
      },
      event: "activated",
      detail: { demo: true, edition: terms.edition, maxUsers: terms.maxUsers, expiresAt: terms.expiresAt?.toISOString() ?? null },
    })
    return { ok: true, licence }
  } catch (e) {
    if (e instanceof LicenceConflictError) return fail("conflict", e.message)
    throw e
  }
}

/** Platform administrator: issue a licence record for an organisation (pending until activated). One licence per organisation. */
export async function platformCreateLicence(
  db: DbOrTx,
  p: { adminUserId: string; organisationId: string; terms: unknown; now?: Date },
): Promise<LicenceResult> {
  const terms = licenceTermsSchema.parse(p.terms)
  if (await readLicence(db, p.organisationId))
    return fail("exists", "This organisation already has a licence. Edit it, or revoke it first.")
  try {
    const now = p.now ?? new Date()
    const licence = await persist(db, {
      organisationId: p.organisationId,
      actor: { kind: "platform", userId: p.adminUserId },
      expected: null,
      next: {
        ref: newLicenceRef(),
        tokenHash: null,
        source: "platform",
        terms,
        status: "pending",
        issuedAt: now,
        activatedAt: null,
        revokedAt: null,
        revokedReason: null,
      },
      event: "created",
      detail: {
        edition: terms.edition,
        features: terms.features,
        maxUsers: terms.maxUsers,
        expiresAt: terms.expiresAt?.toISOString() ?? null,
      },
    })
    return { ok: true, licence }
  } catch (e) {
    if (e instanceof LicenceConflictError) return fail("conflict", e.message)
    throw e
  }
}

/** Platform administrator: change edition, features, user limit or expiry (an upgrade, a downgrade, a renewal date). The status is unchanged. */
export async function platformUpdateTerms(
  db: DbOrTx,
  p: { adminUserId: string; organisationId: string; terms: unknown },
): Promise<LicenceResult> {
  const terms = licenceTermsSchema.parse(p.terms)
  const cur = await readLicence(db, p.organisationId)
  if (!cur) return fail("missing", "This organisation has no licence.")
  if (cur.storedStatus === "revoked") return fail("blocked", "A revoked licence cannot be edited. Reissue it first.")
  try {
    const licence = await persist(db, {
      organisationId: p.organisationId,
      actor: { kind: "platform", userId: p.adminUserId },
      expected: cur.storedStatus,
      next: {
        ref: cur.ref,
        tokenHash: null,
        source: cur.source,
        terms,
        status: cur.storedStatus,
        issuedAt: cur.issuedAt,
        activatedAt: cur.activatedAt,
        revokedAt: cur.revokedAt,
        revokedReason: cur.revokedReason,
      },
      event: "terms_changed",
      detail: {
        from: {
          edition: cur.edition,
          features: cur.explicitFeatures,
          maxUsers: cur.explicitMaxUsers,
          expiresAt: cur.expiresAt?.toISOString() ?? null,
        },
        to: {
          edition: terms.edition,
          features: terms.features,
          maxUsers: terms.maxUsers,
          expiresAt: terms.expiresAt?.toISOString() ?? null,
        },
      },
    })
    return { ok: true, licence }
  } catch (e) {
    if (e instanceof LicenceConflictError) return fail("conflict", e.message)
    throw e
  }
}

const EVENT_FOR: Record<LicenceStatus, string> = {
  pending: "reissued",
  active: "activated",
  suspended: "suspended",
  expired: "expired",
  revoked: "revoked",
  deactivated: "deactivated",
}

/**
 * Changes the status through the permitted transitions only. A platform administrator may do all of them; an organisation administrator may
 * only deactivate its own active licence (activation by an organisation goes through a verified token). Renewing an expired licence needs a
 * new expiry in the future (or none), so an expired licence can never be switched back to active by accident.
 */
export async function changeLicenceStatus(
  db: DbOrTx,
  p: { actor: LicenceActor; organisationId: string; to: LicenceStatus; reason?: string | null; renewUntil?: Date | null; now?: Date },
): Promise<LicenceResult> {
  const now = p.now ?? new Date()
  const cur = await readLicence(db, p.organisationId)
  if (!cur) return fail("missing", "This organisation has no licence.")
  // Decide from the STORED status, but treat a lapsed active licence as expired so a platform reinstate cannot skip the renewal rule.
  const from: LicenceStatus = cur.status === "expired" ? "expired" : cur.storedStatus
  if (!canTransition(from, p.to, p.actor.kind)) return fail("forbidden", `A ${from} licence cannot be changed to ${p.to}.`)
  let expiresAt = cur.expiresAt
  if (from === "expired" && p.to === "active") {
    if (p.renewUntil !== undefined) expiresAt = p.renewUntil
    if (expiresAt && expiresAt.getTime() <= now.getTime())
      return fail("expired", "Set a new expiry date in the future (or none) to renew an expired licence.")
  }
  const terms: LicenceTerms = {
    customerName: cur.customerName,
    edition: cur.edition,
    features: cur.explicitFeatures,
    maxUsers: cur.explicitMaxUsers,
    expiresAt,
  }
  try {
    const licence = await persist(db, {
      organisationId: p.organisationId,
      actor: p.actor,
      expected: cur.storedStatus,
      next: {
        ref: cur.ref,
        tokenHash: null,
        source: cur.source,
        terms,
        status: p.to,
        issuedAt: cur.issuedAt,
        activatedAt: p.to === "active" ? (cur.activatedAt ?? now) : cur.activatedAt,
        revokedAt: p.to === "revoked" ? now : p.to === "pending" ? null : cur.revokedAt,
        revokedReason: p.to === "revoked" ? p.reason?.trim().slice(0, 300) || null : p.to === "pending" ? null : cur.revokedReason,
      },
      event: p.to === "active" && from !== "pending" ? "reinstated" : EVENT_FOR[p.to],
      detail: { ref: cur.ref, from, to: p.to, reason: p.reason?.trim().slice(0, 300) || null, expiresAt: expiresAt?.toISOString() ?? null },
    })
    return { ok: true, licence }
  } catch (e) {
    if (e instanceof LicenceConflictError) return fail("conflict", e.message)
    throw e
  }
}

export type PlatformLicenceRow = {
  organisationId: string
  organisationName: string
  organisationSlug: string
  ref: string
  customerName: string
  edition: string
  status: LicenceStatus
  storedStatus: string
  source: string
  expiresAt: Date | null
  activatedAt: Date | null
  maxUsers: number | null
  explicitFeatures: Feature[] | null
  explicitMaxUsers: number | null
}

/** Every organisation's licence (platform administrators only: the caller must already have passed requirePlatformAdmin). */
export async function listPlatformLicences(
  db: DbOrTx,
  runPlatformQuery?: (q: ReturnType<typeof sql>) => Promise<Record<string, unknown>[]>,
): Promise<PlatformLicenceRow[]> {
  if (databaseKind() === "pglite" || !runPlatformQuery) {
    const rows = await db
      .select({ l: s.organisationLicences, name: s.organisations.name, slug: s.organisations.slug })
      .from(s.organisationLicences)
      .innerJoin(s.organisations, and(eq(s.organisations.id, s.organisationLicences.organisationId)))
      .orderBy(desc(s.organisationLicences.createdAt))
    return rows.map(({ l, name, slug }) => {
      const r = toRecord(l)
      return {
        organisationId: l.organisationId,
        organisationName: name,
        organisationSlug: slug,
        ref: r.ref,
        customerName: r.customerName,
        edition: r.edition,
        status: r.status,
        storedStatus: r.storedStatus,
        source: r.source,
        expiresAt: r.expiresAt,
        activatedAt: r.activatedAt,
        maxUsers: r.maxUsers,
        explicitFeatures: r.explicitFeatures,
        explicitMaxUsers: r.explicitMaxUsers,
      }
    })
  }
  const raw = await runPlatformQuery(sql`select * from public.app_platform_list_licences() as r`)
  return raw.map((x) => {
    const j = (x.app_platform_list_licences ?? x.r ?? x) as Record<string, unknown>
    const stored = String(j.status)
    const expiresAt = j.expires_at ? new Date(String(j.expires_at)) : null
    return {
      organisationId: String(j.organisation_id),
      organisationName: String(j.organisation_name),
      organisationSlug: String(j.organisation_slug),
      ref: String(j.licence_ref),
      customerName: String(j.customer_name),
      edition: String(j.edition),
      status: effectiveStatus({ status: stored, expiresAt }),
      storedStatus: stored,
      source: String(j.source),
      expiresAt,
      activatedAt: j.activated_at ? new Date(String(j.activated_at)) : null,
      maxUsers: j.max_users == null ? null : Number(j.max_users),
      explicitFeatures: Array.isArray(j.features) ? (j.features as Feature[]) : null,
      explicitMaxUsers: j.max_users == null ? null : Number(j.max_users),
    }
  })
}
