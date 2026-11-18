import Link from "next/link"
import { ArrowUpRightIcon, FileSpreadsheetIcon } from "lucide-react"
import type { Freshness } from "@/components/data-freshness"
import { EmptyState } from "@/components/empty-state"
import { StatusBadge } from "@/components/status-badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { daysBetween, formatDate, type ISODate } from "@/lib/dates"
import { DATA_TYPE_LABEL, type DataType } from "@/lib/domain"

function formatDateTime(v: Date | string, timeZone: string) {
  const d = typeof v === "string" ? new Date(v) : v
  if (Number.isNaN(d.getTime())) return "—"
  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone }).format(d)
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone }).format(d)
  return `${date}, ${time}`
}

/** The latest successful import per data type (what the reports on this page are built from). */
export function LatestImports({ imports, today, timeZone, canImport }: { imports: Freshness; today: ISODate; timeZone: string; canImport: boolean }) {
  const rows = [...imports].sort((a, b) => String(b.reportingDate).localeCompare(String(a.reportingDate)))
  return (
    <Card>
      <CardHeader>
        <CardTitle>Latest imports</CardTitle>
        <CardDescription>The newest saved file for each data type – the reports above are built from these.</CardDescription>
        <CardAction>
          <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/imports/history" />}>
            Import history
            <ArrowUpRightIcon />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        {rows.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Data type</TableHead>
                <TableHead>Data as of</TableHead>
                <TableHead className="hidden sm:table-cell">Saved</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const stale = daysBetween(r.reportingDate, today) > 8
                return (
                  <TableRow key={r.dataType}>
                    <TableCell className="font-medium">{DATA_TYPE_LABEL[r.dataType as DataType] ?? r.dataType}</TableCell>
                    <TableCell>{formatDate(r.reportingDate)}</TableCell>
                    <TableCell className="hidden text-muted-foreground sm:table-cell">{formatDateTime(r.committedAt, timeZone)}</TableCell>
                    <TableCell>
                      {stale ? <StatusBadge tone="warning">Out of date</StatusBadge> : <StatusBadge tone="success">Imported</StatusBadge>}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        ) : (
          <EmptyState
            bordered={false}
            icon={FileSpreadsheetIcon}
            title="No imports yet"
            description="Upload a candidate, employer or income sheet to start building reports."
            action={canImport && <Button nativeButton={false} render={<Link href="/imports" />}>Upload Excel</Button>}
          />
        )}
      </CardContent>
    </Card>
  )
}
