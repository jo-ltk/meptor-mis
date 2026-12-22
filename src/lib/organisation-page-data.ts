import "server-only"
import { and, asc, desc, eq, sql } from "drizzle-orm"
import type { Tx } from "@/db"
import * as s from "@/db/schema"
import { withOrganisationContext } from "@/lib/organisation-context"
import { canOrg } from "@/lib/organisation-permissions"
import { invitationDisplayStatus } from "@/lib/organisation-invitations"
import { countSeats } from "@/lib/licence/enforcement"
import { finishKeysetPage, keysetPredicate, pageInMemory, parseDirCursor, queryDescending } from "@/lib/pagination"
import { PREVIEW_EMAIL_LIKE } from "@/lib/demo-roles"
import { inTurn } from "@/lib/in-turn"

export const ORGANISATION_LIST_PAGE_SIZE = 25

export type OrganisationOverview = {
  name: string
  slug: string
  status: string
  createdAt: string
  memberCount: number
  pendingInvitationCount: number | null
}

export type OrganisationMemberRow = {
  id: string
  name: string
  email: string
  role: string
  isDefault: boolean
  createdAt: string
}

export type OrganisationInvitationRow = {
  id: string
  email: string
  role: string
  status: string
  expiresAt: string
  createdAt: string
}

function scopedPredicate(key: unknown, id: unknown, rawCursor: string | null | undefined, sortDesc: boolean) {
  const { dir, cursor } = parseDirCursor(rawCursor)
  return {
    dir,
    cursor,
    descending: queryDescending(sortDesc, dir),
    predicate: keysetPredicate(key, id, cursor, dir, sortDesc, "timestamptz", "uuid"),
  }
}

export async function loadOrganisationOverview(
  userId: string,
  organisationId: string,
  role: string,
  fallback?: { name: string; slug: string },
): Promise<OrganisationOverview> {
  return withOrganisationContext(userId, organisationId, async (tx) => {
    const [organisation] = await tx
      .select({
        name: s.organisations.name,
        slug: s.organisations.slug,
        status: s.organisations.status,
        createdAt: s.organisations.createdAt,
      })
      .from(s.organisations)
      .where(eq(s.organisations.id, organisationId))
      .limit(1)
    // Single seat/member count source (same as licence + Team), not a raw membership-row count.
    const seats = await countSeats(tx, organisationId)

    // Membership was already validated by the SECURITY DEFINER resolver, so a missing row here
    // means RLS hid it (identity claims unverifiable, TEST16) — degrade to the membership's own
    // name/slug instead of crashing the whole Organisation page (ref 1213238570).
    if (!organisation && !fallback) throw new Error("The active organisation could not be loaded.")

    return {
      name: organisation?.name ?? fallback!.name,
      slug: organisation?.slug ?? fallback!.slug,
      status: organisation?.status ?? "active",
      createdAt: (organisation?.createdAt ?? new Date(0)).toISOString(),
      memberCount: seats.active + seats.deactivated,
      pendingInvitationCount: canOrg(role, "org:invitations:manage") ? seats.invited : null,
    }
  })
}

export async function loadOrganisationMembers(userId: string, organisationId: string, rawCursor?: string | null) {
  return withOrganisationContext(userId, organisationId, async (tx) => {
    // Same member source as the Team list and the seat/member count (0053 SECURITY DEFINER
    // function, preview accounts excluded): a direct join is RLS-limited to the caller's own
    // membership row, so this tab listed 1 member while the overview/licence count said 5.
    // The function verifies the actor is an owner/admin of this organisation; when it returns
    // nothing (manager viewer, schema behind 0053, tests without verified claims) fall back
    // to the direct join below, which can only ever show fewer rows, never another org's.
    let listed: OrganisationMemberRow[] = []
    try {
      await tx.execute(sql`SAVEPOINT org_members_list`)
      try {
        const res = await tx.execute(
          sql`SELECT member_id, member_name, member_email, member_role, joined_at FROM public.app_list_organisation_members(${organisationId}::uuid, ${PREVIEW_EMAIL_LIKE})`,
        )
        const rows = (Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? [])) as {
          member_id: string
          member_name: string
          member_email: string
          member_role: string
          joined_at: Date | string
        }[]
        await tx.execute(sql`RELEASE SAVEPOINT org_members_list`)
        listed = rows.map((r) => ({
          id: r.member_id,
          name: r.member_name,
          email: r.member_email,
          role: r.member_role,
          // The listing function does not expose is_default; the direct-join fallback below
          // fills it for rows RLS lets this caller see (at least their own).
          isDefault: false,
          createdAt: (r.joined_at instanceof Date ? r.joined_at : new Date(r.joined_at)).toISOString(),
        }))
      } catch {
        await tx.execute(sql`ROLLBACK TO SAVEPOINT org_members_list`)
        await tx.execute(sql`RELEASE SAVEPOINT org_members_list`)
        listed = []
      }
    } catch {
      listed = []
    }
    if (listed.length) {
      const visible = await tx
        .select({ id: s.organisationMembers.id, isDefault: s.organisationMembers.isDefault })
        .from(s.organisationMembers)
        .where(eq(s.organisationMembers.organisationId, organisationId))
      const defaults = new Map(visible.map((v) => [v.id, v.isDefault]))
      for (const row of listed) row.isDefault = defaults.get(row.id) ?? false
      const page = pageInMemory(listed, rawCursor, ORGANISATION_LIST_PAGE_SIZE, (r) => r.createdAt, (r) => r.id, false)
      return { ...page, rows: page.rows }
    }
    const page = scopedPredicate(s.organisationMembers.createdAt, s.organisationMembers.id, rawCursor, false)
    const conditions = [eq(s.organisationMembers.organisationId, organisationId), ...(page.predicate ? [page.predicate] : [])]
    const rows = await tx
      .select({
        id: s.organisationMembers.id,
        name: s.user.name,
        email: s.user.email,
        role: s.organisationMembers.role,
        isDefault: s.organisationMembers.isDefault,
        createdAt: s.organisationMembers.createdAt,
      })
      .from(s.organisationMembers)
      .innerJoin(s.user, eq(s.user.id, s.organisationMembers.userId))
      .where(and(...conditions))
      .orderBy(
        page.descending ? desc(s.organisationMembers.createdAt) : asc(s.organisationMembers.createdAt),
        page.descending ? desc(s.organisationMembers.id) : asc(s.organisationMembers.id),
      )
      .limit(ORGANISATION_LIST_PAGE_SIZE + 1)

    const result = finishKeysetPage(
      rows,
      ORGANISATION_LIST_PAGE_SIZE,
      page.dir,
      Boolean(page.cursor),
      (row) => row.createdAt.toISOString(),
      (row) => row.id,
    )
    return {
      ...result,
      rows: result.rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
    }
  })
}

export async function loadOrganisationInvitations(userId: string, organisationId: string, rawCursor?: string | null) {
  return withOrganisationContext(userId, organisationId, async (tx) => {
    const page = scopedPredicate(s.organisationInvitations.createdAt, s.organisationInvitations.id, rawCursor, true)
    const conditions = [eq(s.organisationInvitations.organisationId, organisationId), ...(page.predicate ? [page.predicate] : [])]
    const rows = await tx
      .select({
        id: s.organisationInvitations.id,
        email: s.organisationInvitations.email,
        role: s.organisationInvitations.role,
        status: s.organisationInvitations.status,
        expiresAt: s.organisationInvitations.expiresAt,
        createdAt: s.organisationInvitations.createdAt,
      })
      .from(s.organisationInvitations)
      .where(and(...conditions))
      .orderBy(
        page.descending ? desc(s.organisationInvitations.createdAt) : asc(s.organisationInvitations.createdAt),
        page.descending ? desc(s.organisationInvitations.id) : asc(s.organisationInvitations.id),
      )
      .limit(ORGANISATION_LIST_PAGE_SIZE + 1)

    const result = finishKeysetPage(
      rows,
      ORGANISATION_LIST_PAGE_SIZE,
      page.dir,
      Boolean(page.cursor),
      (row) => row.createdAt.toISOString(),
      (row) => row.id,
    )
    return {
      ...result,
      rows: result.rows.map((row) => ({
        id: row.id,
        email: row.email,
        role: row.role,
        status: invitationDisplayStatus(row.status, row.expiresAt),
        expiresAt: row.expiresAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
      })),
    }
  })
}

export async function loadOrganisationBillingHistory(
  userId: string,
  organisationId: string,
  invoiceCursor?: string | null,
  paymentCursor?: string | null,
) {
  return withOrganisationContext(userId, organisationId, async (tx) => {
    const invoicePage = scopedPredicate(s.billingInvoices.createdAt, s.billingInvoices.id, invoiceCursor, true)
    const paymentPage = scopedPredicate(s.billingPayments.createdAt, s.billingPayments.id, paymentCursor, true)
    const [invoices, payments] = await inTurn(
      () => loadInvoicesPage(tx, organisationId, invoicePage),
      () => loadPaymentsPage(tx, organisationId, paymentPage),
    )
    return { invoices, payments }
  })
}

async function loadInvoicesPage(tx: Tx, organisationId: string, page: ReturnType<typeof scopedPredicate>) {
  const conditions = [eq(s.billingInvoices.organisationId, organisationId), ...(page.predicate ? [page.predicate] : [])]
  const rows = await tx
    .select({
      id: s.billingInvoices.id,
      invoiceNumber: s.billingInvoices.invoiceNumber,
      status: s.billingInvoices.status,
      totalMinor: s.billingInvoices.totalMinor,
      currency: s.billingInvoices.currency,
      dueDate: s.billingInvoices.dueDate,
      periodStart: s.billingInvoices.periodStart,
      periodEnd: s.billingInvoices.periodEnd,
      createdAt: s.billingInvoices.createdAt,
    })
    .from(s.billingInvoices)
    .where(and(...conditions))
    .orderBy(
      page.descending ? desc(s.billingInvoices.createdAt) : asc(s.billingInvoices.createdAt),
      page.descending ? desc(s.billingInvoices.id) : asc(s.billingInvoices.id),
    )
    .limit(ORGANISATION_LIST_PAGE_SIZE + 1)
  return finishKeysetPage(
    rows,
    ORGANISATION_LIST_PAGE_SIZE,
    page.dir,
    Boolean(page.cursor),
    (row) => row.createdAt.toISOString(),
    (row) => row.id,
  )
}

async function loadPaymentsPage(tx: Tx, organisationId: string, page: ReturnType<typeof scopedPredicate>) {
  const conditions = [eq(s.billingPayments.organisationId, organisationId), ...(page.predicate ? [page.predicate] : [])]
  const rows = await tx
    .select({
      id: s.billingPayments.id,
      amountMinor: s.billingPayments.amountMinor,
      currency: s.billingPayments.currency,
      status: s.billingPayments.status,
      paymentMethod: s.billingPayments.paymentMethod,
      failureReason: s.billingPayments.failureReason,
      createdAt: s.billingPayments.createdAt,
    })
    .from(s.billingPayments)
    .where(and(...conditions))
    .orderBy(
      page.descending ? desc(s.billingPayments.createdAt) : asc(s.billingPayments.createdAt),
      page.descending ? desc(s.billingPayments.id) : asc(s.billingPayments.id),
    )
    .limit(ORGANISATION_LIST_PAGE_SIZE + 1)
  return finishKeysetPage(
    rows,
    ORGANISATION_LIST_PAGE_SIZE,
    page.dir,
    Boolean(page.cursor),
    (row) => row.createdAt.toISOString(),
    (row) => row.id,
  )
}
