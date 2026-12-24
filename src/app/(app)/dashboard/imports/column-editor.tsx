"use client"

/** "Something in the wrong place?": the only screen with column names on it. Nobody has to open it. */
import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { showValue } from "@/lib/dates"
import { FIELDS } from "@/lib/imports/fields"
import { answerOf } from "@/lib/use-action"
import { saveColumnMapping } from "./actions"
import type { DateOrder, Section } from "./import-sections"

const NONE = "__none__"
const DATE_LABEL: Record<DateOrder, string> = {
  DMY: "Day/Month/Year (18/11/2026)",
  MDY: "Month/Day/Year (11/18/2026)",
  YMD: "Year-Month-Day (2026-11-18)",
}

export function ColumnEditor({
  section,
  currencies,
  canSave,
  onBack,
  onDone,
}: {
  section: Section
  currencies: string[]
  canSave: boolean
  onBack: () => void
  onDone: (change: Pick<Section, "map" | "dateFormat" | "currency">) => void
}) {
  const type = section.type!
  const { headers, sample } = section.sheet
  const [map, setMap] = useState(section.map)
  const [dateFormat, setDateFormat] = useState<DateOrder>(section.dateFormat)
  const [currency, setCurrency] = useState(section.currency)
  const [showAll, setShowAll] = useState(false)
  const [name, setName] = useState("")
  const money = type === "income" || type === "targets"
  const missing = FIELDS[type].filter((f) => f.required && !map[f.key])
  const unused = headers.filter((h) => !Object.values(map).includes(h))

  function choose(field: string, header: string | null) {
    setMap((m) => {
      // One column fills one place: choosing it here takes it away from where it was.
      const next = Object.fromEntries(Object.entries(m).filter(([k, h]) => k !== field && h !== header))
      if (header) next[field] = header
      return next
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-section-title">Where does each column go?</CardTitle>
        <CardDescription>Change only what is wrong.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {missing.length > 0 && (
          <p role="status" className="rounded-lg bg-warning/10 p-3 text-sm">
            We still need: <strong>{missing.map((f) => f.label).join(", ")}</strong>. Choose the column below. If your file does not have
            it, add it in Excel and upload again.
          </p>
        )}
        <ul className="divide-y">
          {FIELDS[type]
            .filter((f) => showAll || map[f.key] || f.required)
            .map((f) => {
              const header = map[f.key]
              const example = header ? sample.map((r) => r[header]).find((v) => v !== null && v !== undefined) : undefined
              return (
                <li key={f.key} className="grid items-center gap-2 py-3 sm:grid-cols-2">
                  <div>
                    <span className="font-medium">{f.label}</span>
                    {example !== undefined && <span className="block truncate text-xs text-muted-foreground">{showValue(example)}</span>}
                  </div>
                  <Select value={header ?? NONE} onValueChange={(v) => choose(f.key, v === NONE ? null : (v as string))}>
                    <SelectTrigger className="min-h-11 w-full" aria-label={`Column for ${f.label}`}>
                      <SelectValue>{header ?? "Not chosen"}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>Not chosen</SelectItem>
                      {headers.map((h) => (
                        <SelectItem key={h} value={h}>
                          {h}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </li>
              )
            })}
        </ul>
        <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Show less" : "Show everything"}
        </Button>
        {unused.length > 0 && <p className="text-caption text-muted-foreground">Kept as extra details: {unused.join(", ")}.</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel>How dates are written</FieldLabel>
            <Select value={dateFormat} onValueChange={(v) => setDateFormat(v as DateOrder)}>
              <SelectTrigger className="min-h-11 w-full" aria-label="How dates are written">
                <SelectValue>{DATE_LABEL[dateFormat]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(DATE_LABEL) as DateOrder[]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {DATE_LABEL[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>Real Excel dates are always read correctly.</FieldDescription>
          </Field>
          {money && (
            <Field>
              <FieldLabel>Currency when the file has none</FieldLabel>
              <Select value={currency ?? NONE} onValueChange={(v) => setCurrency(v === NONE ? null : (v as string))}>
                <SelectTrigger className="min-h-11 w-full" aria-label="Currency when the file has none">
                  <SelectValue>{currency ?? "Not chosen"}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Not chosen</SelectItem>
                  {currencies.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
        </div>
        {canSave && (
          <div className="flex flex-wrap items-end gap-2">
            <Field className="max-w-xs">
              <FieldLabel htmlFor="mapname">Remember for next time (optional)</FieldLabel>
              <Input id="mapname" placeholder="e.g. Weekly list" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Button
              variant="outline"
              disabled={!name.trim()}
              onClick={async () => {
                const res = await answerOf(() =>
                  saveColumnMapping({ dataType: type, name, columnMap: map, dateFormat, defaultCurrency: currency }),
                )
                if (res.ok) toast.success("Remembered.", { description: "Files with the same columns will match by themselves." })
                else toast.error(res.error)
              }}
            >
              Remember
            </Button>
          </div>
        )}
      </CardContent>
      <CardFooter className="justify-between gap-2">
        <Button variant="ghost" className="min-h-11" onClick={onBack}>
          Back
        </Button>
        <Button size="lg" className="min-h-12" disabled={missing.length > 0} onClick={() => onDone({ map, dateFormat, currency })}>
          Check again
        </Button>
      </CardFooter>
    </Card>
  )
}
