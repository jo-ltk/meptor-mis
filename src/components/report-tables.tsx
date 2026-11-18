import { DeltaText } from "@/components/dashboard/delta-pill"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { formatSignedPct, formatValue } from "@/lib/format"
import type { PeriodRow, ReportSection } from "@/lib/reporting/reports"

export function SectionTable({ section }: { section: ReportSection }) {
  const platform = section.kind === "platform"
  return (
    <Card className="break-inside-avoid">
      <CardHeader>
        <CardTitle>{section.title}</CardTitle>
        {section.note && <CardDescription>{section.note}</CardDescription>}
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Metric</TableHead>
              {platform && (
                <>
                  <TableHead className="text-right">Google</TableHead>
                  <TableHead className="text-right">Meta</TableHead>
                  <TableHead className="text-right">Other</TableHead>
                </>
              )}
              <TableHead className="text-right">{platform ? "Total" : "Value"}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {section.rows.map((r, i) => (
              <TableRow key={i}>
                <TableCell className={r.indent ? "pl-8 whitespace-normal text-muted-foreground" : "font-medium whitespace-normal"}>{r.label}</TableCell>
                {platform && (
                  <>
                    <TableCell className="text-right">{formatValue(r.google, r.fmt)}</TableCell>
                    <TableCell className="text-right">{formatValue(r.meta, r.fmt)}</TableCell>
                    <TableCell className="text-right">{formatValue(r.other, r.fmt)}</TableCell>
                  </>
                )}
                <TableCell className="text-right font-semibold">{formatValue(r.total, r.fmt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

const dir = (n: number): "up" | "down" | "flat" => (n > 0 ? "up" : n < 0 ? "down" : "flat")

export function PeriodTable({ rows, labels }: { rows: PeriodRow[]; labels: { current: string; previous: string; qtd: string; ytd: string } }) {
  return (
    <Card>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="min-w-64">Metric</TableHead>
              <TableHead className="text-right">{labels.current}</TableHead>
              <TableHead className="text-right">{labels.previous}</TableHead>
              <TableHead className="text-right">Change</TableHead>
              <TableHead className="text-right">Change %</TableHead>
              <TableHead className="text-right">{labels.qtd}</TableHead>
              <TableHead className="text-right">{labels.ytd}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) =>
              r.header ? (
                <TableRow key={i} className="border-b-0 hover:bg-transparent">
                  <TableCell colSpan={7} className="h-auto pt-6 pb-2 text-overline text-muted-foreground uppercase">
                    {r.label}
                  </TableCell>
                </TableRow>
              ) : (
                <TableRow key={i}>
                  <TableCell className={r.indent === 2 ? "pl-10 whitespace-normal text-muted-foreground" : "pl-5 whitespace-normal"}>
                    {r.label}
                    {r.note && <div className="text-caption text-muted-foreground">{r.note}</div>}
                  </TableCell>
                  <TableCell className="text-right font-semibold">{formatValue(r.current, r.fmt)}</TableCell>
                  <TableCell className="text-right">{formatValue(r.previous, r.fmt)}</TableCell>
                  <TableCell className="text-right">
                    {r.change === null || r.change === undefined ? (
                      "—"
                    ) : (
                      <DeltaText direction={dir(r.change)} text={`${r.change > 0 ? "+" : r.change < 0 ? "−" : ""}${formatValue(Math.abs(r.change), r.fmt === "pct" ? "money" : r.fmt)}`} />
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {r.changePct === null || r.changePct === undefined ? "—" : <DeltaText direction={dir(r.changePct)} text={formatSignedPct(r.changePct)} />}
                  </TableCell>
                  <TableCell className="text-right">{r.qtd === null || r.qtd === undefined ? "—" : formatValue(r.qtd, r.fmt)}</TableCell>
                  <TableCell className="text-right">{r.ytd === null || r.ytd === undefined ? "—" : formatValue(r.ytd, r.fmt)}</TableCell>
                </TableRow>
              )
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}
