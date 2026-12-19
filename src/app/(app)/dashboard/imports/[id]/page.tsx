import { Suspense } from "react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { eq } from "drizzle-orm"
import { ArrowLeftIcon, DownloadIcon, InfoIcon, TriangleAlertIcon } from "lucide-react"
import Link from "next/link"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { BATCH_STATUS_LABEL, BatchStatusBadge } from "@/components/status-badge"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import * as s from "@/db/schema"
import { formatDate, today as todayFn } from "@/lib/dates"
import { DATA_TYPE_LABEL, type DataType } from "@/lib/domain"
import { FIELDS } from "@/lib/imports/fields"
import { can } from "@/lib/permissions"
import { requirePage } from "@/lib/session"
import { BatchRows, CancelBatchButton, ResumeImportButton } from "./batch-rows"

export const metadata: Metadata = { title: "Import details" }

const STATUS_CHIP = { committed: "success", staged: "warning", failed: "destructive", committing: undefined, cancelled: undefined } as const

type Props = { params: Promise<{ id: string }> }

export default function BatchPage(props: Props) {
  return (
    <Suspense fallback={<PageSkeleton cards={4} charts={1} />}>
      <Content {...props} />
    </Suspense>
  )
}

async function Content({ params }: Props) {
  const user = await requirePage("reports:view")
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound()
  const [row] = await withActiveOrganisationContext(user.id, user.activeOrganisationId, (tx) =>
    tx
      .select({ b: s.importBatches, by: s.user.name })
      .from(s.importBatches)
      .leftJoin(s.user, eq(s.user.id, s.importBatches.uploadedBy))
      .where(eq(s.importBatches.id, id)),
  )
  if (!row) notFound()
  const b = row.b
  const dt = b.dataType as DataType
  const labels = Object.fromEntries(FIELDS[dt]?.map((f) => [f.key, f.label]) ?? [])
  const info: [string, React.ReactNode][] = [
    ["Data type", DATA_TYPE_LABEL[dt] ?? b.dataType],
    ["Status", <BatchStatusBadge key="s" status={b.status} />],
    ["Data as of", formatDate(b.reportingDate)],
    [
      "Uploaded",
      `${b.uploadedAt.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })} by ${row.by ?? "unknown"}`,
    ],
    [
      "Saved",
      b.committedAt
        ? b.committedAt.toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })
        : "—",
    ],
    ["Worksheet", b.sheetName ?? "—"],
    ["File size", `${(b.fileSize / 1024).toFixed(1)} KB`],
    [
      "File fingerprint (SHA-256)",
      <code key="h" className="font-mono text-xs break-all">
        {b.fileHash}
      </code>,
    ],
  ]
  const counts: [string, number][] = [
    ["Rows", b.totalRows],
    ["New", b.newRows],
    ["Updates", b.updatedRows],
    ["Unchanged", b.unchangedRows],
    ["Needs decision", b.reviewRows],
    ["Duplicates", b.duplicateRows],
    ["Errors", b.rejectedRows],
  ]
  return (
    <PageContainer>
      <PageHero
        eyebrow={`${DATA_TYPE_LABEL[dt] ?? b.dataType} · uploaded ${formatDate(todayFn("Asia/Kolkata", b.uploadedAt))}`}
        title={b.originalFilename}
        chips={
          <>
            <HeroChip
              label="Status"
              value={BATCH_STATUS_LABEL[b.status] ?? b.status}
              tone={STATUS_CHIP[b.status as keyof typeof STATUS_CHIP]}
            />
            <HeroChip label="Data as of" value={formatDate(b.reportingDate)} />
            <HeroChip label="Rows" value={b.totalRows.toLocaleString("en-IN")} />
          </>
        }
        filters={
          <Button nativeButton={false} variant="outline" render={<Link href="/dashboard/imports/history" />}>
            <ArrowLeftIcon />
            Import history
          </Button>
        }
        action={
          can(user.role, "imports:manage") ? (
            <Button nativeButton={false} size="lg" render={<a href={`/api/imports/${b.id}/file`} />}>
              <DownloadIcon />
              Original file
            </Button>
          ) : undefined
        }
      />
      <div className="-mt-2 flex flex-wrap items-center gap-2">
        <p className="mr-auto max-w-3xl text-body-sm text-muted-foreground">
          Everything about this upload: what was read, what changed and which rows were not imported.
        </p>
        {/* Raw rows of the file: same permission as the original file (imports:manage), enforced again by the API. */}
        {(b.rejectedRows > 0 || b.duplicateRows > 0 || b.reviewRows > 0) && can(user.role, "imports:manage") && (
          <Button nativeButton={false} variant="outline" size="sm" render={<a href={`/api/imports/${b.id}/rejected`} />}>
            <DownloadIcon />
            Rows not imported
          </Button>
        )}
        {b.status === "committing" && can(user.role, "imports:manage") && <ResumeImportButton batchId={b.id} />}
        {b.status === "staged" && can(user.role, "imports:manage") && <CancelBatchButton batchId={b.id} />}
      </div>
      {b.status === "staged" && (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertDescription>
            <span>
              <strong>This import was never confirmed.</strong> Nothing from it is in the reports. Upload the file again to finish it, or
              cancel it.
            </span>
          </AlertDescription>
        </Alert>
      )}
      {b.status === "committing" && (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertDescription>
            This import was interrupted while saving. Completed chunks are preserved; use Resume import to continue safely.
          </AlertDescription>
        </Alert>
      )}
      {b.status === "failed" && (
        <Alert variant="destructive">
          <InfoIcon />
          <AlertDescription>
            Validation or staging failed before rows were committed. Check the error below and upload the file again.
          </AlertDescription>
        </Alert>
      )}
      <Card>
        <CardHeader>
          <CardTitle>What this import did</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {counts.map(([k, v]) => (
              <div key={k} className="rounded-lg bg-muted p-4">
                <dt className="text-caption text-muted-foreground">{k}</dt>
                <dd className="mt-1 text-kpi-sm tabular-nums">{v.toLocaleString("en-IN")}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Upload details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-3 text-body-sm">
              {info.map(([k, v]) => (
                <div key={k} className="grid grid-cols-[140px_1fr] gap-2">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="min-w-0">{v}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Column matching used</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="grid gap-1 sm:grid-cols-2">
              {Object.entries(b.columnMap).map(([k, h]) => (
                <div key={k}>
                  <span className="text-muted-foreground">{labels[k] ?? k}:</span> {h}
                </div>
              ))}
            </div>
            <p className="text-muted-foreground">
              Date format {b.dateFormat}
              {b.defaultCurrency ? ` · default currency ${b.defaultCurrency}` : ""}
              {b.unmappedColumns.length ? ` · extra columns kept: ${b.unmappedColumns.join(", ")}` : ""}
            </p>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Rows</CardTitle>
        </CardHeader>
        <CardContent>
          <BatchRows batchId={b.id} />
        </CardContent>
      </Card>
    </PageContainer>
  )
}
