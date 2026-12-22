"use client"

import { answerOf } from "@/lib/use-action"
import { useEffect, useState } from "react"
import { toast } from "sonner"
import { ROW_RESULT_TONE, ROW_STATUS_TONE, StatusBadge } from "@/components/status-badge"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { formatDate, showValue } from "@/lib/dates"
import { cancelImport, getPreviewRows, resumeImport, type PreviewRow } from "../actions"

const TABS: [string, string][] = [
  ["all", "All"],
  ["new", "New"],
  ["update", "Updates"],
  ["unchanged", "Unchanged"],
  ["possible_duplicate", "Needs decision"],
  ["duplicate_in_file", "Duplicates"],
  ["invalid", "Errors"],
]

const RESULT: Record<string, string> = {
  inserted: "Added",
  updated: "Updated",
  unchanged: "Unchanged",
  skipped: "Skipped",
  rejected: "Not imported",
}

export function ResumeImportButton({ batchId }: { batchId: string }) {
  const [busy, setBusy] = useState(false)
  return (
    <Button
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        const r = await answerOf(() => resumeImport(batchId), 5 * 60_000)
        setBusy(false)
        if (r.ok) {
          toast.success(
            r.data.complete
              ? `Import completed: ${r.data.inserted} added, ${r.data.updated} updated.`
              : `Import progress saved: ${r.data.inserted + r.data.updated + r.data.unchanged + r.data.skipped + r.data.rejected} rows processed. Resume again to continue.`,
          )
        } else toast.error(r.error)
      }}
    >
      {busy ? <Spinner /> : null}
      {busy ? "Resuming…" : "Resume import"}
    </Button>
  )
}

export function BatchRows({ batchId }: { batchId: string }) {
  const [tab, setTab] = useState("all")
  const [rows, setRows] = useState<PreviewRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    answerOf(() => getPreviewRows({ batchId, status: tab === "all" ? null : tab })).then((r) => {
      if (!live) return
      // A failed read is not an empty group: "No rows in this group" was shown for both, and a lost answer loaded for ever.
      setError(r.ok ? null : r.error)
      setRows(r.ok ? r.data : [])
    })
    return () => {
      live = false
    }
  }, [batchId, tab])
  return (
    <div className="space-y-3">
      <Tabs
        value={tab}
        onValueChange={(v) => {
          setRows(null)
          setTab(v as string)
        }}
      >
        <TabsList className="flex h-auto flex-wrap rounded-2xl" aria-label="Filter rows by result">
          {TABS.map(([v, l]) => (
            <TabsTrigger key={v} value={v}>
              {l}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className="max-h-[560px] overflow-auto">
        <Table>
          <TableHeader className="sticky top-0 z-10">
            <TableRow>
              <TableHead>Row</TableHead>
              <TableHead>Record</TableHead>
              <TableHead className="hidden md:table-cell">Date</TableHead>
              <TableHead>Result</TableHead>
              <TableHead>Notes</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows === null ? (
              <TableRow>
                <TableCell colSpan={5} className="h-24 text-center">
                  <Spinner className="mx-auto" />
                </TableCell>
              </TableRow>
            ) : rows.length ? (
              rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="align-top tabular-nums">{r.rowNumber}</TableCell>
                  <TableCell className="max-w-56 align-top whitespace-normal">
                    <div className="font-medium">{r.name ?? "—"}</div>
                    {r.externalId && <div className="font-mono text-xs text-muted-foreground">{r.externalId}</div>}
                  </TableCell>
                  <TableCell className="hidden align-top md:table-cell">{r.date ? formatDate(r.date) : "—"}</TableCell>
                  <TableCell className="align-top">
                    <StatusBadge tone={r.result ? (ROW_RESULT_TONE[r.result] ?? "neutral") : (ROW_STATUS_TONE[r.status] ?? "neutral")}>
                      {r.result ? RESULT[r.result] : r.status.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())}
                    </StatusBadge>
                  </TableCell>
                  <TableCell className="max-w-md align-top text-xs whitespace-normal">
                    {r.changes &&
                      Object.entries(r.changes).map(([k, c]) => (
                        <div key={k}>
                          <span className="text-muted-foreground">{k.replace(/_/g, " ")}:</span> {showValue(c.from ?? "empty")} →{" "}
                          {showValue(c.to ?? "empty")}
                        </div>
                      ))}
                    {r.issues.map((i, j) => (
                      <div key={j} className={i.severity === "error" ? "text-destructive" : "text-muted-foreground"}>
                        {i.message}
                      </div>
                    ))}
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={5} className="h-24 text-center text-muted-foreground">
                  {error ? <span role="alert">{error}</span> : "No rows in this group."}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      {rows?.length === 200 && <p className="text-caption text-muted-foreground">Showing the first 200 rows.</p>}
    </div>
  )
}

export function CancelBatchButton({ batchId }: { batchId: string }) {
  const [busy, setBusy] = useState(false)
  return (
    <Button
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        const r = await answerOf(() => cancelImport(batchId))
        setBusy(false)
        if (r.ok) {
          toast("Import cancelled.", { description: "Nothing was saved." })
          // No router.refresh(): the action's revalidatePath already sends this page's fresh content back with its response (double refresh = slow save).
        } else toast.error(r.error)
      }}
    >
      {busy && <Spinner />}
      Cancel this import
    </Button>
  )
}
