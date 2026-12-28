import "server-only"
import { cache } from "react"
import { and, eq, sql } from "drizzle-orm"
import { rowsOf } from "@/db/rows"
import { firstAnswer, getAuthDb, getDb, type Transactions, type Tx } from "@/db"
import { organisationDefaultsPayload } from "@/db/bootstrap"
import { withUserContext } from "@/db/rls"
import { leadSources, organisationMembers, organisations, organisationSettings, session, settings, stageDefinitions } from "@/db/schema"
import { DEFAULT_SETTINGS } from "@/lib/config/defaults"
import { requestMemo, requestMemoDelete, requestMemoSeed, requestScope } from "@/lib/request-memo"
import { orgRenderContext } from "@/lib/org-render-context"
import { isTransientDbError, withTransientDbRetry } from "@/lib/db-retry"
import { MEPTOR_ADMIN_EMAIL } from "@/lib/reserved-emails"
import { answerLimit } from "@/lib/save-deadline"

export class OrganisationAccessError extends Error {
  constructor(message = "You do not have access to this organisation.") {
    super(message)
    this.name = "OrganisationAccessError"
  }
}

export type ValidatedMembership = {
  organisationId: string
  slug: string
  name: string
  role: string
  isDefault: boolean
}

/**
 * Validates that `userId` has a membership in `organisationId` and that the
 * organisation is currently active. Throws `OrganisationAccessError` otherwise.
 */
async function queryUserOrg(userId: string, orgId: string | null): Promise<ValidatedMembership | null> {
  const res = await withTransientDbRetry(
    () =>
      firstAnswer(
        "app",
        () =>
          getDb().execute(
            sql`SELECT organisation_id, slug, name, role, is_default FROM public.app_resolve_user_org(${userId}, ${orgId}::uuid)`,
          ),
        answerLimit(),
      ),
    "resolve-user-org",
  )
  type OrgRow = {
    organisation_id: string
    slug: string
    name: string
    role: string
    is_default: boolean
  }
  const rows = rowsOf<OrgRow>(res)
  const row = rows[0]
  if (!row) return null
  return {
    organisationId: row.organisation_id,
    slug: row.slug,
    name: row.name,
    role: row.role,
    isDefault: row.is_default,
  }
}

export async function validateOrganisationMembership(userId: string, organisationId: string): Promise<ValidatedMembership> {
  if (!userId?.trim() || !organisationId?.trim()) {
    throw new OrganisationAccessError("A valid user and organisation are required.")
  }

  const match = await queryUserOrg(userId, organisationId)
  if (!match) {
    throw new OrganisationAccessError()
  }
  return match
}

/**
 * Resolves the active organisation for a user:
 * 1. If `sessionActiveOrgId` is provided and valid, returns it.
 * 2. Otherwise falls back to the user's default active membership (or first active membership).
 * Returns `null` if the user has no active organisation memberships.
 */
export async function resolveActiveOrganisation(userId: string, sessionActiveOrgId?: string | null): Promise<ValidatedMembership | null> {
  if (!userId?.trim()) return null

  if (sessionActiveOrgId) {
    try {
      return await validateOrganisationMembership(userId, sessionActiveOrgId)
    } catch (error) {
      // Fall through to default membership if the stored org is no longer valid/active. A lost connection says nothing about that:
      // falling through then showed (and saved into) the person's default organisation instead of the one they had chosen.
      if (isTransientDbError(error)) throw error
    }
  }

  return queryUserOrg(userId, null)
}

/**
 * resolveActiveOrganisation memoised for one server render (React cache): the layout, requirePage, reportContext and the page
 * share one membership lookup instead of each running it. Never shared across requests. Use only while rendering pages; server
 * actions and route handlers keep calling resolveActiveOrganisation so a membership change in the same request is seen.
 */
export const resolveActiveOrganisationForRender = cache((userId: string, sessionActiveOrgId?: string | null) =>
  resolveActiveOrganisationMemo(userId, sessionActiveOrgId),
)

/**
 * resolveActiveOrganisation shared by every lookup of one read-only page request, across its render passes (request-memo.ts).
 * In server actions and mutating routes there is no request id, so this is exactly resolveActiveOrganisation.
 */
export function resolveActiveOrganisationMemo(userId: string, sessionActiveOrgId?: string | null): Promise<ValidatedMembership | null> {
  return requestMemo("active-organisation", [userId, sessionActiveOrgId ?? ""], async () => {
    const membership = await resolveActiveOrganisation(userId, sessionActiveOrgId)
    if (!membership) {
      // Never cache a negative: repair (ensureUserOrganisation) may create the membership later in
      // this same request, and every later lookup must see it instead of a stale "No organisation".
      await requestMemoDelete("active-organisation", [userId, sessionActiveOrgId ?? ""])
      return null
    }
    // Validating the resolved organisation directly returns this same membership, so later lookups keyed by it reuse it.
    if (membership.organisationId !== sessionActiveOrgId)
      await requestMemoSeed("active-organisation", [userId, membership.organisationId], membership)
    return membership
  })
}

/**
 * Securely switches the active organisation on a server-side session after
 * validating membership in `organisation_members`. Never trusts client-supplied
 * organisation IDs without database verification.
 */
export async function switchActiveOrganisation(
  sessionId: string,
  userId: string,
  targetOrganisationId: string,
): Promise<ValidatedMembership> {
  if (!sessionId?.trim()) {
    throw new OrganisationAccessError("A valid session is required.")
  }
  const membership = await validateOrganisationMembership(userId, targetOrganisationId)
  // The session table is owned by Better Auth and has no policy for the runtime role; update it through the auth role.
  await getAuthDb()
    .update(session)
    .set({ activeOrganisationId: membership.organisationId, updatedAt: new Date() })
    .where(and(eq(session.id, sessionId), eq(session.userId, userId)))
  return membership
}

/**
 * Validates `userId` membership in `organisationId` and then executes `fn`
 * inside `withUserContext(userId, organisationId, fn)` so the signed
 * `app.identity_token` carries the verified `org_id` claim.
 */
export async function withOrganisationContext<T>(userId: string, organisationId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  // Whole unit retried on transient pool/connection failure: the transaction rolled back, and entry
  // saves are duplicate-gated / submission-keyed, so a retry cannot silently save twice (db-retry.ts).
  return withTransientDbRetry(async () => {
    if (await requestScope()) {
      // A page or other read: the membership this request already checked, instead of one more lookup for every block of the page.
      const membership = await resolveActiveOrganisationMemo(userId, organisationId)
      if (membership?.organisationId !== organisationId) throw new OrganisationAccessError()
    } else await validateOrganisationMembership(userId, organisationId)
    return withUserContext(userId, organisationId, fn)
  }, "organisation-context")
}

/**
 * Resolves the user's active organisation from `sessionActiveOrgId` (or their
 * default active membership in `organisation_members`) and executes `fn` inside
 * `withUserContext(userId, resolvedOrgId, fn)`. Fails closed if the user has
 * no active organisation membership.
 */
export async function withActiveOrganisationContext<T>(
  userId: string,
  sessionActiveOrgId: string | null | undefined,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  // Shared within a read-only request only (request-memo.ts); server actions and mutating routes resolve afresh as before.
  return withTransientDbRetry(async () => {
    const membership = await resolveActiveOrganisationMemo(userId, sessionActiveOrgId)
    if (!membership) {
      throw new OrganisationAccessError("No active organisation membership found for this user.")
    }
    return withUserContext(userId, membership.organisationId, fn)
  }, "active-organisation-context")
}

/**
 * For work that is too long for one transaction (imports): every step is its own short transaction in the user's active organisation,
 * with the membership checked again and a lost connection retried. The organisation is fixed at the start, so switching organisation in
 * another tab cannot split the work over two. A step may run twice after a lost connection and must be safe to repeat.
 */
export async function organisationSteps(userId: string, sessionActiveOrgId: string | null | undefined): Promise<Transactions> {
  const membership = await resolveActiveOrganisation(userId, sessionActiveOrgId)
  if (!membership) throw new OrganisationAccessError("No active organisation membership found for this user.")
  return { transaction: (fn) => withOrganisationContext(userId, membership.organisationId, fn) }
}

/** withActiveOrganisationContext for page rendering: the membership lookup is shared with the rest of the render. */
export async function withActiveOrganisationContextForRender<T>(
  userId: string,
  sessionActiveOrgId: string | null | undefined,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  // Retry the whole read on transient pool failure. Membership via the request memo (not React
  // cache) so a rejected lookup is evicted and the retry really re-queries instead of replaying it.
  return withTransientDbRetry(async () => {
    const membership = await resolveActiveOrganisationMemo(userId, sessionActiveOrgId ?? null)
    if (!membership) {
      throw new OrganisationAccessError("No active organisation membership found for this user.")
    }
    return withUserContext(userId, membership.organisationId, fn)
  }, "active-organisation-render")
}

/** Long enough for the second render pass of the same request; the next request always reads again. */
const PAGE_DATA_TTL_MS = 5_000

/**
 * The data of one page, read in one organisation transaction. Next renders a page in more than one pass, and without the memo each pass
 * ran the whole transaction again. `parts` holds everything the read depends on besides the user (a cursor, a filter). Never shared
 * across requests or users, and off in server actions (request-memo.ts).
 */
export function organisationPageData<T>(
  name: string,
  user: { id: string; activeOrganisationId?: string | null },
  parts: readonly string[],
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  return requestMemo(
    `page:${name}`,
    [user.id, user.activeOrganisationId ?? "", ...parts],
    () => withActiveOrganisationContextForRender(user.id, user.activeOrganisationId, fn),
    { ttlMs: PAGE_DATA_TTL_MS },
  )
}

/**
 * Lists all active organisations the user belongs to, ordered by default first then name.
 */
/**
 * Keeps the organisation's own name (header, organisation switcher) in step with the company name. An unchanged name is
 * not written. Before migration 0062 the runtime role has no UPDATE policy on `organisations`, so the write matches no
 * row: returns false then, and the caller decides whether the rest of the save may still go through.
 */
export async function renameOrganisation(tx: Tx, organisationId: string, name: string): Promise<boolean> {
  const [current] = await tx.select({ name: organisations.name }).from(organisations).where(eq(organisations.id, organisationId))
  if (current?.name === name) return true
  const renamed = await tx
    .update(organisations)
    .set({ name, updatedAt: new Date() })
    .where(eq(organisations.id, organisationId))
    .returning({ id: organisations.id })
  return renamed.length > 0
}
export const RENAME_PENDING =
  "The organisation name can't be changed yet: a database update (migration 0062) is still pending. Keep the current name to save your other changes."

export async function listUserOrganisations(userId: string): Promise<ValidatedMembership[]> {
  if (!userId?.trim()) return []
  const rows = await withUserContext(userId, (tx) =>
    tx
      .select({
        organisationId: organisations.id,
        slug: organisations.slug,
        name: organisations.name,
        role: organisationMembers.role,
        isDefault: organisationMembers.isDefault,
      })
      .from(organisationMembers)
      .innerJoin(organisations, eq(organisationMembers.organisationId, organisations.id))
      .where(and(eq(organisationMembers.userId, userId), eq(organisations.status, "active"))),
  )

  return rows.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name))
}

/** Any membership at all, also in an organisation that is suspended (listUserOrganisations leaves those out). */
async function hasAnyMembership(userId: string): Promise<boolean> {
  const rows = await withUserContext(userId, (tx) =>
    tx.select({ id: organisationMembers.id }).from(organisationMembers).where(eq(organisationMembers.userId, userId)).limit(1),
  )
  return rows.length > 0
}

export class OrganisationConflictError extends Error {
  constructor(message = "An organisation with this slug already exists.") {
    super(message)
    this.name = "OrganisationConflictError"
  }
}

export function normalizeOrganisationSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
}

/**
 * Atomically creates a new organisation, assigns `userId` as `owner`,
 * creates default `organisation_settings`, and optionally activates it on `sessionId`.
 */
export async function createOrganisationForUser(input: {
  userId: string
  sessionId?: string | null
  name: string
  slug?: string
}): Promise<ValidatedMembership> {
  const name = input.name.trim()
  if (name.length < 2 || name.length > 100) {
    throw new Error("Organisation name must be between 2 and 100 characters.")
  }

  const slug = normalizeOrganisationSlug(input.slug?.trim() || name)
  if (!/^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/.test(slug) || slug.length < 2) {
    throw new Error("Organisation slug must be 2-60 lowercase letters, numbers, or hyphens.")
  }

  // There is no tenant context before the organisation exists: use the privileged, email-checked
  // SECURITY DEFINER boundary instead of direct inserts that RLS would deny for meptor_app.
  let rows: Array<{ organisation_id: string; slug: string; name: string; is_default: boolean }>
  try {
    // Atomic: organisation + owner membership + stages/sources/lists seed commit together or not at all.
    // Previously a seed failure left a half-created org and every retry reported a false error.
    rows = await getDb().transaction(async (tx) => {
      const res = await tx.execute(
        sql`SELECT organisation_id, slug, name, is_default FROM public.app_create_organisation(${input.userId}, ${name}, ${slug})`,
      )
      const created = rowsOf<(typeof rows)[number]>(res)
      if (!created[0]) throw new Error("Failed to create organisation.")
      await tx.execute(
        sql`SELECT public.app_seed_organisation_defaults(${input.userId}, ${created[0].organisation_id}::uuid, ${JSON.stringify(organisationDefaultsPayload())}::jsonb)`,
      )
      return created
    })
  } catch (err) {
    // Drizzle wraps the driver error; unique-violation (23505) is nested under `cause`.
    const e = err as { code?: string; cause?: { code?: string } }
    if (e.code === "23505" || e.cause?.code === "23505") throw new OrganisationConflictError()
    throw err
  }

  const org = rows[0]
  if (!org) throw new Error("Failed to create organisation.")
  // The organisation is saved from here on: an error now would make people create it a second time. Missing settings are repaired by
  // ensureOrganisationSeeded, and without an active organisation on the session the membership decides.
  const notSaved = (step: string) => (e: unknown) =>
    console.error(`[organisations] ${step} failed after create:`, e instanceof Error ? e.name : "UnknownError")
  await ensureOrganisationSettings(input.userId, org.organisation_id).catch(notSaved("settings"))

  if (input.sessionId) {
    // The session table is owned by Better Auth and has no policy for the runtime role.
    await getAuthDb()
      .update(session)
      .set({ activeOrganisationId: org.organisation_id, updatedAt: new Date() })
      .where(and(eq(session.id, input.sessionId), eq(session.userId, input.userId)))
      .catch(notSaved("session"))
  }

  return {
    organisationId: org.organisation_id,
    slug: org.slug,
    name: org.name,
    role: "owner",
    isDefault: org.is_default,
  }
}

/**
 * Idempotent seeding repair for an existing organisation: stages/sources/lists (privileged seed function,
 * fills only empty lists), settings defaults (missing keys only), organisation_settings row and AI on.
 * Safe to call on every retry/login; admin edits are never overwritten except aiEnabled is turned on
 * only when the organisation has no stages yet (i.e. it was never seeded).
 */
const seedChecked = new Map<string, number>()
export async function ensureOrganisationSeeded(userId: string, organisationId: string): Promise<void> {
  const cacheKey = `${userId}:${organisationId}`
  if ((seedChecked.get(cacheKey) ?? 0) > Date.now() - 10 * 60_000) return
  const seeded = await withOrganisationContext(userId, organisationId, async (tx) => {
    // Sequential (pool max 1): stages AND sources must exist, else a half-seeded org stayed empty forever.
    const [stages] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(stageDefinitions)
      .where(eq(stageDefinitions.organisationId, organisationId))
    if ((stages?.n ?? 0) === 0) return false
    const [sources] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(leadSources)
      .where(eq(leadSources.organisationId, organisationId))
    return (sources?.n ?? 0) > 0
  }).catch(() => false)
  if (!seeded) {
    await getDb().execute(
      sql`SELECT public.app_seed_organisation_defaults(${userId}, ${organisationId}::uuid, ${JSON.stringify(organisationDefaultsPayload())}::jsonb)`,
    )
  }
  await ensureOrganisationSettings(userId, organisationId, false)
  if (seedChecked.size > 1_000) seedChecked.clear()
  seedChecked.set(cacheKey, Date.now())
}

async function ensureOrganisationSettings(userId: string, organisationId: string, turnAiOn = true): Promise<void> {
  await withOrganisationContext(userId, organisationId, async (tx) => {
    await tx.insert(organisationSettings).values({ organisationId, aiEnabled: true }).onConflictDoNothing()
    if (turnAiOn)
      await tx
        .update(organisationSettings)
        .set({ aiEnabled: true, updatedAt: new Date() })
        .where(eq(organisationSettings.organisationId, organisationId))
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      if (key === "onboarding") continue // onboarding progress is owned by the onboarding flow
      await tx.insert(settings).values({ organisationId, key, value: value as never }).onConflictDoNothing()
    }
  })
}

/**
 * Repair path: a signed-in account with no organisation (half-failed signup) gets its workspace created
 * and fully seeded instead of "No organisation" / permission failures. The Meptor admin account always
 * repairs into the "Meptor" workspace. Existing memberships are seed-repaired. Returns the membership.
 */
export async function ensureUserOrganisation(user: {
  id: string
  email: string
  name?: string | null
  sessionId?: string | null
  activeOrganisationId?: string | null
}): Promise<ValidatedMembership | null> {
  const existing = await resolveActiveOrganisation(user.id, user.activeOrganisationId ?? null)
  if (existing) {
    if (existing.role === "owner" || existing.role === "admin")
      await ensureOrganisationSeeded(user.id, existing.organisationId).catch((e) =>
        console.error("[org] seed repair failed:", e instanceof Error ? e.name : "UnknownError"),
      )
    return existing
  }
  const isMeptorAdmin = user.email.trim().toLowerCase() === MEPTOR_ADMIN_EMAIL
  if (!isMeptorAdmin) {
    // A trial account gets its workspace, and the trial licence with it, from the sign-up steps: one made here had no licence and no end.
    const { isDemoAccount } = await import("@/lib/demo/service") // imports this file
    if (await isDemoAccount(user.id)) return null
    // A member of a suspended organisation waits for it to be opened again; a new workspace would be a way around the suspension.
    if (await hasAnyMembership(user.id)) return null
  }
  const name = isMeptorAdmin ? "Meptor" : (user.name?.trim() || user.email.split("@")[0] || "Workspace").slice(0, 100)
  const slug = isMeptorAdmin ? "meptor" : normalizeOrganisationSlug(name) || "workspace"
  // Preferred path (migration 0059): claim the EXISTING Meptor org (owner membership) instead of
  // creating a duplicate random-slug org; reactivates it and seeds in the same call below.
  // For the Meptor administrator only: the function hands over any organisation without members whose slug matches, and everybody
  // else's slug is made from a name they typed themselves.
  if (isMeptorAdmin) {
    try {
      const res = await getDb().execute(
        sql`SELECT organisation_id, slug, name, role, is_default FROM public.app_repair_user_organisation(${user.id}, ${user.email}, ${name}, ${slug})`,
      )
      const rows = rowsOf(res) as {
        organisation_id: string; slug: string; name: string; role: string; is_default: boolean
      }[]
      if (rows[0]) {
        const membership: ValidatedMembership = {
          organisationId: rows[0].organisation_id, slug: rows[0].slug, name: rows[0].name,
          role: rows[0].role, isDefault: rows[0].is_default,
        }
        if (user.sessionId)
          await getAuthDb().update(session)
            .set({ activeOrganisationId: membership.organisationId, updatedAt: new Date() })
            .where(and(eq(session.id, user.sessionId), eq(session.userId, user.id))).catch(() => undefined)
        await requestMemoSeed("active-organisation", [user.id, user.activeOrganisationId ?? ""], membership)
        await requestMemoSeed("active-organisation", [user.id, membership.organisationId], membership)
        await ensureOrganisationSeeded(user.id, membership.organisationId).catch((e) =>
          console.error("[org] seed repair failed:", e instanceof Error ? e.name : "UnknownError"))
        return membership
      }
    } catch (err) {
      const e = err as { code?: string; cause?: { code?: string } }
      if (e.code !== "42883" && e.cause?.code !== "42883") throw err
      // 0059 not applied yet: fall through to create; Joel's repair SQL applies the function.
    }
  }
  try {
    const created = await createOrganisationForUser({ userId: user.id, sessionId: user.sessionId, name, slug })
    await requestMemoSeed("active-organisation", [user.id, user.activeOrganisationId ?? ""], created)
    return created
  } catch (err) {
    if (err instanceof OrganisationConflictError) {
      const created = await createOrganisationForUser({
        userId: user.id, sessionId: user.sessionId, name,
        slug: `${slug}-${Math.random().toString(36).slice(2, 8)}`.slice(0, 60),
      })
      await requestMemoSeed("active-organisation", [user.id, user.activeOrganisationId ?? ""], created)
      return created
    }
    throw err
  }
}

/**
 * listUserOrganisations for page rendering (the organisation switcher): rides the shared one-statement
 * render bundle (org-render-context.ts) instead of its own transaction. The membership policies are
 * user-scoped, so the list is the same inside the active organisation's context. With no active
 * organisation there is no bundle to ride, so it reads as before.
 */
export async function listUserOrganisationsForRender(
  userId: string,
  sessionActiveOrgId?: string | null,
): Promise<ValidatedMembership[]> {
  const active = await resolveActiveOrganisationMemo(userId, sessionActiveOrgId ?? null)
  if (!active) return listUserOrganisations(userId)
  return (await orgRenderContext(userId, active.organisationId)).organisations
}
