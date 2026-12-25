"use client"

import { FunnelIcon, LayoutGridIcon, ShareIcon, UserXIcon, WalletIcon, type LucideIcon } from "lucide-react"
import { Tabs, TabsList, TabsPanel, TabsTab, TabsTabIcon } from "@ui-sdk/react/tabs"
import { DeltaText } from "@/components/dashboard/delta-pill"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatSignedPct, formatValue } from "@/lib/format"
import type { PeriodRow } from "@/lib/reporting/reports"
import { cn } from "@/lib/utils"

/** Report section number -> tab. Sections 1–10 come from `monthly()` in the reporting engine. */
const TABS: { value: string; label: string; icon: LucideIcon; sections: number[] }[] = [
  { value: "summary", label: "Summary", icon: LayoutGridIcon, sections: [1] },
  { value: "sources", label: "Leads by source", icon: ShareIcon, sections: [2] },
  { value: "funnels", label: "Funnels", icon: FunnelIcon, sections: [3, 4, 5] },
  { value: "income", label: "Income", icon: WalletIcon, sections: [6, 7, 8] },
  { value: "lost", label: "Lost & follow-ups", icon: UserXIcon, sections: [9, 10] },
]

type Group = { n: number; title: string; rows: PeriodRow[] }

/** Splits the flat row list at its "N. Title" header rows. */
function groupRows(rows: PeriodRow[]): Group[] {
  const groups: Group[] = []
  for (const r of rows) {
    if (r.header) {
      const m = /^(\d+)\.\s+(.*)$/.exec(r.label)
      groups.push({ n: m ? Number(m[1]) : groups.length + 1, title: m ? m[2] : r.label, rows: [] })
    } else groups.at(-1)?.rows.push(r)
  }
  return groups
}

const dir = (n: number): "up" | "down" | "flat" => (n > 0 ? "up" : n < 0 ? "down" : "flat")
const sign = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "")

/** One "change" figure: % change for counts and money, percentage points for rates, the absolute change when last month was zero. */
function Change({ r }: { r: PeriodRow }) {
  if (r.change === null || r.change === undefined) return <span className="text-muted-foreground">—</span>
  if (r.fmt === "pct") return <DeltaText direction={dir(r.change)} text={`${sign(r.change)}${Math.abs(r.change).toFixed(1)} pp`} />
  if (r.changePct !== null && r.changePct !== undefined)
    return <DeltaText direction={dir(r.changePct)} text={formatSignedPct(r.changePct)} />
  return <DeltaText direction={dir(r.change)} text={`${sign(r.change)}${formatValue(Math.abs(r.change), r.fmt)}`} />
}

const dash = (v: number | null | undefined, fmt: PeriodRow["fmt"]) =>
  v === null || v === undefined ? <span className="text-muted-foreground">—</span> : formatValue(v, fmt)

function GroupTable({
  groups,
  labels,
  showTitles,
}: {
  groups: Group[]
  labels: { current: string; previous: string }
  showTitles: boolean
}) {
  return (
    <div className="rounded-xl border bg-card px-2 py-2 shadow-card">
      <Table stack>
        <TableHeader>
          <TableRow>
            <TableHead scope="col" className="px-2 sm:px-4 min-w-56">
              Metric
            </TableHead>
            <TableHead scope="col" className="px-2 sm:px-4 text-right">
              {labels.current}
            </TableHead>
            <TableHead scope="col" className="px-2 sm:px-4 text-right">
              {labels.previous}
            </TableHead>
            <TableHead scope="col" className="px-2 sm:px-4 text-right">
              Change
            </TableHead>
            <TableHead scope="col" className="px-2 sm:px-4 text-right">
              Quarter to date
            </TableHead>
            <TableHead scope="col" className="px-2 sm:px-4 text-right">
              FY to date
            </TableHead>
          </TableRow>
        </TableHeader>
        {groups.map((g) => (
          <TableBody key={g.n}>
            {showTitles && (
              <tr>
                <th
                  colSpan={6}
                  scope="colgroup"
                  className="px-4 pt-5 pb-2 text-left text-overline font-medium text-muted-foreground uppercase"
                >
                  {g.title}
                </th>
              </tr>
            )}
            {g.rows.map((r, i) =>
              r.fmt === "text" ? (
                <TableRow key={i} className="hover:bg-transparent">
                  <TableCell colSpan={6} className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-muted-foreground">
                    {r.label}
                  </TableCell>
                </TableRow>
              ) : (
                <TableRow key={i}>
                  <TableCell
                    className={cn(
                      "h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5",
                      "whitespace-normal",
                      r.indent === 2 ? "pl-9 text-muted-foreground" : "font-medium",
                    )}
                  >
                    {r.label}
                    {r.note && <div className="text-caption font-normal text-muted-foreground">{r.note}</div>}
                  </TableCell>
                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right font-semibold">
                    {dash(r.current, r.fmt)}
                  </TableCell>
                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right text-muted-foreground">
                    {dash(r.previous, r.fmt)}
                  </TableCell>
                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right">
                    <Change r={r} />
                  </TableCell>
                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right">{dash(r.qtd, r.fmt)}</TableCell>
                  <TableCell className="h-10 px-2 py-2 sm:h-11 sm:px-4 sm:py-2.5 text-right">{dash(r.ytd, r.fmt)}</TableCell>
                </TableRow>
              ),
            )}
          </TableBody>
        ))}
      </Table>
    </div>
  )
}

/** Monthly MIS detail: the ten report sections, grouped into five tabs instead of one long table. */
export function MonthlySections({ rows, labels }: { rows: PeriodRow[]; labels: { current: string; previous: string } }) {
  const groups = groupRows(rows)
  const tabs = TABS.map((t) => ({ ...t, groups: groups.filter((g) => t.sections.includes(g.n)) })).filter((t) => t.groups.length)
  return (
    <Tabs defaultValue={tabs[0]?.value} className="flex min-w-0 flex-col gap-4">
      <div className="overflow-x-auto">
        <TabsList
          aria-label="Monthly MIS sections"
          className="inline-flex gap-1 rounded-full border border-border bg-card p-1 shadow-card max-sm:grid max-sm:grid-cols-2 max-sm:rounded-3xl max-sm:[&>*]:h-11 max-sm:[&>:first-child]:col-span-full"
        >
          {tabs.map((t) => (
            <TabsTab
              key={t.value}
              value={t.value}
              className="inline-flex h-9 min-w-0 cursor-default items-center justify-center gap-2 rounded-full px-3 text-label whitespace-nowrap text-muted-foreground transition-colors outline-none select-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 aria-selected:bg-primary aria-selected:text-primary-foreground aria-selected:hover:bg-primary sm:px-4"
            >
              <TabsTabIcon className="hidden sm:inline-flex">
                <t.icon className="size-4" />
              </TabsTabIcon>
              {t.label}
            </TabsTab>
          ))}
        </TabsList>
      </div>
      {tabs.map((t) => (
        <TabsPanel key={t.value} value={t.value} className="min-w-0">
          <GroupTable groups={t.groups} labels={labels} showTitles={t.groups.length > 1} />
        </TabsPanel>
      ))}
    </Tabs>
  )
}
