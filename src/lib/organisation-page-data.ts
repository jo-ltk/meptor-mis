import "server-only"
import { and, asc, desc, eq, gt, sql } from "drizzle-orm"
import type { Tx } from "@/db"
import * as s from "@/db/schema"
import { withOrganisationContext } from "@/lib/organisation-context"
import { canOrg } from "@/lib/organisation-permissions"
import { invitationDisplayStatus } from "@/lib/organisation-invitations"
import {
  finishKeysetPage,
  keysetPredicate,
  parseDirCursor,
  queryDescending,
} from "@/lib/pagination"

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

function scopedPredicate(
  key: unknown,
  id: unknown,
  rawCursor: string | null | undefined,
  sortDesc: boolean,
) {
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
): Promise<OrganisationOverview> {
  return withOrganisationContext(userId, organisationId, async (tx) => {
    const [[organisation], [members], invitationCount] = await Promise.all([
      tx
        .select({
          name: s.organisations.name,
          slug: s.organisations.slug,
          status: s.organisations.status,
          createdAt: s.organisations.createdAt,
        })
        .from(s.organisations)
        .where(eq(s.organisations.id, organisationId))
        .limit(1),
      tx
        .select({ count: sql<number>`count(*)::int` })
        .from(s.organisationMembers)
        .where(eq(s.organisationMembers.organisationId, organisationId)),
      canOrg(role, "org:invitations:manage")
        ? tx
            .select({ count: sql<number>`count(*)::int` })
            .from(s.organisationInvitations)
            .where(and(
              eq(s.organisationInvitations.organisationId, organisationId),
              eq(s.organisationInvitations.status, "pending"),
              gt(s.organisationInvitations.expiresAt, new Date()),
            ))
        : Promise.resolve(null),
    ])

    if (!organisation) throw new Error("The active organisation could not be loaded.")

    return {
      name: organisation.name,
      slug: organisation.slug,
      status: organisation.status,
      createdAt: organisation.createdAt.toISOString(),
      memberCount: members?.count ?? 0,
      pendingInvitationCount: invitationCount?.[0]?.count ?? null,
    }
  })
}

export async function loadOrganisationMembers(
  userId: string,
  organisationId: string,
  rawCursor?: string | null,
) {
  return withOrganisationContext(userId, organisationId, async (tx) => {
    const page = scopedPredicate(
      s.organisationMembers.createdAt,
      s.organisationMembers.id,
      rawCursor,
      false,
    )
    const conditions = [
      eq(s.organisationMembers.organisationId, organisationId),
      ...(page.predicate ? [page.predicate] : []),
    ]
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
      .innerJoin(s.user, eq(s.organisationMembers.userId, s.user.id))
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

export async function loadOrganisationInvitations(
  userId: string,
  organisationId: string,
  rawCursor?: string | null,
) {
  return withOrganisationContext(userId, organisationId, async (tx) => {
    const page = scopedPredicate(
      s.organisationInvitations.createdAt,
      s.organisationInvitations.id,
      rawCursor,
      true,
    )
    const conditions = [
      eq(s.organisationInvitations.organisationId, organisationId),
      ...(page.predicate ? [page.predicate] : []),
    ]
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
    const invoicePage = scopedPredicate(
      s.billingInvoices.createdAt,
      s.billingInvoices.id,
      invoiceCursor,
      true,
    )
    const paymentPage = scopedPredicate(
      s.billingPayments.createdAt,
      s.billingPayments.id,
      paymentCursor,
      true,
    )
    const [invoices, payments] = await Promise.all([
      loadInvoicesPage(tx, organisationId, invoicePage),
      loadPaymentsPage(tx, organisationId, paymentPage),
    ])
    return { invoices, payments }
  })
}

async function loadInvoicesPage(
  tx: Tx,
  organisationId: string,
  page: ReturnType<typeof scopedPredicate>,
) {
  const conditions = [
    eq(s.billingInvoices.organisationId, organisationId),
    ...(page.predicate ? [page.predicate] : []),
  ]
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

async function loadPaymentsPage(
  tx: Tx,
  organisationId: string,
  page: ReturnType<typeof scopedPredicate>,
) {
  const conditions = [
    eq(s.billingPayments.organisationId, organisationId),
    ...(page.predicate ? [page.predicate] : []),
  ]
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
