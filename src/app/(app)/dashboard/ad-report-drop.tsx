"use client"

import { useState } from "react"
import { Button } from "@ui-sdk/react/button"
import { FileInput, FileInputDropzone, FileInputTrigger } from "@ui-sdk/react/file-input"
import { FileSpreadsheetIcon, LoaderCircleIcon } from "lucide-react"
import { toast } from "sonner"
import { confirmLargeMoney } from "@/components/form/confirm-large-money"
import { RecordDialog } from "@/components/records/record-dialog"
import { buttonVariants } from "@/components/ui/button"
import type { ReportMonth } from "@/lib/ads/report"
import type { SpendEntry } from "@/lib/ads/spend-changes"
import { formatMonth, formatRangeShort } from "@/lib/dates"
import { formatMoney } from "@/lib/format"
import { LARGE_AD_SPEND } from "@/lib/money-input"
import { answerOf } from "@/lib/use-action"
import { readAdsReportFile, saveAdsReport } from "./ad-spend-actions"
import { Buttons, Problem } from "./leads/lead-dialogs"

/** Drop the report from the ads account: every month in it is read, shown next to what is there now, and saved with one press. */
export function AdReportDrop({
  platform,
  label,
  currency,
  known,
  onOther,
  onSaved,
}: {
  platform: "google" | "meta"
  label: string
  currency: string
  known: ReadonlyMap<string, SpendEntry>
  /** Typing a month that is not among the tiles. */
  onOther: () => void
  onSaved: (months: ReportMonth[]) => void
}) {
  const [reading, setReading] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [found, setFound] = useState<{ file: string; months: ReportMonth[] } | null>(null)
  const [saving, setSaving] = useState(false)
  const money = (n: number) => formatMoney(n, currency)

  async function read(file: File) {
    const form = new FormData()
    form.set("platform", platform)
    form.set("file", file)
    setReading(true)
    setProblem(null)
    const r = await answerOf(() => readAdsReportFile(form))
    setReading(false)
    if (r.ok) setFound({ file: file.name, months: r.data })
    else setProblem(r.error)
  }
  async function save(months: ReportMonth[]) {
    if (!(await confirmLargeMoney(months.map((m) => m.amount), LARGE_AD_SPEND))) return
    setSaving(true)
    setProblem(null)
    const r = await answerOf(() =>
      saveAdsReport({ platform, months: months.map((m) => ({ periodStart: `${m.month}-01`, amount: m.amount })) }),
    )
    setSaving(false)
    if (!r.ok) return setProblem(r.error)
    onSaved(months)
    setFound(null)
    toast.success(
      months.length === 1
        ? `${label} spend for ${formatMonth(months[0].month)} saved.`
        : `${label} spend saved for ${months.length} months.`,
    )
  }

  return (
    <div className="grid gap-2">
      <FileInput
        // One file at a time, and the same one can be dropped again after a correction.
        value={[]}
        accept={[".csv", ".xlsx"]}
        maxSize={1_500_000}
        disabled={reading}
        onValueChange={([file]) => file && void read(file)}
        onReject={([bad]) =>
          setProblem(
            bad.reasons.includes("file-size")
              ? "This file is larger than 1.5 MB. Download the report by month."
              : "Drop the report as an Excel (.xlsx) or CSV file.",
          )
        }
      >
        <FileInputDropzone className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-dashed border-border p-3 transition-colors data-dragging:border-primary data-dragging:bg-primary/5">
          {reading ? (
            <LoaderCircleIcon aria-hidden className="size-5 shrink-0 animate-spin text-primary motion-reduce:animate-none" />
          ) : (
            <FileSpreadsheetIcon aria-hidden className="size-5 shrink-0 text-primary" />
          )}
          <p className="min-w-0 flex-1 basis-56 text-body-sm">
            <span className="font-medium">{reading ? "Reading the report…" : `Drop your ${label} report here`}</span>{" "}
            <span className="text-muted-foreground">and every month fills in. You check it first.</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <FileInputTrigger className={buttonVariants({ variant: "outline", size: "sm" })}>Choose report</FileInputTrigger>
            <Button className={buttonVariants({ variant: "ghost", size: "sm" })} onClick={onOther}>
              Another month
            </Button>
          </div>
        </FileInputDropzone>
      </FileInput>
      {!found && <Problem text={problem} />}
      {found && (
        <RecordDialog
          open
          size="sm"
          title={`Save this ${label} spend?`}
          description={found.file}
          onRequestClose={() => !saving && setFound(null)}
        >
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void save(found.months)
            }}
          >
            <ul className="divide-y divide-border rounded-xl border border-border" aria-label="Months in the report">
              {found.months.map((m) => {
                const now = known.get(m.month)?.amount
                return (
                  <li key={m.month} className="flex flex-wrap items-baseline justify-between gap-x-4 px-3.5 py-2.5">
                    <span>
                      {formatMonth(m.month)}
                      {m.part && <span className="block text-caption text-warning">Only {formatRangeShort(m.part)}</span>}
                    </span>
                    <span className="text-right tabular-nums">
                      <b>{money(m.amount)}</b>
                      {now !== undefined && now !== m.amount && (
                        <span className="block text-caption text-muted-foreground">replaces {money(now)}</span>
                      )}
                      {now === m.amount && <span className="block text-caption text-muted-foreground">no change</span>}
                    </span>
                  </li>
                )
              })}
            </ul>
            <Problem text={problem} />
            <Buttons pending={saving} disabled={false} onCancel={() => setFound(null)}>
              {found.months.length === 1 ? "Save this month" : `Save ${found.months.length} months`}
            </Buttons>
          </form>
        </RecordDialog>
      )}
    </div>
  )
}
