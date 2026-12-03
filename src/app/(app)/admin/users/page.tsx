import { Suspense } from "react"
import type { Metadata } from "next"
import { asc } from "drizzle-orm"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { formatLongDate, today as todayFn } from "@/lib/dates"
import { getSettings } from "@/lib/settings"
import * as s from "@/db/schema"
import { isRole, ROLE_DESCRIPTION, ROLE_LABEL, ROLES } from "@/lib/permissions"
import { requirePage } from "@/lib/session"
import { AddUserDialog, UsersTable } from "./users-client"

export const metadata: Metadata = { title: "User management" }

export default function UsersPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={3} charts={1} />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const me = await requirePage("users:manage")
  const [settings, users] = await withActiveOrganisationContext(me.id, me.activeOrganisationId, (tx) => Promise.all([
    getSettings(tx), tx.select().from(s.user).orderBy(asc(s.user.name)),
  ]))
  return (
    <PageContainer>
      <PageHero
        eyebrow={formatLongDate(todayFn(settings.timeZone))}
        title="User management"
        chips={
          <>
            <HeroChip label="Users" value={users.length.toLocaleString("en-IN")} />
            <HeroChip label="Active" value={users.filter((u) => !u.banned).length.toLocaleString("en-IN")} tone="success" />
            {users.some((u) => u.banned) && <HeroChip label="Deactivated" value={users.filter((u) => u.banned).length.toLocaleString("en-IN")} />}
          </>
        }
        action={<AddUserDialog />}
      />
      <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">Add people, choose what they can do and deactivate accounts that are no longer needed.</p>
      <div className="grid gap-4 md:grid-cols-3">
        {ROLES.map((r) => (
          <Card key={r}>
            <CardHeader>
              <CardTitle>{ROLE_LABEL[r]}</CardTitle>
              <CardDescription>{ROLE_DESCRIPTION[r]}</CardDescription>
            </CardHeader>
          </Card>
        ))}
      </div>
      <div className="min-w-0 rounded-xl border bg-card p-5 shadow-card">
          <UsersTable
            data={users.map((u) => ({
              id: u.id,
              name: u.name,
              email: u.email,
              role: isRole(u.role) ? u.role : "viewer",
              active: !u.banned,
              createdAt: u.createdAt.toISOString(),
              isMe: u.id === me.id,
            }))}
          />
      </div>
    </PageContainer>
  )
}
