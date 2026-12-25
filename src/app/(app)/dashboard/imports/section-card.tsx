"use client"

/** One section on the "Look" step: how many go where, a peek at the first few, and everything else folded away. */
import { useState, type ReactNode } from "react"
import { toast } from "sonner"
import { confirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { showValue } from "@/lib/dates"
import { formatInt } from "@/lib/format"
import { answerOf } from "@/lib/use-action"
import { getPreviewRows, saveValueMappings, type PreviewRow } from "./actions"
import { counts, WORDS, wordFor, type Section } from "./import-sections"

export type StageOption = { id: number; leadType: string; label: string }
export type SourceOption = { id: number; name: string }

function Fold({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="rounded-lg border px-3">
      <summary className="flex min-h-11 cursor-pointer items-center font-medium">{title}</summary>
      <div className="space-y-3 pb-3 text-sm">{children}</div>
    </details>
  )
}

function toggled(set: Set<number>, id: number) {
  const next = new Set(set)
  if (!next.delete(id)) next.add(id)
  return next
}

/** One person or company as a friendly card: the four things staff look for. */
function Peek({ row }: { row: PreviewRow }) {
  const facts = [row.phone, row.role, row.place].filter(Boolean)
  return (
    <li className="rounded-lg border p-3">
      <p className="font-medium break-words">{row.name ?? "—"}</p>
      <p className="text-sm break-words text-muted-foreground">{facts.length ? facts.join(" · ") : (row.detail ?? "Only a name")}</p>
    </li>
  )
}

export function SectionCard({
  section,
  sheetLabel,
  stages,
  sources,
  canMapValues,
  onChange,
  onChangeType,
  onEditColumns,
  onCheckAgain,
}: {
  section: Section
  /** Worksheet name, when the file has several. */
  sheetLabel: string | null
  stages: StageOption[]
  sources: SourceOption[]
  canMapValues: boolean
  onChange: (change: Partial<Section>) => void
  onChangeType: (() => void) | null
  onEditColumns: () => void
  onCheckAgain: () => void
}) {
  const [showAll, setShowAll] = useState(false)
  const [loading, setLoading] = useState(false)
  const [words, setWords] = useState<Record<string, string>>({})
  const type = section.type!
  const place = WORDS[type].place

  if (!section.review) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-section-title">{sheetLabel ?? place}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p role="alert" className="text-destructive">
            {section.error ?? "This sheet could not be checked."}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="min-h-11" onClick={onCheckAgain}>
              Try again
            </Button>
            <Button variant="ghost" className="min-h-11" onClick={onEditColumns}>
              Fix the columns
            </Button>
          </div>
        </CardContent>
      </Card>
    )
  }

  const { batch, alreadyHere, unknownStages, unknownSources, issueSummary } = section.review
  const n = counts(section)
  const { rows, picked } = section
  const adding = rows.filter((r) => r.status === "new" || picked.has(r.id))
  const matches = rows.filter((r) => r.status === "possible_duplicate")
  const here = matches.filter((r) => r.alreadyHere)
  const again = matches.filter((r) => !r.alreadyHere)
  const invalid = rows.filter((r) => r.status === "invalid")
  const updates = rows.filter((r) => r.status === "update")
  const notes = issueSummary.filter(
    (i) => i.severity === "warning" && !["missing_id", "already_here", "possible_duplicate"].includes(i.code),
  )
  const unknown = [
    ...unknownStages.map((u) => ({ ...u, kind: "stage" as const })),
    ...unknownSources.map((u) => ({ ...u, kind: "source" as const })),
  ]

  async function loadMore(status: string) {
    setLoading(true)
    const res = await answerOf(() =>
      getPreviewRows({ batchId: section.batchId!, status, offset: rows.filter((r) => r.status === status).length }),
    )
    setLoading(false)
    if (!res.ok) return toast.error(res.error)
    const have = new Set(rows.map((r) => r.id))
    onChange({ rows: [...rows, ...res.data.filter((r) => !have.has(r.id))] })
  }
  const more = (status: string, total: number) =>
    rows.filter((r) => r.status === status).length < total && (
      <Button variant="outline" size="sm" className="min-h-11" disabled={loading} onClick={() => void loadMore(status)}>
        Show more
      </Button>
    )

  async function saveWords() {
    const chosen = (kind: string) =>
      Object.entries(words).flatMap(([k, id]) => (k.startsWith(`${kind}:`) ? [{ value: k.slice(kind.length + 1), id: Number(id) }] : []))
    const res = await answerOf(
      () =>
        saveValueMappings({
          dataType: type,
          stages: chosen("stage").map(({ value, id }) => ({ value, stageId: id })),
          sources: chosen("source").map(({ value, id }) => ({ value, sourceId: id })),
        }),
      60_000,
    )
    if (!res.ok) return toast.error(res.error)
    setWords({})
    onCheckAgain()
  }

  /** Counting the same money twice is asked about, not one press like an ordinary row. */
  const pick = async (r: PreviewRow) => {
    if (type === "income" && !picked.has(r.id)) {
      const sure = await confirmDialog({
        title: "Count this money twice?",
        description: `${r.name ?? "This row"} has the same date, amount and payment as another row in this file. Add it only if it is a separate payment.`,
        confirmLabel: "Yes, it is a separate payment",
        cancelLabel: "Keep it skipped",
      })
      if (!sure) return
    }
    onChange({ picked: toggled(picked, r.id) })
  }

  const matchRow = (r: PreviewRow) => {
    const added = picked.has(r.id)
    const add = type === "income" ? "Add as a second payment" : "Add"
    return (
      <li key={r.id} className="flex items-center justify-between gap-3">
        <span className="min-w-0 break-words">
          <span className="font-medium">{r.name ?? "—"}</span>
          <span className="block text-xs text-muted-foreground">
            {[r.phone, r.role].filter(Boolean).join(" · ")}
            {r.issues.some((i) => i.code === "already_here" || i.code === "possible_duplicate") && (
              <span className="block">{r.issues.find((i) => i.code === "already_here" || i.code === "possible_duplicate")!.message}</span>
            )}
          </span>
        </span>
        <Button
          variant="outline"
          size="sm"
          className="min-h-11 shrink-0"
          aria-pressed={added}
          aria-label={`${added ? "Leave out" : add}: ${r.name ?? "this row"}`}
          onClick={() => void pick(r)}
        >
          {added ? "Leave out" : add}
        </Button>
      </li>
    )
  }

  return (
    <Card>
      <CardHeader>
        {sheetLabel && <p className="text-xs text-muted-foreground">{sheetLabel}</p>}
        <CardTitle className="text-section-title">
          {n.add > 0
            ? `${formatInt(n.add)} new ${wordFor(type, n.add)}`
            : n.update > 0
              ? `${formatInt(n.update)} ${wordFor(type, n.update)} to update`
              : batch.invalid === batch.total
                ? "Nothing here can be added yet"
                : n.different > 0
                  ? "Nobody new here"
                  : "Everyone here is already in the MIS"}
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Goes to <strong className="font-medium text-foreground">{place}</strong>
          {onChangeType && (
            <Button variant="link" size="sm" className="ml-2 min-h-11 px-2" onClick={onChangeType}>
              Not right?
            </Button>
          )}
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        <ul className="flex flex-wrap gap-2 text-sm">
          {n.add > 0 && n.update > 0 && <li className="rounded-full bg-secondary px-3 py-1">{formatInt(n.update)} updated</li>}
          {n.here > 0 && <li className="rounded-full bg-muted px-3 py-1">{formatInt(n.here)} already here, skipped</li>}
          {n.different > 0 && <li className="rounded-full bg-muted px-3 py-1">{formatInt(n.different)} seen before, skipped</li>}
          {n.invalid > 0 && <li className="rounded-full bg-destructive/10 px-3 py-1 text-destructive">{formatInt(n.invalid)} to fix</li>}
        </ul>

        {adding.length > 0 && (
          <ul className="space-y-2">
            {(showAll ? adding : adding.slice(0, 3)).map((r) => (
              <Peek key={r.id} row={r} />
            ))}
          </ul>
        )}
        {adding.length > 3 && (
          <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setShowAll((v) => !v)}>
            {showAll ? "Show fewer" : "See more"}
          </Button>
        )}
        {showAll && more("new", batch.new)}

        {!section.sheet.dateFormatSure && section.dateFormat === "DMY" && (
          <p className="rounded-lg bg-warning/10 p-3 text-sm">
            Dates like 03/04/2026 are read as 3 April.{" "}
            <button type="button" className="min-h-11 font-medium underline underline-offset-4" onClick={onEditColumns}>
              Change
            </button>
          </p>
        )}

        {invalid.length > 0 && (
          <Fold title={`To fix (${formatInt(batch.invalid)})`}>
            <p className="text-muted-foreground">Fix these in Excel and upload the file again. Everyone already added is skipped.</p>
            <ul className="space-y-2">
              {invalid.map((r) => (
                <li key={r.id}>
                  <span className="font-medium">
                    Row {r.rowNumber}
                    {r.name ? ` · ${r.name}` : ""}
                  </span>
                  <span className="block text-muted-foreground">
                    {r.issues
                      .filter((i) => i.severity === "error")
                      .map((i) => i.message)
                      .join(" ")}
                  </span>
                </li>
              ))}
            </ul>
            {more("invalid", batch.invalid)}
            <Button
              nativeButton={false}
              variant="outline"
              size="sm"
              className="min-h-11"
              render={<a href={`/api/imports/${batch.id}/rejected`} />}
            >
              Download these rows
            </Button>
          </Fold>
        )}

        {here.length > 0 && (
          <Fold title={`${type === "income" ? "Entered twice" : "Already in the MIS"} (${formatInt(alreadyHere)})`}>
            <p className="text-muted-foreground">
              {type === "income"
                ? "Same date, amount and payment as another row in this file. We skip them, so nothing is counted twice."
                : `Same phone or email, and the same ${type === "candidate" ? "position" : "request"}. We skip them.`}
            </p>
            <ul className="space-y-3">{here.map(matchRow)}</ul>
            {more("possible_duplicate", batch.review)}
          </Fold>
        )}

        {again.length > 0 && (
          <Fold open title={`Seen before, but different (${formatInt(batch.review - alreadyHere)})`}>
            <p className="text-muted-foreground">
              Same phone or email with another name or position. We skip them. Press Add for each one you want.
            </p>
            <ul className="space-y-3">{again.map(matchRow)}</ul>
            {more("possible_duplicate", batch.review)}
          </Fold>
        )}

        {batch.update > 0 && (
          <Fold title={`Will change (${formatInt(batch.update)})`}>
            <div className="flex items-center gap-2">
              <Checkbox id={`upd-${batch.id}`} checked={section.applyUpdates} onCheckedChange={(v) => onChange({ applyUpdates: !!v })} />
              <Label htmlFor={`upd-${batch.id}`} className="font-normal">
                Update them. Empty cells never erase anything.
              </Label>
            </div>
            <ul className="space-y-2">
              {updates.map((r) => (
                <li key={r.id}>
                  <span className="font-medium">{r.name ?? "—"}</span>
                  {Object.entries(r.changes ?? {}).map(([k, c]) => (
                    <span key={k} className="block text-muted-foreground">
                      {k.replace(/_/g, " ")}: {showValue(c.from ?? "empty")} → {showValue(c.to ?? "empty")}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
            {more("update", batch.update)}
          </Fold>
        )}

        {(notes.length > 0 || batch.unmappedColumns.length > 0) && (
          <Fold title="What we filled in for you">
            <ul className="space-y-1.5 text-muted-foreground">
              {notes.map((i) => (
                <li key={i.code + i.field}>
                  {i.message}
                  {i.n > 1 ? ` (${formatInt(i.n)} rows)` : ""}
                </li>
              ))}
              {batch.unmappedColumns.length > 0 && <li>Kept as extra details: {batch.unmappedColumns.join(", ")}.</li>}
            </ul>
            {canMapValues && unknown.length > 0 && (
              <div className="space-y-2">
                <p>New words in your file. Tell us once and we remember:</p>
                {unknown.map((u) => {
                  const key = `${u.kind}:${u.value}`
                  const options =
                    u.kind === "stage"
                      ? stages.filter((s) => s.leadType === type).map((s) => ({ id: s.id, label: s.label }))
                      : sources.map((s) => ({ id: s.id, label: s.name }))
                  return (
                    <div key={key} className="grid items-center gap-2 sm:grid-cols-2">
                      <span>
                        &quot;{u.value}&quot; <span className="text-muted-foreground">({u.rows})</span>
                      </span>
                      <Select value={words[key] ?? ""} onValueChange={(v) => setWords((m) => ({ ...m, [key]: v as string }))}>
                        <SelectTrigger className="min-h-11 w-full" aria-label={`Meaning of ${u.value}`}>
                          <SelectValue placeholder="Means…">
                            {options.find((o) => String(o.id) === words[key])?.label ?? "Means…"}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {options.map((o) => (
                            <SelectItem key={o.id} value={String(o.id)}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )
                })}
                <Button variant="outline" className="min-h-11" disabled={!Object.keys(words).length} onClick={() => void saveWords()}>
                  Remember and check again
                </Button>
              </div>
            )}
          </Fold>
        )}

        <Button variant="ghost" size="sm" className="min-h-11" onClick={onEditColumns}>
          Something in the wrong place?
        </Button>
      </CardContent>
    </Card>
  )
}
