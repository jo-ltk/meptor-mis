import { Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { ChartColumnIcon, CalendarDaysIcon, DownloadIcon, FileSpreadsheetIcon } from "lucide-react"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { clientProfile } from "@/lib/client-profile"
import { formatLongDate, today as todayFn } from "@/lib/dates"
import { resolveMonth, resolveWeek } from "@/lib/report-periods"
import { requirePage } from "@/lib/session"
import { getSettings } from "@/lib/settings"
import { withActiveOrganisationContext } from "@/lib/organisation-context"

export const metadata: Metadata = { title: "Reports and exports" }

export default function ReportsPage() {
  return (
    <Suspense fallback={<PageSkeleton cards={0} charts={4} />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const user = await requirePage("reports:export")
  const settings = await withActiveOrganisationContext(user.id, user.activeOrganisationId, () => getSettings())
  const today = todayFn(settings.timeZone)
  const w = resolveWeek(undefined, today, settings.weekStartDay)
  const m = resolveMonth(undefined, today)
  const cards = [
    {
      icon: CalendarDaysIcon,
      title: "Weekly MIS",
      desc: "Candidate, employer and HR-service performance, follow-ups, income and team performance for one week.",
      view: "/dashboard/weekly",
      downloads: [
        ["Last week (Excel)", `/api/exports/weekly?week=${w.range.from}&format=xlsx`],
        ["Last week (CSV)", `/api/exports/weekly?week=${w.range.from}&format=csv`],
      ],
    },
    {
      icon: ChartColumnIcon,
      title: "Monthly MIS",
      desc: "Month vs previous month, change, quarter-to-date and financial-year-to-date.",
      view: "/dashboard/monthly",
      downloads: [
        ["Last month (Excel)", `/api/exports/monthly?month=${m.month.slice(0, 7)}&format=xlsx`],
        ["Last month (CSV)", `/api/exports/monthly?month=${m.month.slice(0, 7)}&format=csv`],
      ],
    },
    {
      icon: FileSpreadsheetIcon,
      title: "Lead lists",
      desc: "Every lead with its current stage, source, owner and follow-up date.",
      view: "/dashboard/candidates",
      downloads: [
        ["Candidates", "/api/exports/leads?type=candidate&format=xlsx"],
        ["Employers", "/api/exports/leads?type=employer&format=xlsx"],
        ["HR services", "/api/exports/leads?type=hr_service&format=xlsx"],
      ],
    },
    {
      icon: FileSpreadsheetIcon,
      title: "Income and payments",
      desc: "Income records with status, amount and collected total, plus every payment with its date.",
      view: "/dashboard/income",
      downloads: [["Income (Excel)", "/api/exports/income?format=xlsx"]],
    },
    {
      icon: FileSpreadsheetIcon,
      title: "Targets, reasons and suggestions",
      desc: "Income targets per period and income type, with the recorded reason for not achieving them and the suggestion for facing the barrier.",
      view: "/dashboard/income",
      downloads: [["Targets (Excel)", "/api/exports/targets?format=xlsx"]],
    },
    {
      icon: FileSpreadsheetIcon,
      title: "Business Development balances",
      desc: "Every BD invoice with paid and outstanding amounts today, plus every payment with its allocated and unapplied amounts.",
      view: "/dashboard/invoices",
      downloads: [["BD balances (Excel)", "/api/exports/bd-balances?format=xlsx"]],
    },
    {
      icon: FileSpreadsheetIcon,
      title: "Recruitment outstanding balances",
      desc: "Invoiced candidate, employer and HR-service income with payments received and balances outstanding today.",
      view: "/dashboard/income",
      downloads: [["Recruitment balances (Excel)", "/api/exports/recruitment-balances?format=xlsx"]],
    },
  ] as const
  // The recruitment-client profile has no Business Development module, so its balances report is not offered either.
  const shown = clientProfile() === "recruitment" ? cards.filter((c) => c.title !== "Business Development balances") : cards
  return (
    <PageContainer>
      <PageHero
        eyebrow={formatLongDate(today)}
        title="Reports and exports"
        chips={
          <>
            <HeroChip label="Formats" value="Excel · CSV" />
            <HeroChip label="Same calculations as the screens" />
          </>
        }
        action={
          <Button nativeButton={false} size="lg" render={<a href="/api/template" />}>
            <DownloadIcon />
            Import template
          </Button>
        }
      />
      <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
        Download reports as Excel or CSV. For PDF, open the Weekly or Monthly MIS and use Export, then Print / PDF (choose “Save as PDF”).
      </p>
      <div className="grid gap-4 *:min-w-0 md:grid-cols-2">
        {shown.map((c) => (
          <Card key={c.title}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <c.icon className="size-3.5" aria-hidden />
                </span>
                {c.title}
              </CardTitle>
              <CardDescription>{c.desc}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {c.downloads.map(([label, href]) => (
                <Button nativeButton={false} key={href} variant="outline" size="sm" render={<a href={href} />}>
                  <DownloadIcon />
                  {label}
                </Button>
              ))}
            </CardContent>
            <CardFooter>
              <Button nativeButton={false} variant="link" className="min-h-8" render={<Link href={c.view} />}>
                Open on screen
              </Button>
            </CardFooter>
          </Card>
        ))}
      </div>
      <p className="text-caption text-muted-foreground">
        Downloaded files are protected against spreadsheet formula injection: cells that start with =, +, - or @ are saved as plain text.
      </p>
    </PageContainer>
  )
}
