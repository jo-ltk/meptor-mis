import { Suspense } from "react"
import type { Metadata } from "next"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { SettingsNav } from "@/components/settings/settings-nav"
import { SetupPendingCard } from "@/components/setup-pending-card"
import { formatLongDate, today as todayFn } from "@/lib/dates"
import { organisationPageData, resolveActiveOrganisationForRender } from "@/lib/organisation-context"
import { ROLE_DESCRIPTION, ROLE_LABEL } from "@/lib/permissions"
import { getSettings } from "@/lib/settings"
import { requirePage } from "@/lib/session"
import { roleMatrix } from "@/lib/team/permission-catalog"
import { listTeam } from "@/lib/team/service"
import { countSeats } from "@/lib/licence/enforcement"
import { TeamCountChips, TeamCountsProvider } from "./team-counts"
import { AddUserDialog, TeamTable, type TeamRow } from "./users-client"
import { inTurn } from "@/lib/in-turn"

export const metadata: Metadata = { title: "Team & permissions" }

export default function UsersPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={3} charts={1} />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const me = await requirePage("users:manage")
  const active = await resolveActiveOrganisationForRender(me.id, me.activeOrganisationId ?? null)
  if (!active) return null
  const [settings, team, seats] = await organisationPageData("team", me, [], async (tx) =>
    inTurn(() => getSettings(tx), () => listTeam(tx, active.organisationId), () => countSeats(tx, active.organisationId)),
  )

  const rows: TeamRow[] = [
    ...team.members.map(
      (m): TeamRow => ({
        kind: "member",
        id: m.memberId,
        userId: m.userId,
        name: m.name,
        email: m.email,
        role: m.role,
        status: m.active ? "active" : "deactivated",
        at: m.joinedAt,
        isMe: m.userId === me.id,
      }),
    ),
    ...team.invitations.map(
      (i): TeamRow => ({
        kind: "invitation",
        id: i.id,
        name: i.email,
        email: "Invitation sent",
        role: i.role,
        status: i.status,
        at: i.createdAt,
        isMe: false,
      }),
    ),
  ]
  // Chips come from the one seat/member count (licence page + organisation overview use it too),
  // so "Members" here can never disagree with the licence seat count.
  const pending = seats.invited
  const deactivated = seats.deactivated
  const memberCount = seats.active + seats.deactivated

  return (
    <PageContainer>
      <TeamCountsProvider>
        <PageHero
          eyebrow={formatLongDate(todayFn(settings.timeZone))}
          title="Team & permissions"
          chips={
            <>
              <TeamCountChips server={{ members: memberCount, invited: pending, deactivated }} />
              <HeroChip label={active.name} />
            </>
          }
          action={<AddUserDialog disabled={team.schemaMissing} />}
        />
        <SettingsNav current="users" />
        {team.schemaMissing && (
          <SetupPendingCard
            variant={team.schemaStatus === "no_access" ? "no_access" : "missing"}
            what={
              team.schemaStatus === "no_access"
                ? "This team list may be incomplete and team changes are paused, because the team database functions exist but this app's database role cannot run them."
                : "This team list may be incomplete and team changes are paused, because the team database functions are not installed yet."
            }
          />
        )}
        <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
          People and invitations for {active.name} only. Roles decide what each person can do; a switched-off module stays unavailable to
          everyone, whatever their role.
        </p>
        <div className="min-w-0 rounded-xl border bg-card p-5 shadow-card">
          <TeamTable data={rows} viewer={{ role: active.role, userId: me.id }} />
        </div>
      </TeamCountsProvider>
      <details className="group rounded-xl border bg-card shadow-card">
        <summary className="cursor-pointer select-none rounded-xl p-5 text-label font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
          What each role can do
        </summary>
        <div className="grid gap-4 border-t p-5 md:grid-cols-2 xl:grid-cols-4">
          {roleMatrix().map(({ role, groups }) => (
            <section key={role} aria-label={ROLE_LABEL[role]} className="min-w-0 space-y-2">
              <h3 className="text-label font-semibold">{ROLE_LABEL[role]}</h3>
              <p className="text-body-sm text-muted-foreground">{ROLE_DESCRIPTION[role]}</p>
              {groups.map((g) => (
                <div key={g.title}>
                  <div className="text-xs font-medium text-muted-foreground">{g.title}</div>
                  {g.granted.length ? (
                    <ul className="list-disc pl-4 text-body-sm">
                      {g.granted.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-body-sm text-muted-foreground">No access</p>
                  )}
                </div>
              ))}
              {role === "admin" && (
                <p className="text-xs text-muted-foreground">
                  An Owner has everything an Administrator has, plus deleting the organisation. Only an Owner can appoint or change another
                  Owner.
                </p>
              )}
            </section>
          ))}
        </div>
      </details>
    </PageContainer>
  )
}
