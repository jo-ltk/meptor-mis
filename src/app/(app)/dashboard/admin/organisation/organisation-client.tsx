"use client"

import { useState } from "react"
import dynamic from "next/dynamic"
import { HoverLink as Link } from "@/components/hover-link"
import { usePathname, useRouter } from "next/navigation"
import { Trash2Icon, UserPlusIcon } from "lucide-react"
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs"
import { toast } from "sonner"
import { confirmDialog } from "@/components/confirm-dialog"
import { SelectField, SubmitButton, TextField, ValidatedForm, validators } from "@/components/form/form-kit"
import { PageContainer } from "@/components/page-header"
import { PageHero } from "@/components/page-hero"
import { ActionMenu } from "@/components/records/action-menu"
import { RecordDialog } from "@/components/records/record-dialog"
import { Disclosure } from "@/components/sdk/disclosure"
import { StatusBadge } from "@/components/status-badge"
import { AppDropdown } from "@/components/ui/app-dropdown"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatDate } from "@/lib/dates"
import { ORGANISATION_BILLING_TAB_IDS, ORGANISATION_BILLING_TABS } from "@/lib/feature-availability"
import { formatInt } from "@/lib/format"
import { timeoutSignal } from "@/lib/request-timeout"
import { ORG_ROLE_LABEL, type OrgRole } from "@/lib/organisation-roles"
import {
  liveInvitations,
  liveMembers,
  organisationChangeConfirmed,
  pendingInvitations,
  type OrganisationChange,
} from "@/lib/organisation-live"
import type { OrganisationInvitationRow, OrganisationMemberRow, OrganisationOverview } from "@/lib/organisation-page-data"
import type { KeysetPage } from "@/lib/pagination"
import { assignableOrgRoles } from "@/lib/team/rules"
import { useConfirmedChanges } from "@/lib/use-confirmed-changes"

const OrganisationBilling = dynamic(() => import("./organisation-billing").then((m) => m.OrganisationBilling))
const OrganisationPayments = dynamic(() => import("./organisation-billing").then((m) => m.OrganisationPayments))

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

const TAB =
  "h-11 shrink-0 cursor-pointer rounded-full px-4 text-label whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-selected:bg-primary aria-selected:text-primary-foreground sm:h-9"
const CARD = "min-w-0 rounded-2xl border border-border bg-card shadow-card"
const ROW = "flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 sm:px-5"
const PLATFORM_LINKS = [
  ["Billing overview", "/dashboard/admin/platform/billing"],
  ["Plans", "/dashboard/admin/platform/billing/plans"],
  ["Subscriptions", "/dashboard/admin/platform/billing/subscriptions"],
  ["Invoices", "/dashboard/admin/platform/billing/invoices"],
]

const roleLabel = (role: string) => ORG_ROLE_LABEL[role as OrgRole] ?? role
const statusLabel = (status: string) => status.charAt(0).toUpperCase() + status.slice(1)

/** Sends a change; a refusal or a lost connection is said in a toast and gives null. */
async function send<T>(path: string, method: string, failure: string, body?: object): Promise<T | null> {
  try {
    const response = await fetch(`/api/organisations/current/${path}`, {
      method,
      signal: timeoutSignal(20_000).signal,
      headers: body && { "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    })
    const result = (await response.json()) as T & { error?: string }
    if (response.ok) return result
    toast.error(result.error ?? failure, { id: "organisation" })
  } catch {
    toast.error(`${failure} Check your connection and try again.`, { id: "organisation" })
  }
  return null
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
  const [tab, setTab] = useState(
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
  const pendingCount =
    overview.pendingInvitationCount === null
      ? null
      : overview.pendingInvitationCount + pendingInvitations(invitations) - pendingInvitations(invitationsPage?.rows ?? [])
  const [inviting, setInviting] = useState(false)
  // The new invitation's link, shown when the e-mail could not be sent so the admin can share it another way.
  const [inviteLink, setInviteLink] = useState<string | null>(null)
  const roles = assignableOrgRoles(role).map((value) => ({ value, label: ORG_ROLE_LABEL[value] }))

  function saved(id: string, change: OrganisationChange, message: string) {
    publish(id, change)
    toast.success(message, { id: "organisation" })
    router.refresh()
  }

  async function invite(form: FormData) {
    setInviteLink(null)
    let response: Response
    let result: {
      error?: string
      emailSent?: boolean
      acceptUrl?: string
      invitation?: Omit<OrganisationInvitationRow, "createdAt">
    }
    try {
      response = await fetch("/api/organisations/current/invitations", {
        method: "POST",
        signal: timeoutSignal(20_000).signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: String(form.get("email")).trim(), role: form.get("role") }),
      })
      result = await response.json()
    } catch {
      return { error: "The server did not answer. Reload the page to see whether the invitation was created, then try again if it was not." }
    }
    if (!response.ok) return { error: result.error ?? "The invitation was not created. Try again." }
    if (result.invitation)
      publish(result.invitation.id, { kind: "invited", row: { ...result.invitation, createdAt: new Date().toISOString() } })
    setInviting(false)
    setTab("invitations")
    if (result.emailSent) toast.success("Invitation sent.", { id: "organisation" })
    else setInviteLink(result.acceptUrl ?? null)
    router.refresh()
  }

  async function changeRole(member: OrganisationMemberRow, next: string) {
    if (await send(`members/${member.id}`, "PATCH", "The role was not changed.", { role: next }))
      saved(member.id, { kind: "role", role: next }, "Role changed.")
  }

  async function remove(member: OrganisationMemberRow) {
    const ok = await confirmDialog({
      title: `Remove ${member.name}?`,
      description: `${member.name} can no longer open ${overview.name}. The account itself is not deleted.`,
      confirmLabel: "Remove member",
      destructive: true,
    })
    if (ok && (await send(`members/${member.id}`, "DELETE", "The member was not removed.")))
      saved(member.id, { kind: "removed" }, `${member.name} was removed.`)
  }

  async function revoke(invitation: OrganisationInvitationRow) {
    const ok = await confirmDialog({
      title: "Cancel this invitation?",
      description: `The link sent to ${invitation.email} stops working.`,
      confirmLabel: "Cancel invitation",
      cancelLabel: "Keep it",
      destructive: true,
    })
    if (!ok || !(await send(`invitations/${invitation.id}`, "DELETE", "The invitation was not cancelled."))) return
    setInviteLink(null)
    // Not in the server's list yet: it stays listed, as revoked.
    const listed = invitationsPage?.rows.some((i) => i.id === invitation.id)
    saved(
      invitation.id,
      listed ? { kind: "revoked" } : { kind: "invited", row: { ...invitation, status: "revoked" } },
      "Invitation cancelled.",
    )
  }

  const pager = (name: "members" | "invitations", page: KeysetPage<unknown>) => {
    const go = (cursor: string) =>
      router.push(`${pathname}?${new URLSearchParams({ tab: name, [`${name}Cursor`]: cursor })}`, { scroll: false })
    const { prevCursor, nextCursor } = page
    if (!prevCursor && !nextCursor) return null
    return (
      <div className="flex justify-center gap-2 border-t border-border p-4">
        {prevCursor && (
          <Button variant="outline" aria-label={`Previous ${name} page`} onClick={() => go(prevCursor)}>
            Back
          </Button>
        )}
        {nextCursor && (
          <Button variant="outline" aria-label={`Next ${name} page`} onClick={() => go(nextCursor)}>
            Next
          </Button>
        )}
      </div>
    )
  }

  const tabs = [
    ["overview", "Overview"],
    ...(membersPage ? [["members", "Members"]] : []),
    ...(canManageInvitations ? [["invitations", "Invitations"]] : []),
    ...(ORGANISATION_BILLING_TABS
      ? [
          ["billing", "Plan and billing"],
          ["payments", "Payments (Razorpay)"],
        ]
      : []),
    ...(isPlatformAdmin ? [["platform", "Platform"]] : []),
  ]

  return (
    <PageContainer>
      <PageHero
        title="Organisation"
        subtitle={overview.name}
        action={
          canManageInvitations && (
            <Button size="lg" onClick={() => setInviting(true)}>
              <UserPlusIcon />
              Invite someone
            </Button>
          )
        }
      />

      {inviteLink && (
        <div role="status" className={`${CARD} grid gap-2 p-4 text-body-sm`}>
          <p>The invitation is ready, but the email could not be sent. Copy this link and send it yourself. It works for 7 days.</p>
          <div className="flex gap-2">
            <Input
              aria-label="Invitation link"
              readOnly
              value={inviteLink}
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1"
            />
            <Button
              size="lg"
              variant="outline"
              onClick={() =>
                navigator.clipboard.writeText(inviteLink).then(
                  () => toast.success("Link copied.", { id: "organisation" }),
                  () => toast.error("Could not copy. Select the link and copy it.", { id: "organisation" }),
                )
              }
            >
              Copy link
            </Button>
          </div>
        </div>
      )}

      <Tabs value={tab} onValueChange={(value) => value && setTab(value)}>
        <TabsList aria-label="Organisation sections" className="flex gap-1 overflow-x-auto p-1 [scrollbar-width:none]">
          {tabs.map(([value, label]) => (
            <TabsTab key={value} value={value} className={TAB}>
              {label}
            </TabsTab>
          ))}
        </TabsList>

        <TabsPanel value="overview" className="mt-3 grid gap-4 outline-none">
          <section aria-labelledby="organisation-overview-heading" className={`${CARD} p-4 sm:p-5`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="organisation-overview-heading" className="text-section-title">
                Organisation overview
              </h2>
              {(role === "owner" || role === "admin") && (
                <Link href="/dashboard/admin/settings" className={buttonVariants({ variant: "outline" })}>
                  Edit details
                </Link>
              )}
            </div>
            <Facts
              items={[
                ["Name", overview.name],
                ["Your role", roleLabel(role)],
                ["Members", formatInt(memberCount)],
                ["Pending invitations", pendingCount === null ? "Not available to your role" : formatInt(pendingCount)],
              ]}
            />
          </section>
          <Disclosure title="More details" summary="Status, start date and what is new">
            <Facts
              items={[
                ["Status", statusLabel(overview.status)],
                ["Created", formatDate(overview.createdAt)],
                ["Short name", overview.slug],
                ["Signed in as", userName],
              ]}
            />
            <div className="text-body-sm">
              <h3 className="font-medium">What’s new</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
                <li>Each organisation sees only its own data.</li>
                <li>People join by invitation.</li>
                <li>Each organisation has its own document numbers.</li>
                <li>Sensitive actions are limited, so nobody can try them over and over.</li>
                <li>Long lists open in parts.</li>
              </ul>
            </div>
          </Disclosure>
        </TabsPanel>

        {membersPage && (
          <TabsPanel value="members" className="mt-3 outline-none">
            <section className={CARD}>
              <h2 className="border-b border-border p-4 text-section-title sm:px-5">Members</h2>
              <ul aria-label={`Members of ${overview.name}`} className="divide-y divide-border">
                {members.map((member) => (
                  <li key={member.id} className={ROW}>
                    <div className="min-w-0 flex-[1_1_14rem]">
                      <p className="font-medium [overflow-wrap:anywhere]">{member.name}</p>
                      <p className="text-body-sm [overflow-wrap:anywhere] text-muted-foreground">{member.email}</p>
                      <p className="text-caption text-muted-foreground">
                        Joined {formatDate(member.createdAt)}
                        {member.isDefault && " · Default organisation"}
                      </p>
                    </div>
                    {canManageMembers && roles.some((r) => r.value === member.role) ? (
                      <AppDropdown
                        aria-label={`Role for ${member.name}`}
                        value={member.role}
                        options={roles}
                        onChange={(next) => next !== member.role && void changeRole(member, next)}
                        className="w-44"
                      />
                    ) : (
                      <span className="text-body-sm">{roleLabel(member.role)}</span>
                    )}
                    {canManageMembers && (
                      <ActionMenu
                        label={`Actions for ${member.name}`}
                        actions={[["Remove from organisation", Trash2Icon, () => void remove(member)]]}
                      />
                    )}
                  </li>
                ))}
                {!members.length && <li className="p-8 text-center text-body-sm text-muted-foreground">No members are listed.</li>}
              </ul>
              {pager("members", membersPage)}
            </section>
          </TabsPanel>
        )}

        {invitationsPage && canManageInvitations && (
          <TabsPanel value="invitations" className="mt-3 outline-none">
            <section className={CARD}>
              <h2 className="border-b border-border p-4 text-section-title sm:px-5">Invitations</h2>
              <ul aria-label="Invitations" className="divide-y divide-border">
                {invitations.map((invitation) => (
                  <li key={invitation.id} className={ROW}>
                    <div className="min-w-0 flex-[1_1_14rem]">
                      <p className="font-medium [overflow-wrap:anywhere]">{invitation.email}</p>
                      <p className="text-body-sm text-muted-foreground">
                        {roleLabel(invitation.role)} · Link ends {formatDate(invitation.expiresAt)}
                      </p>
                    </div>
                    <StatusBadge
                      tone={invitation.status === "pending" ? "warning" : invitation.status === "accepted" ? "success" : "neutral"}
                    >
                      {statusLabel(invitation.status)}
                    </StatusBadge>
                    {invitation.status === "pending" && (
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Cancel invitation for ${invitation.email}`}
                        onClick={() => void revoke(invitation)}
                      >
                        Cancel
                      </Button>
                    )}
                  </li>
                ))}
                {!invitations.length && <li className="p-8 text-center text-body-sm text-muted-foreground">No invitations yet.</li>}
              </ul>
              {pager("invitations", invitationsPage)}
            </section>
          </TabsPanel>
        )}

        {ORGANISATION_BILLING_TABS && (
          <>
            <TabsPanel value="billing" className="mt-3 outline-none">
              {tab === "billing" && <OrganisationBilling />}
            </TabsPanel>
            <TabsPanel value="payments" className="mt-3 outline-none">
              {tab === "payments" && <OrganisationPayments />}
            </TabsPanel>
          </>
        )}

        {isPlatformAdmin && (
          <TabsPanel value="platform" className="mt-3 outline-none">
            <section className={`${CARD} p-4 sm:p-5`}>
              <h2 className="text-section-title">Platform administration</h2>
              <div className="mt-4 flex flex-wrap gap-2">
                {PLATFORM_LINKS.map(([label, href]) => (
                  <Link key={href} href={href} className={buttonVariants({ variant: "outline" })}>
                    {label}
                  </Link>
                ))}
              </div>
            </section>
          </TabsPanel>
        )}
      </Tabs>

      <RecordDialog
        open={inviting}
        onRequestClose={() => setInviting(false)}
        size="sm"
        title="Invite someone"
        description={`They get an email with a link to join ${overview.name}.`}
      >
        <ValidatedForm action={invite} errorTitle="Invitation not created" className="grid gap-4">
          <TextField name="email" label="Email address" type="email" inputMode="email" required validate={validators.email} />
          <SelectField name="role" label="Role" required options={roles} defaultValue="viewer" />
          <div className="flex justify-end gap-2">
            <Button type="button" size="lg" variant="outline" onClick={() => setInviting(false)}>
              Cancel
            </Button>
            <SubmitButton>Create invitation</SubmitButton>
          </div>
        </ValidatedForm>
      </RecordDialog>
    </PageContainer>
  )
}

function Facts({ items }: { items: [label: string, value: string][] }) {
  return (
    <dl className="mt-3 grid grid-cols-2 gap-4 lg:grid-cols-4">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-caption text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 font-medium [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
