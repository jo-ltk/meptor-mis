"use client"

import { useState } from "react"
import { formatDate, formatDateTime } from "@/lib/dates"
import { ORGANISATION_BILLING_TAB_IDS, ORGANISATION_BILLING_TABS } from "@/lib/feature-availability"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { Accordion, AccordionHeader, AccordionItem, AccordionPanel, AccordionTrigger } from "@ui-sdk/react/accordion"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@ui-sdk/react/alert-dialog"
import { Button } from "@ui-sdk/react/button"
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@ui-sdk/react/dialog"
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@ui-sdk/react/select"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import type { KeysetPage } from "@/lib/pagination"
import {
  liveInvitations,
  liveMembers,
  organisationChangeConfirmed,
  pendingInvitations,
  type OrganisationChange,
} from "@/lib/organisation-live"
import { useConfirmedChanges } from "@/lib/use-confirmed-changes"
import { apiQuery, BILLING_FRESH_MS, PLAN_CATALOGUE_FRESH_MS } from "@/lib/query/api"
import type { OrganisationInvitationRow, OrganisationMemberRow, OrganisationOverview } from "@/lib/organisation-page-data"

type Invoice = {
  id: string
  invoiceNumber: string
  status: string
  totalMinor: number
  currency: string
  dueDate: string | null
  periodStart: string | null
  periodEnd: string | null
  createdAt: string
}

type Payment = {
  id: string
  amountMinor: number
  currency: string
  status: string
  paymentMethod: string | null
  failureReason: string | null
  createdAt: string
}

type Subscription = {
  id: string
  planId: string
  status: string
  currentPeriodStart: string | null
  currentPeriodEnd: string | null
  features?: Record<string, boolean | number | string>
}

type Plan = { id: string; code?: string; name?: string }

type BillingHistoryResponse = {
  invoices: Invoice[]
  payments: Payment[]
  invoicePagination: Pick<KeysetPage<Invoice>, "nextCursor" | "prevCursor" | "hasNext" | "hasPrev" | "pageSize">
  paymentPagination: Pick<KeysetPage<Payment>, "nextCursor" | "prevCursor" | "hasNext" | "hasPrev" | "pageSize">
  error?: string
}

type Props = {
  overview: OrganisationOverview
  role: string
  userName: string
  canManageMembers: boolean
  canManageInvitations: boolean
  isPlatformAdmin: boolean
  membersPage: KeysetPage<OrganisationMemberRow> | null
  invitationsPage: KeysetPage<OrganisationInvitationRow> | null
  initialTab: string
}

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Administrator",
  manager: "MIS Manager",
  employee: "Employee",
  recruiter: "Recruiter",
  viewer: "Viewer",
}

const ORG_ROLES = ["owner", "admin", "manager", "employee", "recruiter", "viewer"] as const
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
const POPUP_MOTION =
  "transition-[opacity,scale] duration-150 data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-96 data-ending-style:opacity-0 motion-reduce:transition-none"
const BUTTON = `inline-flex min-h-9 items-center justify-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`
const PRIMARY_BUTTON = `inline-flex min-h-9 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary-strong disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`
const INPUT = `min-h-10 w-full rounded-md border border-input bg-input-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground ${FOCUS}`
const SELECT_TRIGGER = `inline-flex min-h-9 min-w-32 items-center justify-between gap-2 rounded-md border border-input bg-input-background px-3 py-2 text-sm text-foreground ${FOCUS}`
const SELECT_CONTENT = `z-50 m-0 min-w-(--anchor-width) rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-pop ${POPUP_MOTION}`
const DIALOG_BACKDROP =
  "fixed inset-0 z-50 bg-foreground/30 transition-opacity data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:transition-none"
const DIALOG_CONTENT = `fixed top-1/2 left-1/2 z-50 m-0 flex max-h-[min(90dvh,720px)] w-[min(34rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-5 overflow-y-auto rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-pop ${POPUP_MOTION}`
const BADGE = "inline-flex items-center rounded-full border border-border bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground"

/** The button column stays at the right edge while a wide table scrolls under it on a phone. */
const PINNED_CELL = "sticky right-0 bg-card px-3"

function formatCurrency(amountMinor: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(amountMinor / 100)
  } catch {
    return `${(amountMinor / 100).toLocaleString("en-IN")} ${currency}`
  }
}

function statusLabel(status: string) {
  return status.charAt(0).toUpperCase() + status.slice(1)
}

export function OrganisationClient({
  overview,
  role,
  userName,
  canManageMembers,
  canManageInvitations,
  isPlatformAdmin,
  membersPage,
  invitationsPage,
  initialTab,
}: Props) {
  const router = useRouter()
  const pathname = usePathname()
  const [selectedTab, setSelectedTab] = useState(
    !ORGANISATION_BILLING_TABS && (ORGANISATION_BILLING_TAB_IDS as readonly string[]).includes(initialTab) ? "overview" : initialTab,
  )
  // A saved role, removal or invitation shows here at once, in the lists and the counts, until the refreshed page holds it.
  const { pending: changes, publish } = useConfirmedChanges<OrganisationChange>(router, (id, change) =>
    organisationChangeConfirmed(
      id,
      change,
      membersPage?.rows ?? [],
      invitationsPage && { rows: invitationsPage.rows, firstPage: !invitationsPage.prevCursor },
    ),
  )
  const members = liveMembers(membersPage?.rows ?? [], changes)
  const invitations = liveInvitations(invitationsPage?.rows ?? [], changes)
  const memberCount = overview.memberCount + members.length - (membersPage?.rows.length ?? 0)
  const pendingInvitationCount =
    overview.pendingInvitationCount === null
      ? null
      : overview.pendingInvitationCount + pendingInvitations(invitations) - pendingInvitations(invitationsPage?.rows ?? [])
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteEmail, setInviteEmail] = useState("")
  const [inviteRole, setInviteRole] = useState<string>("viewer")
  const [inviteEmailError, setInviteEmailError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  // The new invitation's link, shown when the e-mail could not be sent so the admin can share it another way.
  const [inviteLink, setInviteLink] = useState<string | null>(null)
  const [inviting, setInviting] = useState(false)
  // Billing loads the first time its tab is shown: subscription, plans and history in parallel (it used to wait for the
  // first two before asking for the history). The keys are shared with Administration → Billing, so whichever screen is
  // opened second shows the data at once and only re-checks it with the server.
  const queryClient = useQueryClient()
  const [billingSeen, setBillingSeen] = useState(selectedTab === "billing")
  if (selectedTab === "billing" && !billingSeen) setBillingSeen(true)
  const [historyCursors, setHistoryCursors] = useState<{ invoiceCursor: string | null; paymentCursor: string | null }>({
    invoiceCursor: null,
    paymentCursor: null,
  })
  const [pageError, setPageError] = useState<string | null>(null)
  const historyQuery = (c: typeof historyCursors) => ({
    ...apiQuery<BillingHistoryResponse>(
      "/organisations/current/billing/history",
      c.invoiceCursor || c.paymentCursor ? { invoiceCursor: c.invoiceCursor, paymentCursor: c.paymentCursor } : undefined,
    ),
    staleTime: BILLING_FRESH_MS,
  })
  const subscriptionQuery = useQuery({
    ...apiQuery<{ subscription?: Subscription | null }>("/organisations/current/billing/subscription"),
    enabled: billingSeen,
    staleTime: BILLING_FRESH_MS,
  })
  const plansQuery = useQuery({
    ...apiQuery<{ plans?: Plan[] }>("/organisations/current/billing/plans"),
    enabled: billingSeen,
    staleTime: PLAN_CATALOGUE_FRESH_MS,
  })
  const historyResult = useQuery({ ...historyQuery(historyCursors), enabled: billingSeen })
  const billingLoading = billingSeen && (subscriptionQuery.isPending || plansQuery.isPending || historyResult.isPending)
  // Data, not status: a failed background re-check keeps what was shown and adds the error above it.
  const billingLoaded = subscriptionQuery.data !== undefined && plansQuery.data !== undefined && historyResult.data !== undefined
  const billingError = pageError ?? (subscriptionQuery.error ?? plansQuery.error ?? historyResult.error)?.message ?? null
  const subscription = subscriptionQuery.data?.subscription ?? null
  const plans = plansQuery.data?.plans ?? []
  const invoices = historyResult.data?.invoices ?? []
  const payments = historyResult.data?.payments ?? []
  const invoicePagination = historyResult.data?.invoicePagination ?? null
  const paymentPagination = historyResult.data?.paymentPagination ?? null

  /** Shows another history page only once it has loaded; on failure the current page stays with an error above it. */
  async function changeHistoryPage(next: typeof historyCursors, failure: string) {
    setPageError(null)
    try {
      await queryClient.fetchQuery(historyQuery(next))
      setHistoryCursors(next)
    } catch (error) {
      setPageError(error instanceof Error && error.message ? error.message : failure)
    }
  }

  function navigateCursor(tab: "members" | "invitations", parameter: string, cursor: string | null) {
    const params = new URLSearchParams({ tab })
    if (cursor) params.set(parameter, cursor)
    router.push(`${pathname}?${params.toString()}`, { scroll: false })
  }

  async function submitInvitation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inviting) return
    setInviting(true)
    setInviteEmailError(null)
    setActionError(null)
    setActionMessage(null)
    setInviteLink(null)
    try {
      const response = await fetch("/api/organisations/current/invitations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
      })
      const result = (await response.json()) as {
        error?: string
        emailSent?: boolean
        acceptUrl?: string
        invitation?: Omit<OrganisationInvitationRow, "createdAt">
      }
      if (!response.ok) {
        if (response.status === 409) {
          setInviteEmailError(result.error ?? "An active invitation already exists for this email.")
        } else {
          setActionError(result.error ?? "Failed to create invitation.")
        }
        return
      }
      if (result.invitation) {
        const row = { ...result.invitation, createdAt: new Date().toISOString() }
        publish(row.id, { kind: "invited", row })
      }
      setInviteOpen(false)
      setInviteEmail("")
      setInviteRole("viewer")
      if (result.emailSent) setActionMessage("Invitation created and email sent.")
      else {
        setActionMessage(
          "Invitation created, but the email could not be sent. Copy this link and send it to the person yourself (valid for 7 days):",
        )
        setInviteLink(result.acceptUrl ?? null)
      }
      router.refresh()
    } catch {
      setActionError("Network error while creating the invitation.")
    } finally {
      setInviting(false)
    }
  }

  async function updateMemberRole(memberId: string, nextRole: string) {
    setActionError(null)
    setActionMessage(null)
    try {
      const response = await fetch(`/api/organisations/current/members/${memberId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: nextRole }),
      })
      const result = (await response.json()) as { error?: string }
      if (!response.ok) {
        setActionError(result.error ?? "Failed to update member role.")
        return
      }
      publish(memberId, { kind: "role", role: nextRole })
      setActionMessage("Member role updated.")
      router.refresh()
    } catch {
      setActionError("Network error while updating the member role.")
    }
  }

  async function removeMember(member: OrganisationMemberRow) {
    setActionError(null)
    setActionMessage(null)
    try {
      const response = await fetch(`/api/organisations/current/members/${member.id}`, { method: "DELETE" })
      const result = (await response.json()) as { error?: string }
      if (!response.ok) {
        setActionError(result.error ?? "Failed to remove member.")
        return
      }
      publish(member.id, { kind: "removed" })
      setActionMessage(`${member.name} was removed from the organisation.`)
      router.refresh()
    } catch {
      setActionError("Network error while removing the member.")
    }
  }

  async function revokeInvitation(invitation: OrganisationInvitationRow) {
    setActionError(null)
    setActionMessage(null)
    try {
      const response = await fetch(`/api/organisations/current/invitations/${invitation.id}`, { method: "DELETE" })
      const result = (await response.json()) as { error?: string }
      if (!response.ok) {
        setActionError(result.error ?? "Failed to revoke invitation.")
        return
      }
      publish(
        invitation.id,
        // Not in the server's list yet: it stays listed, as revoked.
        invitationsPage?.rows.some((i) => i.id === invitation.id)
          ? { kind: "revoked" }
          : { kind: "invited", row: { ...invitation, status: "revoked" } },
      )
      setActionMessage(`Invitation for ${invitation.email} was revoked.`)
      router.refresh()
    } catch {
      setActionError("Network error while revoking the invitation.")
    }
  }

  async function changeInvoicePage(cursor: string | null) {
    if (!cursor) return
    await changeHistoryPage({ invoiceCursor: cursor, paymentCursor: historyCursors.paymentCursor }, "Failed to load invoice page.")
  }

  async function changePaymentPage(cursor: string | null) {
    if (!cursor) return
    await changeHistoryPage({ invoiceCursor: historyCursors.invoiceCursor, paymentCursor: cursor }, "Failed to load payment page.")
  }

  const memberCountLabel = memberCount.toLocaleString("en-IN")
  const plan = subscription ? plans.find((candidate) => candidate.id === subscription.planId) : undefined

  return (
    <main className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 md:px-6 lg:py-8">
      <header className="space-y-1">
        <p className="text-xs font-semibold tracking-[0.12em] text-primary uppercase">Administration</p>
        <h1 className="text-page-title text-foreground">Organisation</h1>
        <p className="text-sm text-muted-foreground">Organisation details, membership and invitations.</p>
      </header>

      {(actionError || actionMessage) && (
        <div className="space-y-2">
          {actionError && (
            <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{actionError}</p>
          )}
          {actionMessage && (
            <p className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">{actionMessage}</p>
          )}
          {inviteLink && (
            <div className="flex gap-2">
              <Input
                aria-label="Invitation link"
                readOnly
                value={inviteLink}
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1"
              />
              <Button
                type="button"
                className={BUTTON}
                onClick={() =>
                  navigator.clipboard.writeText(inviteLink).then(
                    () => setActionMessage("Link copied. Send it to the person you invited."),
                    () => setActionError("Could not copy. Select the link and copy it."),
                  )
                }
              >
                Copy link
              </Button>
            </div>
          )}
        </div>
      )}

      <Tabs value={selectedTab} onValueChange={(value) => value && setSelectedTab(value)}>
        <TabsList aria-label="Organisation sections" className="flex h-auto flex-wrap gap-1 rounded-xl border border-border bg-card p-1">
          <TabsTab
            value="overview"
            className={`rounded-lg px-3 py-2 text-sm text-muted-foreground aria-selected:bg-secondary aria-selected:text-secondary-foreground ${FOCUS}`}
          >
            Overview
          </TabsTab>
          {membersPage && (
            <TabsTab
              value="members"
              className={`rounded-lg px-3 py-2 text-sm text-muted-foreground aria-selected:bg-secondary aria-selected:text-secondary-foreground ${FOCUS}`}
            >
              Members
            </TabsTab>
          )}
          {canManageInvitations && (
            <TabsTab
              value="invitations"
              className={`rounded-lg px-3 py-2 text-sm text-muted-foreground aria-selected:bg-secondary aria-selected:text-secondary-foreground ${FOCUS}`}
            >
              Invitations
            </TabsTab>
          )}
          {ORGANISATION_BILLING_TABS && (
            <TabsTab
              value="billing"
              className={`rounded-lg px-3 py-2 text-sm text-muted-foreground aria-selected:bg-secondary aria-selected:text-secondary-foreground ${FOCUS}`}
            >
              Plan and billing
            </TabsTab>
          )}
          {ORGANISATION_BILLING_TABS && (
            <TabsTab
              value="payments"
              className={`rounded-lg px-3 py-2 text-sm text-muted-foreground aria-selected:bg-secondary aria-selected:text-secondary-foreground ${FOCUS}`}
            >
              Payments (Razorpay)
            </TabsTab>
          )}
          {isPlatformAdmin && (
            <TabsTab
              value="platform"
              className={`rounded-lg px-3 py-2 text-sm text-muted-foreground aria-selected:bg-secondary aria-selected:text-secondary-foreground ${FOCUS}`}
            >
              Platform
            </TabsTab>
          )}
        </TabsList>

        <TabsPanel value="overview" className="mt-5 space-y-5 outline-none">
          <section aria-labelledby="organisation-overview-heading" className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="organisation-overview-heading" className="text-section-title text-foreground">
                Organisation overview
              </h2>
              {(role === "owner" || role === "admin") && (
                <Link href="/dashboard/admin/settings" className={`text-sm font-medium text-primary underline ${FOCUS}`}>
                  Edit in Settings → Organisation profile
                </Link>
              )}
            </div>
            <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-xs text-muted-foreground">Organisation name</dt>
                <dd className="mt-1 break-words font-medium text-foreground">{overview.name}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Slug</dt>
                <dd className="mt-1 break-all font-mono text-sm text-foreground">{overview.slug}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Status</dt>
                <dd className="mt-1">
                  <span className={BADGE}>{statusLabel(overview.status)}</span>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Your role</dt>
                <dd className="mt-1">
                  <span className={BADGE}>{ROLE_LABELS[role] ?? role}</span>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Members</dt>
                <dd className="mt-1 font-medium text-foreground">{memberCountLabel}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Pending invitations</dt>
                <dd className="mt-1 font-medium text-foreground">
                  {pendingInvitationCount === null ? "Not available to your role" : pendingInvitationCount.toLocaleString("en-IN")}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Created</dt>
                <dd className="mt-1 font-medium text-foreground">{formatDate(overview.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Signed in as</dt>
                <dd className="mt-1 break-words font-medium text-foreground">{userName}</dd>
              </div>
            </dl>
          </section>

          <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <h2 className="text-section-title text-foreground">What’s new</h2>
            <Accordion aria-label="What’s new in this release" className="mt-3">
              <AccordionItem value="release">
                <AccordionHeader>
                  <AccordionTrigger
                    className={`flex w-full items-center justify-between rounded-md py-2 text-left text-sm font-medium text-foreground ${FOCUS}`}
                  >
                    Multi-organisation release highlights
                    <span aria-hidden="true" className="text-primary">
                      +
                    </span>
                  </AccordionTrigger>
                </AccordionHeader>
                <AccordionPanel className="pb-2">
                  <ul className="list-disc space-y-2 pl-5 text-sm text-muted-foreground">
                    <li>Organisations with per-organisation data isolation.</li>
                    <li>Invitation-based organisation membership.</li>
                    <li>Per-organisation document numbers.</li>
                    <li>Rate limiting for sensitive actions.</li>
                    <li>Stable keyset-paginated lists.</li>
                  </ul>
                </AccordionPanel>
              </AccordionItem>
            </Accordion>
          </section>
        </TabsPanel>

        {membersPage && (
          <TabsPanel value="members" className="mt-5 space-y-4 outline-none">
            <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 className="text-section-title text-foreground">Members</h2>
                  <p className="mt-1 text-sm text-muted-foreground">People who belong to this organisation.</p>
                </div>
                <p className="text-xs text-muted-foreground">Page size: {membersPage.pageSize}</p>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[42rem] border-collapse text-left text-sm">
                  <caption className="sr-only">Members of {overview.name}</caption>
                  <thead>
                    <tr className="border-b border-border text-xs text-muted-foreground">
                      <th scope="col" className="px-3 py-2">
                        Name
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Email
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Role
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Default organisation
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Joined
                      </th>
                      {canManageMembers && (
                        <th scope="col" className={`${PINNED_CELL} py-2`}>
                          Actions
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((member) => (
                      <tr key={member.id} className="border-b border-border last:border-0">
                        <td className="px-3 py-3 font-medium text-foreground">{member.name}</td>
                        <td className="px-3 py-3 text-muted-foreground">{member.email}</td>
                        <td className="px-3 py-3">
                          {canManageMembers ? (
                            <Select value={member.role} onValueChange={(value) => value && void updateMemberRole(member.id, value)}>
                              <SelectTrigger aria-label={`Role for ${member.name}`} className={SELECT_TRIGGER}>
                                <SelectValue>{ROLE_LABELS[member.role] ?? member.role}</SelectValue>
                              </SelectTrigger>
                              <SelectContent className={SELECT_CONTENT}>
                                {ORG_ROLES.filter((candidate) => candidate !== "owner" || role === "owner").map((candidate) => (
                                  <SelectItem
                                    key={candidate}
                                    value={candidate}
                                    className="rounded px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent"
                                  >
                                    {ROLE_LABELS[candidate]}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            (ROLE_LABELS[member.role] ?? member.role)
                          )}
                        </td>
                        <td className="px-3 py-3 text-muted-foreground">{member.isDefault ? "Yes" : "No"}</td>
                        <td className="px-3 py-3 text-muted-foreground">{formatDate(member.createdAt)}</td>
                        {canManageMembers && (
                          <td className={`${PINNED_CELL} py-3`}>
                            <AlertDialog>
                              <AlertDialogTrigger
                                render={
                                  <Button className={BUTTON} aria-label={`Remove ${member.name} from organisation`}>
                                    Remove
                                  </Button>
                                }
                              />
                              <AlertDialogBackdrop className={DIALOG_BACKDROP} />
                              <AlertDialogContent className={DIALOG_CONTENT}>
                                <div>
                                  <AlertDialogTitle className="text-section-title text-foreground">Remove {member.name}?</AlertDialogTitle>
                                  <AlertDialogDescription className="mt-2 text-sm text-muted-foreground">
                                    This removes {member.name} from {overview.name}. The account itself is not deleted.
                                  </AlertDialogDescription>
                                </div>
                                <div className="flex justify-end gap-2">
                                  <AlertDialogClose className={BUTTON}>Cancel</AlertDialogClose>
                                  <AlertDialogClose
                                    value="confirm"
                                    data-agent-confirm={`Remove ${member.name} from this organisation`}
                                    className={PRIMARY_BUTTON}
                                    onClick={() => void removeMember(member)}
                                  >
                                    Remove member
                                  </AlertDialogClose>
                                </div>
                              </AlertDialogContent>
                            </AlertDialog>
                          </td>
                        )}
                      </tr>
                    ))}
                    {members.length === 0 && (
                      <tr>
                        <td className="px-3 py-8 text-center text-muted-foreground" colSpan={canManageMembers ? 6 : 5}>
                          No members are listed.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex justify-end gap-2">
                {membersPage.prevCursor && (
                  <Button className={BUTTON} onClick={() => navigateCursor("members", "membersCursor", membersPage.prevCursor)}>
                    Previous members page
                  </Button>
                )}
                {membersPage.nextCursor && (
                  <Button className={BUTTON} onClick={() => navigateCursor("members", "membersCursor", membersPage.nextCursor)}>
                    Next members page
                  </Button>
                )}
              </div>
            </section>
          </TabsPanel>
        )}

        {invitationsPage && canManageInvitations && (
          <TabsPanel value="invitations" className="mt-5 space-y-4 outline-none">
            <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-section-title text-foreground">Invitations</h2>
                  <p className="mt-1 text-sm text-muted-foreground">Invitation links are sent by email and are never shown on this page.</p>
                </div>
                <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
                  <DialogTrigger render={<Button className={PRIMARY_BUTTON}>Invite someone</Button>} />
                  <DialogBackdrop className={DIALOG_BACKDROP} />
                  <DialogContent className={DIALOG_CONTENT}>
                    <div>
                      <DialogTitle className="text-section-title text-foreground">Invite someone</DialogTitle>
                      <DialogDescription className="mt-2 text-sm text-muted-foreground">
                        Invite a person to join {overview.name}. Each email can have only one pending invitation.
                      </DialogDescription>
                    </div>
                    <form className="space-y-4" onSubmit={submitInvitation}>
                      <Field name="email" invalid={inviteEmailError ? true : undefined}>
                        <FieldLabel>Email address</FieldLabel>
                        <Input
                          className={INPUT}
                          type="email"
                          autoComplete="email"
                          required
                          value={inviteEmail}
                          onChange={(event) => {
                            setInviteEmail(event.currentTarget.value)
                            setInviteEmailError(null)
                          }}
                        />
                        {inviteEmailError && <FieldError match>{inviteEmailError}</FieldError>}
                      </Field>
                      <Field name="role">
                        <FieldLabel>Organisation role</FieldLabel>
                        <Select value={inviteRole} onValueChange={(value) => value && setInviteRole(value)}>
                          <SelectTrigger className={SELECT_TRIGGER}>
                            <SelectValue>{ROLE_LABELS[inviteRole] ?? inviteRole}</SelectValue>
                          </SelectTrigger>
                          <SelectContent className={SELECT_CONTENT}>
                            {ORG_ROLES.filter((candidate) => candidate !== "owner" || role === "owner").map((candidate) => (
                              <SelectItem
                                key={candidate}
                                value={candidate}
                                className="rounded px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent"
                              >
                                {ROLE_LABELS[candidate]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </Field>
                      <div className="flex justify-end gap-2 pt-2">
                        <DialogClose className={BUTTON}>Cancel</DialogClose>
                        <Button type="submit" className={PRIMARY_BUTTON} disabled={inviting}>
                          {inviting ? "Creating invitation…" : "Create invitation"}
                        </Button>
                      </div>
                    </form>
                  </DialogContent>
                </Dialog>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">Page size: {invitationsPage.pageSize}</p>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[38rem] border-collapse text-left text-sm">
                  <caption className="sr-only">Organisation invitations</caption>
                  <thead>
                    <tr className="border-b border-border text-xs text-muted-foreground">
                      <th scope="col" className="px-3 py-2">
                        Email
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Role
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Status
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Expiry
                      </th>
                      <th scope="col" className={`${PINNED_CELL} py-2`}>
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {invitations.map((invitation) => (
                      <tr key={invitation.id} className="border-b border-border last:border-0">
                        <td className="px-3 py-3 text-foreground">{invitation.email}</td>
                        <td className="px-3 py-3 text-muted-foreground">{ROLE_LABELS[invitation.role] ?? invitation.role}</td>
                        <td className="px-3 py-3">
                          <span className={BADGE}>{statusLabel(invitation.status)}</span>
                        </td>
                        <td className="px-3 py-3 text-muted-foreground">{formatDate(invitation.expiresAt)}</td>
                        <td className={`${PINNED_CELL} py-3`}>
                          {invitation.status === "pending" ? (
                            <AlertDialog>
                              <AlertDialogTrigger
                                render={
                                  <Button className={BUTTON} aria-label={`Revoke invitation for ${invitation.email}`}>
                                    Revoke
                                  </Button>
                                }
                              />
                              <AlertDialogBackdrop className={DIALOG_BACKDROP} />
                              <AlertDialogContent className={DIALOG_CONTENT}>
                                <div>
                                  <AlertDialogTitle className="text-section-title text-foreground">
                                    Revoke this invitation?
                                  </AlertDialogTitle>
                                  <AlertDialogDescription className="mt-2 text-sm text-muted-foreground">
                                    {invitation.email} will no longer be able to accept this invitation.
                                  </AlertDialogDescription>
                                </div>
                                <div className="flex justify-end gap-2">
                                  <AlertDialogClose className={BUTTON}>Keep invitation</AlertDialogClose>
                                  <AlertDialogClose
                                    value="confirm"
                                    data-agent-confirm={`Revoke the invitation for ${invitation.email}`}
                                    className={PRIMARY_BUTTON}
                                    onClick={() => void revokeInvitation(invitation)}
                                  >
                                    Revoke invitation
                                  </AlertDialogClose>
                                </div>
                              </AlertDialogContent>
                            </AlertDialog>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {invitations.length === 0 && (
                      <tr>
                        <td className="px-3 py-8 text-center text-muted-foreground" colSpan={5}>
                          No invitations yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex justify-end gap-2">
                {invitationsPage.prevCursor && (
                  <Button className={BUTTON} onClick={() => navigateCursor("invitations", "invitationsCursor", invitationsPage.prevCursor)}>
                    Previous invitations page
                  </Button>
                )}
                {invitationsPage.nextCursor && (
                  <Button className={BUTTON} onClick={() => navigateCursor("invitations", "invitationsCursor", invitationsPage.nextCursor)}>
                    Next invitations page
                  </Button>
                )}
              </div>
            </section>
          </TabsPanel>
        )}

        {ORGANISATION_BILLING_TABS && (
          <>
            <TabsPanel value="billing" className="mt-5 space-y-5 outline-none">
              <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
                <h2 className="text-section-title text-foreground">Plan and billing</h2>
                <p className="mt-2 rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-muted-foreground">
                  Billing is not enabled in this release. Any subscription details shown below are read-only.
                </p>
                {billingLoading && <p className="mt-4 text-sm text-muted-foreground">Loading billing information…</p>}
                {billingError && (
                  <p className="mt-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                    {billingError}
                    {!billingLoading && (
                      <Button
                        type="button"
                        className={`${BUTTON} ml-3`}
                        onClick={() => {
                          setPageError(null)
                          for (const q of [subscriptionQuery, plansQuery, historyResult]) if (q.error) void q.refetch()
                        }}
                      >
                        Retry
                      </Button>
                    )}
                  </p>
                )}
                {billingLoaded && (
                  <>
                    {subscription ? (
                      <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <dt className="text-xs text-muted-foreground">Subscription status</dt>
                          <dd className="mt-1 font-medium text-foreground">{statusLabel(subscription.status)}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">Plan</dt>
                          <dd className="mt-1 font-medium text-foreground">{plan?.name ?? plan?.code ?? subscription.planId}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">Current period starts</dt>
                          <dd className="mt-1 font-medium text-foreground">{formatDate(subscription.currentPeriodStart)}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">Current period ends</dt>
                          <dd className="mt-1 font-medium text-foreground">{formatDate(subscription.currentPeriodEnd)}</dd>
                        </div>
                      </dl>
                    ) : (
                      <p className="mt-4 rounded-md border border-border bg-muted/50 px-3 py-3 text-sm text-muted-foreground">
                        No subscription. Billing is not enabled.
                      </p>
                    )}
                    <div className="mt-5 grid gap-5 lg:grid-cols-2">
                      <section>
                        <h3 className="font-medium text-foreground">Entitlements</h3>
                        {subscription?.features && Object.keys(subscription.features).length > 0 ? (
                          <dl className="mt-2 space-y-2 text-sm">
                            {Object.entries(subscription.features).map(([name, value]) => (
                              <div key={name} className="flex justify-between gap-4 border-b border-border py-2">
                                <dt className="text-muted-foreground">{name.replace(/([A-Z])/g, " $1")}</dt>
                                <dd className="text-right font-medium text-foreground">{String(value)}</dd>
                              </div>
                            ))}
                          </dl>
                        ) : (
                          <p className="mt-2 text-sm text-muted-foreground">No entitlements are exposed by the billing API.</p>
                        )}
                      </section>
                      <section>
                        <h3 className="font-medium text-foreground">Usage</h3>
                        <p className="mt-2 text-sm text-muted-foreground">Usage data is not available from the existing billing APIs.</p>
                      </section>
                    </div>
                  </>
                )}
              </section>

              {billingLoaded && (
                <div className="grid gap-5 lg:grid-cols-2">
                  <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
                    <h3 className="text-section-title text-foreground">Invoices</h3>
                    {invoices.length === 0 ? (
                      <p className="mt-3 text-sm text-muted-foreground">No billing invoices.</p>
                    ) : (
                      <div className="mt-3 space-y-2">
                        {invoices.map((invoice) => (
                          <div
                            key={invoice.id}
                            className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-sm last:border-0"
                          >
                            <div>
                              <p className="font-medium text-foreground">{invoice.invoiceNumber}</p>
                              <p className="text-xs text-muted-foreground">
                                {formatDate(invoice.createdAt)} · {statusLabel(invoice.status)}
                              </p>
                            </div>
                            <p className="font-medium text-foreground">{formatCurrency(invoice.totalMinor, invoice.currency)}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="mt-3 flex justify-end gap-2">
                      {invoicePagination?.prevCursor && (
                        <Button className={BUTTON} onClick={() => void changeInvoicePage(invoicePagination.prevCursor)}>
                          Previous invoice page
                        </Button>
                      )}
                      {invoicePagination?.nextCursor && (
                        <Button className={BUTTON} onClick={() => void changeInvoicePage(invoicePagination.nextCursor)}>
                          Next invoice page
                        </Button>
                      )}
                    </div>
                  </section>
                  <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
                    <h3 className="text-section-title text-foreground">Payments</h3>
                    {payments.length === 0 ? (
                      <p className="mt-3 text-sm text-muted-foreground">No billing payments.</p>
                    ) : (
                      <div className="mt-3 space-y-2">
                        {payments.map((payment) => (
                          <div
                            key={payment.id}
                            className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 text-sm last:border-0"
                          >
                            <div>
                              <p className="font-medium text-foreground">{formatDateTime(payment.createdAt)}</p>
                              <p className="text-xs text-muted-foreground">
                                {statusLabel(payment.status)}
                                {payment.paymentMethod ? ` · ${payment.paymentMethod}` : ""}
                                {payment.failureReason ? ` · ${payment.failureReason}` : ""}
                              </p>
                            </div>
                            <p className="font-medium text-foreground">{formatCurrency(payment.amountMinor, payment.currency)}</p>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="mt-3 flex justify-end gap-2">
                      {paymentPagination?.prevCursor && (
                        <Button className={BUTTON} onClick={() => void changePaymentPage(paymentPagination.prevCursor)}>
                          Previous payment page
                        </Button>
                      )}
                      {paymentPagination?.nextCursor && (
                        <Button className={BUTTON} onClick={() => void changePaymentPage(paymentPagination.nextCursor)}>
                          Next payment page
                        </Button>
                      )}
                    </div>
                  </section>
                </div>
              )}
            </TabsPanel>

            <TabsPanel value="payments" className="mt-5 outline-none">
              <section className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-section-title text-foreground">Online payments with Razorpay</h2>
                    <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
                      Collect subscription and invoice payments online. This feature is not available yet.
                    </p>
                  </div>
                  <span className={BADGE}>Coming soon</span>
                </div>
                <div>
                  <h3 className="text-sm font-medium text-foreground">Planned capabilities</h3>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                    <li>Card and UPI payments</li>
                    <li>Automatic invoices</li>
                    <li>Payment history</li>
                  </ul>
                </div>
              </section>
            </TabsPanel>
          </>
        )}

        {isPlatformAdmin && (
          <TabsPanel value="platform" className="mt-5 space-y-4 outline-none">
            <section className="rounded-xl border border-border bg-card p-5 shadow-sm">
              <h2 className="text-section-title text-foreground">Platform administration</h2>
              <p className="mt-1 text-sm text-muted-foreground">Open the existing platform billing pages.</p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button className={BUTTON} render={<Link href="/dashboard/admin/platform/billing" />}>
                  Billing overview
                </Button>
                <Button className={BUTTON} render={<Link href="/dashboard/admin/platform/billing/plans" />}>
                  Plans
                </Button>
                <Button className={BUTTON} render={<Link href="/dashboard/admin/platform/billing/subscriptions" />}>
                  Subscriptions
                </Button>
                <Button className={BUTTON} render={<Link href="/dashboard/admin/platform/billing/invoices" />}>
                  Invoices
                </Button>
              </div>
            </section>
          </TabsPanel>
        )}
      </Tabs>
    </main>
  )
}
