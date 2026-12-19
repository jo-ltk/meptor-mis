import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import {
  loadOrganisationBillingHistory,
  loadOrganisationInvitations,
  loadOrganisationMembers,
  loadOrganisationOverview,
} from "@/lib/organisation-page-data"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const OTHER_ORG_ID = "00000000-0000-0000-0000-000000000002"
const MEMBER_A = "organisation_page_admin"
const MEMBER_B = "organisation_page_other"
const VIEWER_A = "organisation_page_viewer"

let client: PGlite
let db: Db

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, {
    id: MEMBER_A,
    name: "Organisation A Admin",
    email: "organisation-page-a@example.test",
    role: "admin",
  })
  await ensureTestUserWithOrg(db, {
    id: VIEWER_A,
    name: "Organisation A Viewer",
    email: "organisation-page-viewer@example.test",
    role: "viewer",
  })
  await db.insert(s.user).values({
    id: MEMBER_B,
    name: "Organisation B Member",
    email: "organisation-page-b@example.test",
    emailVerified: true,
    role: "viewer",
  })
  await ensureTestOrganisation(db, [{ userId: MEMBER_B, role: "viewer", isDefault: true }], {
    id: OTHER_ORG_ID,
    name: "Organisation B",
    slug: "organisation-b",
  })

  await db.insert(s.organisationInvitations).values([
    {
      organisationId: TEST_ORG_ID,
      email: "only-a@example.test",
      role: "viewer",
      tokenHash: "hash-org-a-invitation",
      invitedByUserId: MEMBER_A,
      expiresAt: new Date(Date.now() + 60_000),
    },
    {
      organisationId: OTHER_ORG_ID,
      email: "only-b@example.test",
      role: "viewer",
      tokenHash: "hash-org-b-invitation",
      invitedByUserId: MEMBER_B,
      expiresAt: new Date(Date.now() + 60_000),
    },
  ])

  const [plan] = await db
    .insert(s.subscriptionPlans)
    .values({ code: "org-page-test", name: "Org Page Test", priceMinor: 0 })
    .returning({ id: s.subscriptionPlans.id })
  const [subscriptionA] = await db
    .insert(s.organisationSubscriptions)
    .values({ organisationId: TEST_ORG_ID, planId: plan.id, status: "active" })
    .returning({ id: s.organisationSubscriptions.id })
  const [subscriptionB] = await db
    .insert(s.organisationSubscriptions)
    .values({ organisationId: OTHER_ORG_ID, planId: plan.id, status: "active" })
    .returning({ id: s.organisationSubscriptions.id })
  const [invoiceA] = await db
    .insert(s.billingInvoices)
    .values({
      organisationId: TEST_ORG_ID,
      subscriptionId: subscriptionA.id,
      invoiceNumber: "ORG-PAGE-A",
      currency: "INR",
    })
    .returning({ id: s.billingInvoices.id })
  const [invoiceB] = await db
    .insert(s.billingInvoices)
    .values({
      organisationId: OTHER_ORG_ID,
      subscriptionId: subscriptionB.id,
      invoiceNumber: "ORG-PAGE-B",
      currency: "INR",
    })
    .returning({ id: s.billingInvoices.id })
  await db.insert(s.billingPayments).values([
    {
      organisationId: TEST_ORG_ID,
      invoiceId: invoiceA.id,
      providerPaymentId: "org-page-payment-a",
      provider: "test",
      amountMinor: 100,
      currency: "INR",
      idempotencyKey: "org-page-payment-a",
    },
    {
      organisationId: OTHER_ORG_ID,
      invoiceId: invoiceB.id,
      providerPaymentId: "org-page-payment-b",
      provider: "test",
      amountMinor: 200,
      currency: "INR",
      idempotencyKey: "org-page-payment-b",
    },
  ])
})

afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("organisation administration page data", () => {
  it("scopes member, invitation, and billing results to the requested organisation", async () => {
    const members = await loadOrganisationMembers(MEMBER_A, TEST_ORG_ID)
    const invitations = await loadOrganisationInvitations(MEMBER_A, TEST_ORG_ID)
    const billing = await loadOrganisationBillingHistory(MEMBER_A, TEST_ORG_ID)

    expect(members.rows.map((row) => row.email).sort()).toEqual([
      "organisation-page-a@example.test",
      "organisation-page-viewer@example.test",
    ])
    expect(invitations.rows.map((row) => row.email)).toEqual(["only-a@example.test"])
    expect(billing.invoices.rows.map((row) => row.invoiceNumber)).toEqual(["ORG-PAGE-A"])
    expect(billing.payments.rows.map((row) => row.amountMinor)).toEqual([100])
    expect(JSON.stringify({ members, invitations, billing })).not.toContain("hash-org-a-invitation")
  })

  it("does not resolve another organisation's data for a non-member", async () => {
    await expect(loadOrganisationMembers(MEMBER_A, OTHER_ORG_ID)).rejects.toThrow()
    await expect(loadOrganisationInvitations(MEMBER_A, OTHER_ORG_ID)).rejects.toThrow()
    await expect(loadOrganisationBillingHistory(MEMBER_A, OTHER_ORG_ID)).rejects.toThrow()
  })

  it("overview member count agrees with the members tab list (no 1 vs 5)", async () => {
    const [overview, members] = await Promise.all([
      loadOrganisationOverview(MEMBER_A, TEST_ORG_ID, "admin"),
      loadOrganisationMembers(MEMBER_A, TEST_ORG_ID),
    ])
    expect(overview.memberCount).toBe(members.rows.length)
    expect(overview.memberCount).toBe(2)
  })

  it("only returns invitation counts to roles with invitation permission", async () => {
    const adminOverview = await loadOrganisationOverview(MEMBER_A, TEST_ORG_ID, "admin")
    const viewerOverview = await loadOrganisationOverview(VIEWER_A, TEST_ORG_ID, "viewer")

    expect(adminOverview.pendingInvitationCount).toBe(1)
    expect(viewerOverview.pendingInvitationCount).toBeNull()
  })
})
