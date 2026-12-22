import { PAGE_LOADING } from "@/components/loading-timeout"
import { Suspense } from "react"
import type { Metadata } from "next"
import { canOrg, requireOrganisationPage } from "@/lib/organisation-permissions"
import { loadOrganisationInvitations, loadOrganisationMembers, loadOrganisationOverview } from "@/lib/organisation-page-data"
import { organisationPageData } from "@/lib/organisation-context"
import type { KeysetPage } from "@/lib/pagination"
import { isPlatformAdmin } from "@/lib/platform-admin"
import { ORGANISATION_BILLING_TAB_IDS, ORGANISATION_BILLING_TABS } from "@/lib/feature-availability"
import { OrganisationClient } from "./organisation-client"

export const metadata: Metadata = { title: "Organisation" }

type SearchParams = {
  tab?: string | string[]
  membersCursor?: string | string[]
  invitationsCursor?: string | string[]
}

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

export default function OrganisationPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return (
    <Suspense fallback={<div {...PAGE_LOADING} className="mx-auto max-w-6xl p-6 text-sm text-muted-foreground">Loading organisation…</div>}>
      <OrganisationContent searchParams={searchParams} />
    </Suspense>
  )
}

async function OrganisationContent({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const [{ user, membership }, params] = await Promise.all([requireOrganisationPage("org:view"), searchParams])
  const canViewMembers = canOrg(membership.role, "org:members:view")
  const canManageMembers = canOrg(membership.role, "org:members:manage")
  const canManageInvitations = canOrg(membership.role, "org:invitations:manage")
  // Sequential: pool max 1/instance, parallel bursts caused org page crashes (ref 3156047623).
  // One transaction for the three: the loaders inside join it instead of opening their own.
  const id = membership.organisationId
  const [membersCursor, invitationsCursor] = [first(params.membersCursor), first(params.invitationsCursor)]
  const { overview, membersPage, invitationsPage } = await organisationPageData(
    "organisation",
    { id: user.id, activeOrganisationId: id },
    [membership.role, membersCursor ?? "", invitationsCursor ?? ""],
    async () => ({
      overview: await loadOrganisationOverview(user.id, id, membership.role, membership),
      membersPage: canViewMembers ? await loadOrganisationMembers(user.id, id, membersCursor) : null,
      invitationsPage: canManageInvitations ? await loadOrganisationInvitations(user.id, id, invitationsCursor) : null,
    }),
  )
  const platformAdmin = isPlatformAdmin(user)
  const availableTabs = new Set([
    "overview",
    ...(ORGANISATION_BILLING_TABS ? ORGANISATION_BILLING_TAB_IDS : []),
    ...(canViewMembers ? ["members"] : []),
    ...(canManageInvitations ? ["invitations"] : []),
    ...(platformAdmin ? ["platform"] : []),
  ])
  const requestedTab = first(params.tab)

  return (
    <OrganisationClient
      overview={overview}
      role={membership.role}
      userName={user.name}
      canManageMembers={canManageMembers}
      canManageInvitations={canManageInvitations}
      isPlatformAdmin={platformAdmin}
      membersPage={membersPage as KeysetPage<Awaited<ReturnType<typeof loadOrganisationMembers>>["rows"][number]> | null}
      invitationsPage={invitationsPage}
      initialTab={requestedTab && availableTabs.has(requestedTab) ? requestedTab : "overview"}
    />
  )
}
