import type { Metadata } from "next"
import { desc } from "drizzle-orm"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PlatformDenied } from "@/components/platform-denied"
import { getDb, schema } from "@/db"
import { emailHealth } from "@/lib/email"
import { isPlatformAdmin, requirePlatformAdmin } from "@/lib/platform-admin"
import { getCurrentUser } from "@/lib/session"
import { DemoRequestsAdmin } from "./requests-admin"

export const metadata: Metadata = { title: "Demo Requests" }
export const instant = false

export default async function DemoRequestsPage() {
  if (!isPlatformAdmin(await getCurrentUser())) return <PlatformDenied />
  await requirePlatformAdmin()
  const rows = await getDb().select().from(schema.demoRequests).orderBy(desc(schema.demoRequests.createdAt)).limit(200)
  return (
    <PageContainer>
      <PageHero eyebrow="Platform" title="Demo requests" chips={<HeroChip label={`${rows.length} recent requests`} />} />
      <DemoRequestsAdmin
        emailProblems={emailHealth().problems}
        rows={rows.map((r) => ({
          id: r.id,
          name: r.name,
          email: r.email,
          phone: r.phone,
          company: r.company,
          teamSize: r.teamSize,
          message: r.message,
          intent: r.intent,
          modules: r.modules as Record<string, boolean>,
          status: r.status,
          emailDeliveryStatus: r.emailDeliveryStatus,
          emailLastError: r.emailLastError,
          emailAttempts: r.emailAttempts,
          createdAt: r.createdAt.toISOString(),
        }))}
      />
    </PageContainer>
  )
}
