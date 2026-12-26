import { Suspense } from "react"
import type { Metadata } from "next"
import { HoverLink as Link } from "@/components/hover-link"
import { HistoryIcon } from "lucide-react"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { Button } from "@/components/ui/button"
import { formatLongDate, today as todayFn } from "@/lib/dates"
import { isDataType } from "@/lib/domain"
import { importableTypes } from "@/lib/imports/access"
import { can } from "@/lib/permissions"
import type { SearchParams } from "@/lib/period"
import { requirePage } from "@/lib/session"
import { getConfig, getSettings } from "@/lib/settings"
import { ImportWizard } from "./import-wizard"
import { organisationPageData } from "@/lib/organisation-context"
import { inTurn } from "@/lib/in-turn"

export const metadata: Metadata = { title: "Excel imports and exports" }

type Props = { searchParams: Promise<SearchParams> }

export default function ImportsPage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton cards={0} charts={1} />}>
      <Content {...props} />
    </Suspense>
  )
}

async function Content({ searchParams }: Props) {
  const user = await requirePage("imports:manage")
  const sp = await searchParams
  const [cfg, settings] = await organisationPageData("imports", user, [], () =>
    inTurn(() => getConfig(), () => getSettings()),
  )
  const types = await importableTypes(user)
  const type = typeof sp.type === "string" && isDataType(sp.type) && types.includes(sp.type) ? sp.type : "candidate"
  const platformScope = sp.platform === "meta" || sp.platform === "google" ? sp.platform : null
  return (
    <PageContainer>
      <PageHero
        eyebrow={formatLongDate(todayFn(settings.timeZone))}
        title="Excel imports"
        chips={<HeroChip label="Nothing is saved until you press Add" />}
        action={
          <Button nativeButton={false} size="lg" variant="outline" render={<Link href="/dashboard/imports/history" />}>
            <HistoryIcon />
            Import history
          </Button>
        }
      />
      <ImportWizard
        today={todayFn(settings.timeZone)}
        initialType={type}
        platformScope={platformScope}
        types={types}
        canUndo={can(user.role, "records:archive")}
        canMapValues={can(user.role, "mappings:manage")}
        stages={cfg.stageRows.filter((s) => s.isActive).map((s) => ({ id: s.id, leadType: s.leadType, label: s.label }))}
        sources={cfg.sourceRows.filter((s) => s.isActive).map((s) => ({ id: s.id, name: s.name }))}
      />
    </PageContainer>
  )
}
