"use client"

import { DayInput } from "@/components/form/day-input"
import { useState } from "react"
import { useSearchParams } from "next/navigation"
import { ArrowDownIcon, ArrowUpIcon, LoaderCircleIcon, PlusIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { Switch, SwitchThumb } from "@ui-sdk/react/switch"
import { SubmitButton, TextField, ValidatedForm } from "@/components/form/form-kit"
import { Disclosure } from "@/components/sdk/disclosure"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DEFAULT_INVOICE_ISSUER, type AppSettings, type InvoiceIssuer } from "@/lib/config/defaults"
import { formatDate } from "@/lib/dates"
import { answerOf } from "@/lib/use-action"
import { BUSINESS_TYPES, COUNTRIES, companyProfileSchema, timeZoneList, type CompanyInput } from "@/lib/onboarding/model"
import {
  DATA_TYPE_LABEL,
  LEAD_TYPE_LABEL,
  LEAD_TYPES,
  LOOKUP_LIST_LABEL,
  LOOKUP_LISTS,
  PLATFORM_LABEL,
  PLATFORMS,
  STAGE_CATEGORY_LABEL,
  type DataType,
  type LeadType,
  type StageCategory,
} from "@/lib/domain"
import {
  addExchangeRate,
  addLookup,
  addSourceAlias,
  addStage,
  addStageAlias,
  deleteExchangeRate,
  deleteMapping,
  deleteSourceAlias,
  deleteStageAlias,
  moveStage,
  saveAiAssistantEnabled,
  saveInvoiceIssuer,
  saveOrganisationProfile,
  saveReportingSettings,
  saveSource,
  toggleLookup,
  updateStage,
} from "./actions"

type Stage = {
  id: number
  leadType: string
  key: string
  label: string
  rank: number | null
  category: string
  reportLabel: string | null
  dateField: string | null
  isActive: boolean
}
type Alias = { id: number; alias: string; stageId?: number; sourceId?: number }
type Source = { id: number; name: string; platform: string; isActive: boolean }
type Lookup = { id: number; list: string; value: string; isActive: boolean }
type Fx = {
  id: number
  fromCurrency: string
  toCurrency: string
  rate: number
  effectiveFrom: string
  verified: boolean
  source: string | null
}
type Mapping = { id: number; dataType: string; name: string; columns: number; updatedAt: string }

function useRun() {
  return async (p: Promise<{ ok: boolean; error?: string }>, msg = "Saved.") => {
    const r = await answerOf(() => p)
    if (!r.ok) toast.error(r.error)
    else {
      toast.success(msg)
      // No router.refresh(): the action's revalidatePath already sends this page's fresh content back with its response (double refresh = slow save).
    }
    return r.ok
  }
}

function AliasChips({ aliases, onDelete }: { aliases: Alias[]; onDelete: (id: number) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {aliases.map((a) => (
        <Badge key={a.id} variant="outline" className="gap-1 pr-1">
          {a.alias}
          <button
            type="button"
            aria-label={`Remove ${a.alias}`}
            onClick={() => onDelete(a.id)}
            className="-my-1 inline-flex size-6 items-center justify-center rounded-sm hover:bg-muted"
          >
            <XIcon className="size-3" />
          </button>
        </Badge>
      ))}
    </div>
  )
}

function InlineAdd({ placeholder, onAdd }: { placeholder: string; onAdd: (v: string) => Promise<boolean> }) {
  const [key, setKey] = useState(0)
  return (
    <ValidatedForm
      action={async (form) => {
        const value = String(form.get("value") ?? "")
        if (!value.trim()) return { error: "Enter a value." }
        if (await onAdd(value)) {
          setKey((k) => k + 1)
          return
        }
        return { error: "Could not add this value. Check it and try again." }
      }}
      errorTitle="Value not added"
      className="flex items-start gap-2"
    >
      <TextField key={key} name="value" label={placeholder} placeholder={placeholder} defaultValue="" className="min-w-0 flex-1" />
      {/* Lines up with the input under the label row (min-h-5 + gap-1.5); a spinner alone while saving, so it keeps its size. */}
      <SubmitButton pendingText="" className="mt-[1.625rem] size-11 shrink-0 rounded-lg px-0 sm:size-10">
        <PlusIcon />
        <span className="sr-only">Add</span>
      </SubmitButton>
    </ValidatedForm>
  )
}

/** Phones: stack each table row's cells vertically, with the column name above its field (cells carry data-label). */
const STACK =
  "max-sm:[&_thead]:hidden max-sm:[&_tbody_tr]:block max-sm:[&_tbody_tr]:py-3 max-sm:[&_td]:block max-sm:[&_td]:h-auto max-sm:[&_td]:w-full max-sm:[&_tbody_tr]:border-b max-sm:[&_tbody_tr]:border-border max-sm:[&_tbody_tr:last-child]:border-0 max-sm:[&_td]:border-0 max-sm:[&_td]:px-0 max-sm:[&_td]:py-1.5 max-sm:[&_td]:whitespace-normal " +
  "max-sm:[&_td[data-label]]:before:mb-1 max-sm:[&_td[data-label]]:before:block max-sm:[&_td[data-label]]:before:text-xs max-sm:[&_td[data-label]]:before:text-muted-foreground max-sm:[&_td[data-label]]:before:content-[attr(data-label)]"

function StageRow({ s, aliases, first, last }: { s: Stage; aliases: Alias[]; first: boolean; last: boolean }) {
  const run = useRun()
  const [label, setLabel] = useState(s.label)
  const [reportLabel, setReportLabel] = useState(s.reportLabel ?? "")
  const dirty = label !== s.label || reportLabel !== (s.reportLabel ?? "")
  return (
    <TableRow className={s.isActive ? "" : "opacity-60"}>
      <TableCell data-label="Order" className="w-20 align-top">
        {s.rank ? (
          <div className="flex items-center gap-1">
            <span className="w-5 tabular-nums">{s.rank}</span>
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={first}
              aria-label="Move up"
              onClick={() => run(moveStage({ id: s.id, direction: "up" }), "Order changed.")}
            >
              <ArrowUpIcon />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={last}
              aria-label="Move down"
              onClick={() => run(moveStage({ id: s.id, direction: "down" }), "Order changed.")}
            >
              <ArrowDownIcon />
            </Button>
          </div>
        ) : (
          <span className="text-xs text-muted-foreground">side</span>
        )}
      </TableCell>
      <TableCell data-label="Stage name" className="align-top">
        <Input className="min-w-40" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Stage name" />
        <div className="mt-1 text-xs text-muted-foreground">
          {STAGE_CATEGORY_LABEL[s.category as StageCategory]}
          {s.dateField ? ` · date column: ${s.dateField}` : ""}
        </div>
      </TableCell>
      <TableCell data-label="Row label in Weekly / Monthly MIS" className="align-top">
        <Input
          className="min-w-40"
          value={reportLabel}
          placeholder="(not a report row)"
          onChange={(e) => setReportLabel(e.target.value)}
          aria-label="Report row label"
          disabled={!s.rank}
        />
      </TableCell>
      <TableCell data-label="Other names in CRM exports" className="space-y-2 align-top">
        <AliasChips aliases={aliases} onDelete={(id) => run(deleteStageAlias(id), "Alternative name removed.")} />
        <InlineAdd
          placeholder="name in CRM export"
          onAdd={(v) => run(addStageAlias({ stageId: s.id, alias: v }), "Alternative name added.")}
        />
      </TableCell>
      <TableCell className="align-top">
        <div className="flex items-center gap-2">
          <Checkbox
            id={`act-${s.id}`}
            checked={s.isActive}
            onCheckedChange={(v) =>
              run(updateStage({ id: s.id, label: s.label, reportLabel: s.reportLabel, dateField: s.dateField, isActive: !!v }))
            }
          />
          <Label htmlFor={`act-${s.id}`} className="text-xs font-normal">
            Active
          </Label>
        </div>
        {dirty && (
          <Button
            size="sm"
            className="mt-2"
            onClick={() =>
              run(updateStage({ id: s.id, label, reportLabel: reportLabel || null, dateField: s.dateField, isActive: s.isActive }))
            }
          >
            Save
          </Button>
        )}
      </TableCell>
    </TableRow>
  )
}

function StagesTab({ stages, aliases }: { stages: Stage[]; aliases: Alias[] }) {
  const run = useRun()
  const [type, setType] = useState<LeadType>("candidate")
  const [newLabel, setNewLabel] = useState("")
  const [newCat, setNewCat] = useState<StageCategory>("open")
  const [after, setAfter] = useState<string>("end")
  const list = stages.filter((s) => s.leadType === type)
  const pipeline = list.filter((s) => s.rank).sort((a, b) => a.rank! - b.rank!)
  const side = list.filter((s) => !s.rank)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Pipeline stages</CardTitle>
        <CardDescription>
          Rename stages, change the order, add stages and record the names your CRM uses. Reports always use the current order, so a stage
          counts when a lead reaches it or any later stage. Deactivated stages are hidden but history is kept. Unknown stage names in a file
          are never guessed – they must be mapped here or during an import.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Tabs value={type} onValueChange={(v) => setType(v as LeadType)}>
          <TabsList className="w-full justify-start overflow-x-auto [scrollbar-width:none] max-sm:*:shrink-0 sm:w-fit">
            {LEAD_TYPES.map((t) => (
              <TabsTrigger key={t} value={t}>
                {LEAD_TYPE_LABEL[t]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div>
          <Table className={STACK}>
            <TableHeader className="bg-muted/50">
              <TableRow>
                <TableHead>Order</TableHead>
                <TableHead>Stage name</TableHead>
                <TableHead>Row label in Weekly / Monthly MIS</TableHead>
                <TableHead>Other names in CRM exports</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...pipeline, ...side].map((s, i) => (
                <StageRow
                  key={s.id}
                  s={s}
                  aliases={aliases.filter((a) => a.stageId === s.id)}
                  first={i === 0}
                  last={i === pipeline.length - 1}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
      <CardFooter className="flex-wrap items-end gap-2">
        <Field className="w-56">
          <FieldLabel htmlFor="ns">New stage name</FieldLabel>
          <Input id="ns" value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
        </Field>
        <Field className="w-48">
          <FieldLabel>Type</FieldLabel>
          <Select value={newCat} onValueChange={(v) => setNewCat(v as StageCategory)}>
            <SelectTrigger className="w-full">
              <SelectValue>{STAGE_CATEGORY_LABEL[newCat]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {(["open", "won", "lost", "on_hold"] as const).map((c) => (
                <SelectItem key={c} value={c}>
                  {STAGE_CATEGORY_LABEL[c]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {(newCat === "open" || newCat === "won") && (
          <Field className="w-56">
            <FieldLabel>Place after</FieldLabel>
            <Select value={after} onValueChange={(v) => setAfter(v as string)}>
              <SelectTrigger className="w-full">
                <SelectValue>{after === "end" ? "At the end" : pipeline.find((p) => String(p.id) === after)?.label}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="end">At the end</SelectItem>
                {pipeline.map((p) => (
                  <SelectItem key={p.id} value={String(p.id)}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <Button
          disabled={!newLabel.trim()}
          onClick={async () => {
            if (
              await run(
                addStage({ leadType: type, label: newLabel, category: newCat, afterStageId: after === "end" ? null : Number(after) }),
                "Stage added.",
              )
            )
              setNewLabel("")
          }}
        >
          <PlusIcon />
          Add stage
        </Button>
      </CardFooter>
    </Card>
  )
}

function SourcesTab({ sources, aliases }: { sources: Source[]; aliases: Alias[] }) {
  const run = useRun()
  const [name, setName] = useState("")
  const [platform, setPlatform] = useState("other")
  return (
    <Card>
      <CardHeader>
        <CardTitle>Lead sources</CardTitle>
        <CardDescription>
          Each source belongs to Google, Meta or Other for the Google-versus-Meta reports. Add the spellings your CRM uses (e.g. “FB”,
          “Insta”).
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <Table className={STACK}>
          <TableHeader>
            <TableRow>
              <TableHead>Source</TableHead>
              <TableHead>Reported as</TableHead>
              <TableHead>Other names in CRM exports</TableHead>
              <TableHead>Active</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sources.map((s) => (
              <TableRow key={s.id}>
                <TableCell data-label="Source" className="font-medium">
                  {s.name}
                </TableCell>
                <TableCell data-label="Reported as">
                  <Select
                    value={s.platform}
                    onValueChange={(v) => run(saveSource({ id: s.id, name: s.name, platform: v as string, isActive: s.isActive }))}
                  >
                    <SelectTrigger size="sm" className="w-28">
                      <SelectValue>{PLATFORM_LABEL[s.platform as keyof typeof PLATFORM_LABEL]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {PLATFORMS.map((p) => (
                        <SelectItem key={p} value={p}>
                          {PLATFORM_LABEL[p]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell data-label="Other names in CRM exports" className="space-y-2">
                  <AliasChips
                    aliases={aliases.filter((a) => a.sourceId === s.id)}
                    onDelete={(id) => run(deleteSourceAlias(id), "Removed.")}
                  />
                  <InlineAdd placeholder="name in CRM export" onAdd={(v) => run(addSourceAlias({ sourceId: s.id, alias: v }), "Added.")} />
                </TableCell>
                <TableCell data-label="Active">
                  <Checkbox
                    checked={s.isActive}
                    aria-label="Active"
                    onCheckedChange={(v) => run(saveSource({ id: s.id, name: s.name, platform: s.platform, isActive: !!v }))}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
      <CardFooter className="flex-wrap items-end gap-2">
        <Field className="w-56">
          <FieldLabel htmlFor="src-name">New source</FieldLabel>
          <Input id="src-name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Select value={platform} onValueChange={(v) => setPlatform(v as string)}>
          <SelectTrigger className="w-28">
            <SelectValue>{PLATFORM_LABEL[platform as keyof typeof PLATFORM_LABEL]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {PLATFORMS.map((p) => (
              <SelectItem key={p} value={p}>
                {PLATFORM_LABEL[p]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          disabled={!name.trim()}
          onClick={async () => (await run(saveSource({ id: null, name, platform, isActive: true }), "Source added.")) && setName("")}
        >
          <PlusIcon />
          Add source
        </Button>
      </CardFooter>
    </Card>
  )
}

function ListsTab({ lookups }: { lookups: Lookup[] }) {
  const run = useRun()
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {LOOKUP_LISTS.map((list) => (
        <Card key={list}>
          <CardHeader>
            <CardTitle>{LOOKUP_LIST_LABEL[list]}</CardTitle>
            <CardDescription>Values not in the list are still imported but flagged with a warning.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {lookups
              .filter((l) => l.list === list)
              .map((l) => (
                <div key={l.id} className="flex items-center gap-2">
                  <Checkbox
                    id={`lk-${l.id}`}
                    checked={l.isActive}
                    onCheckedChange={(v) => run(toggleLookup({ id: l.id, isActive: !!v }))}
                  />
                  <Label htmlFor={`lk-${l.id}`} className={l.isActive ? "font-normal" : "font-normal text-muted-foreground line-through"}>
                    {l.value}
                  </Label>
                </div>
              ))}
          </CardContent>
          <CardFooter>
            <InlineAdd placeholder="new value" onAdd={(v) => run(addLookup({ list, value: v }), "Added.")} />
          </CardFooter>
        </Card>
      ))}
    </div>
  )
}

function CurrencyTab({ settings, fx }: { settings: AppSettings; fx: Fx[] }) {
  const run = useRun()
  const others = settings.currencies.filter((c) => c !== settings.baseCurrency)
  const [from, setFrom] = useState(others[0] ?? "")
  const [rate, setRate] = useState("")
  const [date, setDate] = useState("")
  const [source, setSource] = useState("")
  const [verified, setVerified] = useState(false)
  return (
    <Card>
      <CardHeader>
        <CardTitle>Exchange rates</CardTitle>
        <CardDescription>
          Currencies are never added together automatically. A combined total in {settings.baseCurrency} is shown only when a rate here is
          ticked as verified, has a source and applies on the report date. No rate is assumed.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Table className={STACK}>
          <TableHeader>
            <TableRow>
              <TableHead>From</TableHead>
              <TableHead>To</TableHead>
              <TableHead className="text-right">Rate</TableHead>
              <TableHead>Applies from</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Verified</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {fx.map((r) => (
              <TableRow key={r.id}>
                <TableCell data-label="From">{r.fromCurrency}</TableCell>
                <TableCell data-label="To">{r.toCurrency}</TableCell>
                <TableCell data-label="Rate" className="text-right tabular-nums">
                  {r.rate}
                </TableCell>
                <TableCell data-label="Applies from">{formatDate(r.effectiveFrom)}</TableCell>
                <TableCell data-label="Source">{r.source ?? "—"}</TableCell>
                <TableCell data-label="Verified">
                  {r.verified ? <Badge variant="success">Verified</Badge> : <Badge variant="neutral">Not used</Badge>}
                </TableCell>
                <TableCell>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Delete rate"
                    onClick={() => run(deleteExchangeRate(r.id), "Rate deleted.")}
                  >
                    <XIcon />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {!fx.length && (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-muted-foreground">
                  No exchange rates – totals stay per currency.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>
      {others.length > 0 && (
        <CardFooter className="flex-wrap items-end gap-2">
          <Select value={from} onValueChange={(v) => setFrom(v as string)}>
            <SelectTrigger className="w-24" aria-label="From currency">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {others.map((c) => (
                <SelectItem key={c} value={c}>
                  {c}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Field className="w-28">
            <FieldLabel htmlFor="fx-rate">
              1 {from} = ? {settings.baseCurrency}
            </FieldLabel>
            <Input id="fx-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />
          </Field>
          <Field className="w-40">
            <FieldLabel htmlFor="fx-date">Applies from</FieldLabel>
            <DayInput id="fx-date" value={date} onChange={setDate} />
          </Field>
          <Field className="w-56">
            <FieldLabel htmlFor="fx-src">Source</FieldLabel>
            <Input id="fx-src" placeholder="e.g. RBI reference rate" value={source} onChange={(e) => setSource(e.target.value)} />
          </Field>
          <div className="flex items-center gap-2 pb-2">
            <Checkbox id="fx-ver" checked={verified} onCheckedChange={(v) => setVerified(!!v)} />
            <Label htmlFor="fx-ver" className="font-normal">
              Verified
            </Label>
          </div>
          <Button
            disabled={!rate || !date}
            onClick={() =>
              run(addExchangeRate({ fromCurrency: from, rate: Number(rate), effectiveFrom: date, source, verified }), "Rate saved.")
            }
          >
            Add rate
          </Button>
        </CardFooter>
      )}
    </Card>
  )
}

function ReportingTab({ settings }: { settings: AppSettings }) {
  const run = useRun()
  const [v, setV] = useState({ ...settings, currencies: settings.currencies.join(", ") })
  const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
  return (
    <Card>
      <CardHeader>
        <CardTitle>Reporting rules</CardTitle>
        <CardDescription>These settings change how every report and chart is calculated.</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="grid gap-4 *:min-w-0 md:grid-cols-2">
          <Field>
            <FieldLabel>Week starts on</FieldLabel>
            <Select value={String(v.weekStartDay)} onValueChange={(x) => setV({ ...v, weekStartDay: Number(x) })}>
              <SelectTrigger className="w-full">
                <SelectValue>{days[v.weekStartDay - 1]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {days.map((d, i) => (
                  <SelectItem key={d} value={String(i + 1)}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>Financial year starts in</FieldLabel>
            <Select value={String(v.fyStartMonth)} onValueChange={(x) => setV({ ...v, fyStartMonth: Number(x) })}>
              <SelectTrigger className="w-full">
                <SelectValue>{months[v.fyStartMonth - 1]}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {months.map((d, i) => (
                  <SelectItem key={d} value={String(i + 1)}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="tz">Time zone</FieldLabel>
            <Input id="tz" value={v.timeZone} onChange={(e) => setV({ ...v, timeZone: e.target.value })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="base">Reporting currency</FieldLabel>
            <Input
              id="base"
              value={v.baseCurrency}
              maxLength={3}
              onChange={(e) => setV({ ...v, baseCurrency: e.target.value.toUpperCase() })}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="curs">Enabled currencies</FieldLabel>
            <Input id="curs" value={v.currencies} onChange={(e) => setV({ ...v, currencies: e.target.value.toUpperCase() })} />
            <FieldDescription>Comma-separated ISO codes, e.g. INR, AED, USD, SGD.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="mb">Largest upload (MB) / rows per import</FieldLabel>
            <div className="flex gap-2">
              <Input id="mb" type="number" value={v.maxUploadMb} onChange={(e) => setV({ ...v, maxUploadMb: Number(e.target.value) })} />
              <Input
                type="number"
                aria-label="Rows per import"
                value={v.maxImportRows}
                onChange={(e) => setV({ ...v, maxImportRows: Number(e.target.value) })}
              />
            </div>
          </Field>
          <Field orientation="horizontal" className="md:col-span-2">
            <Checkbox id="onhold" checked={v.overdueIncludesOnHold} onCheckedChange={(x) => setV({ ...v, overdueIncludesOnHold: !!x })} />
            <FieldLabel htmlFor="onhold" className="font-normal">
              Count On Hold leads in due / overdue follow-ups (they are never counted as open pipeline)
            </FieldLabel>
          </Field>
        </FieldGroup>
      </CardContent>
      <CardFooter>
        <Button
          onClick={() =>
            run(
              saveReportingSettings({
                ...v,
                currencies: v.currencies
                  .split(/[,\s]+/)
                  .map((c) => c.trim())
                  .filter(Boolean),
              }),
              "Reporting rules saved.",
            )
          }
        >
          Save reporting rules
        </Button>
      </CardFooter>
    </Card>
  )
}

function MappingsTab({ mappings }: { mappings: Mapping[] }) {
  const run = useRun()
  return (
    <Card>
      <CardHeader>
        <CardTitle>Saved column matching</CardTitle>
        <CardDescription>
          Created from the import screen. When a file has the same columns, its saved matching is applied automatically.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table className={STACK}>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Data</TableHead>
              <TableHead>Columns</TableHead>
              <TableHead>Updated</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {mappings.map((m) => (
              <TableRow key={m.id}>
                <TableCell data-label="Name" className="font-medium">
                  {m.name}
                </TableCell>
                <TableCell data-label="Data">{DATA_TYPE_LABEL[m.dataType as DataType] ?? m.dataType}</TableCell>
                <TableCell data-label="Columns">{m.columns}</TableCell>
                <TableCell data-label="Updated">{formatDate(m.updatedAt)}</TableCell>
                <TableCell>
                  <Button size="icon-sm" variant="ghost" aria-label="Delete mapping" onClick={() => run(deleteMapping(m.id), "Deleted.")}>
                    <XIcon />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {!mappings.length && (
              <TableRow>
                <TableCell colSpan={5} className="text-center text-muted-foreground">
                  No saved column matching yet.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}

type IssuerTextKey = Exclude<keyof InvoiceIssuer, "logo" | "logoWidth">
const ISSUER_FIELDS: { key: IssuerTextKey; label: string; placeholder?: string; multiline?: boolean; wide?: boolean }[] = [
  { key: "name", label: "Business name", wide: true },
  { key: "address", label: "Address", multiline: true, wide: true },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Email" },
  { key: "website", label: "Website" },
  { key: "gstin", label: "GSTIN", placeholder: "15 characters" },
  { key: "pan", label: "PAN", placeholder: "ABCDE1234F" },
  { key: "bankName", label: "Bank name" },
  { key: "accountName", label: "Account name" },
  { key: "accountNumber", label: "Account number" },
  { key: "ifsc", label: "IFSC", placeholder: "HDFC0001234" },
  { key: "branch", label: "Branch" },
  { key: "upiId", label: "UPI ID" },
  {
    key: "paymentTerms",
    label: "Payment terms",
    placeholder: "e.g. Payment due within 15 days of the invoice date.",
    multiline: true,
    wide: true,
  },
  { key: "notes", label: "Notes on every invoice", multiline: true, wide: true },
]

const LOGO_MAX_BYTES = 300 * 1024

function LogoField({ logo, width, onChange }: { logo: string; width: number; onChange: (logo: string, width: number) => void }) {
  const pick = (file: File | undefined) => {
    if (!file) return
    if (!["image/png", "image/jpeg"].includes(file.type))
      return void toast.error("Upload the logo as a PNG or JPEG image.", { description: "Choose another file." })
    if (file.size > LOGO_MAX_BYTES)
      return void toast.error("The logo must be 300 KB or smaller.", { description: "Choose a smaller file." })
    const reader = new FileReader()
    reader.onload = () => typeof reader.result === "string" && onChange(reader.result, width)
    reader.readAsDataURL(file)
  }
  return (
    <Field className="md:col-span-2">
      <FieldLabel htmlFor="issuer-logo">Logo</FieldLabel>
      <div className="flex flex-wrap items-center gap-4 rounded-lg border border-dashed p-4">
        <div className="flex h-20 min-w-40 items-center justify-center rounded-md bg-white p-2 ring-1 ring-border">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- data-URL preview, next/image cannot optimise it
            <img src={logo} alt="Invoice logo" style={{ width: `${width}pt`, maxWidth: "100%", maxHeight: "64pt", objectFit: "contain" }} />
          ) : (
            <span className="px-2 text-center text-xs text-muted-foreground">Built-in Meptor logo</span>
          )}
        </div>
        <div className="grid gap-2">
          <Input
            id="issuer-logo"
            type="file"
            accept="image/png,image/jpeg"
            className="max-w-72"
            onChange={(e) => {
              pick(e.target.files?.[0])
              e.target.value = ""
            }}
          />
          {logo ? (
            <div className="flex flex-wrap items-center gap-3">
              <Label htmlFor="issuer-logo-width" className="font-normal">
                Width on PDF
              </Label>
              <input
                id="issuer-logo-width"
                type="range"
                min={60}
                max={220}
                step={5}
                value={width}
                onChange={(e) => onChange(logo, Number(e.target.value))}
                className="w-40 accent-primary"
              />
              <span className="text-xs tabular-nums text-muted-foreground">{width} pt</span>
              <Button size="sm" variant="ghost" onClick={() => onChange("", width)}>
                Remove
              </Button>
            </div>
          ) : null}
          <FieldDescription>
            PNG or JPEG, up to 300 KB. A transparent PNG looks best. With no upload, invoices use the built-in Meptor logo.
          </FieldDescription>
        </div>
      </div>
    </Field>
  )
}

function InvoiceIssuerTab({ settings }: { settings: AppSettings }) {
  const run = useRun()
  const [v, setV] = useState<InvoiceIssuer>({ ...DEFAULT_INVOICE_ISSUER, ...settings.invoiceIssuer })
  return (
    <Card>
      <CardHeader>
        <CardTitle>Invoice details</CardTitle>
        <CardDescription>
          Printed on Business Development invoice PDFs as the sender and payment information. Empty fields are left off the PDF.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="grid gap-4 *:min-w-0 md:grid-cols-2">
          <LogoField logo={v.logo} width={v.logoWidth} onChange={(logo, logoWidth) => setV({ ...v, logo, logoWidth })} />
          {ISSUER_FIELDS.map((f) => (
            <Field key={f.key} className={f.wide ? "md:col-span-2" : undefined}>
              <FieldLabel htmlFor={`issuer-${f.key}`}>{f.label}</FieldLabel>
              {f.multiline ? (
                <Textarea
                  id={`issuer-${f.key}`}
                  rows={3}
                  placeholder={f.placeholder}
                  value={v[f.key]}
                  onChange={(e) => setV({ ...v, [f.key]: e.target.value })}
                />
              ) : (
                <Input
                  id={`issuer-${f.key}`}
                  placeholder={f.placeholder}
                  value={v[f.key]}
                  onChange={(e) => setV({ ...v, [f.key]: e.target.value })}
                />
              )}
            </Field>
          ))}
        </FieldGroup>
      </CardContent>
      <CardFooter>
        <Button disabled={!v.name.trim()} onClick={() => run(saveInvoiceIssuer(v), "Invoice details saved.")}>
          Save invoice details
        </Button>
      </CardFooter>
    </Card>
  )
}

export type AiAssistantState = { enabled: boolean; openRouterConfigured: boolean; deploymentOff: boolean }

/**
 * Organisation opt-in for the AI assistant (owner/admin only — the server passes `null` to
 * everyone else, and the action re-checks `org:settings:manage`). The switch saves as soon as
 * it is flipped: optimistic, with the previous state restored if the save fails.
 */
function AiAssistantTab({ aiAssistant }: { aiAssistant: AiAssistantState }) {
  const [enabled, setEnabled] = useState(aiAssistant.enabled)
  const [saving, setSaving] = useState(false)
  const blocked = aiAssistant.deploymentOff
    ? "This deployment has the AI assistant switched off for every organisation (AI_ASSISTANT_ENABLED=off), so this switch will not take effect until that setting is removed."
    : !aiAssistant.openRouterConfigured
      ? "No OpenRouter key is configured on this deployment yet, so the assistant cannot answer until whoever manages the deployment adds one. You can still turn the switch on now."
      : null
  async function toggle(next: boolean) {
    if (saving) return
    setEnabled(next)
    setSaving(true)
    try {
      const r = await answerOf(() => saveAiAssistantEnabled({ enabled: next }))
      if (!r.ok) {
        setEnabled(!next)
        toast.error(r.error)
        return
      }
      setEnabled(r.data.aiEnabled)
      toast.success(next ? "AI assistant turned on for your organisation." : "AI assistant turned off for your organisation.")
    } catch {
      setEnabled(!next)
      toast.error("The AI assistant setting could not be saved. Please try again.")
    } finally {
      setSaving(false)
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>AI assistant</CardTitle>
        <CardDescription>
          Lets signed-in staff chat with the Meptor AI Assistant about your MIS data. It is off until an owner or administrator turns it on
          here.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-2xl space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span id="ai-assistant-label" className="text-body-sm font-medium">
                AI assistant for this organisation
              </span>
              <Badge variant={enabled ? "success" : "secondary"}>{enabled ? "On" : "Off"}</Badge>
              {saving && <span className="text-caption text-muted-foreground">Saving…</span>}
            </div>
            <p className="text-body-sm text-muted-foreground">
              Privacy: when this is on, staff questions and the small part of your MIS data needed to answer them are sent to OpenRouter free
              AI models. When it is off, nothing is sent — the built-in help guide and keyword search still work inside Meptor.
            </p>
            {blocked && <p className="text-body-sm text-warning">{blocked}</p>}
          </div>
          <Switch
            checked={enabled}
            disabled={saving}
            aria-labelledby="ai-assistant-label"
            aria-busy={saving}
            onCheckedChange={(next) => void toggle(next)}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${enabled ? "bg-primary" : "bg-muted-foreground/30"}`}
          >
            <SwitchThumb
              className={`pointer-events-none grid size-5 place-items-center rounded-full bg-white shadow transition-transform ${enabled ? "translate-x-[1.35rem]" : "translate-x-0.5"}`}
            >
              {saving && <LoaderCircleIcon className="size-3 animate-spin text-muted-foreground" aria-hidden />}
            </SwitchThumb>
          </Switch>
        </div>
      </CardContent>
    </Card>
  )
}

export function SettingsTabs(props: {
  /** Organisation profile (null only when no active organisation); read-only unless `canEdit` (owner/admin). */
  profile: OrganisationProfileState | null
  stages: Stage[]
  stageAliases: Alias[]
  sources: Source[]
  sourceAliases: Alias[]
  lookups: Lookup[]
  settings: AppSettings
  fx: Fx[]
  mappings: Mapping[]
  /** Null when the signed-in user may not manage the organisation AI switch (not owner/admin). */
  aiAssistant: AiAssistantState | null
}) {
  const params = useSearchParams()
  // Every part keeps the value it had as a tab, so a link with ?tab=currency opens the Money group with that part open.
  const groups = [
    {
      value: "company",
      label: "Company",
      parts: [
        props.profile && {
          value: "organisation",
          title: "Organisation",
          summary: "Name, address, phone and time zone",
          content: <OrganisationProfileTab profile={props.profile} />,
        },
        {
          value: "invoice",
          title: "Invoice details",
          summary: "What is printed on your invoices",
          content: <InvoiceIssuerTab settings={props.settings} />,
        },
      ],
    },
    {
      value: "lists-group",
      label: "Lists",
      parts: [
        {
          value: "stages",
          title: "Stages",
          summary: "The steps a lead goes through",
          content: <StagesTab stages={props.stages} aliases={props.stageAliases} />,
        },
        {
          value: "sources",
          title: "Sources",
          summary: "Where leads come from",
          content: <SourcesTab sources={props.sources} aliases={props.sourceAliases} />,
        },
        { value: "lists", title: "Lists", summary: "The choices shown in forms", content: <ListsTab lookups={props.lookups} /> },
      ],
    },
    {
      value: "money",
      label: "Money",
      parts: [
        {
          value: "currency",
          title: "Currencies",
          summary: "The currencies you use and their exchange rates",
          content: <CurrencyTab settings={props.settings} fx={props.fx} />,
        },
        {
          value: "reporting",
          title: "Reporting rules",
          summary: "How reports count weeks, years and money",
          content: <ReportingTab settings={props.settings} />,
        },
      ],
    },
    {
      value: "more",
      label: "More",
      parts: [
        {
          value: "mappings",
          title: "Column matching",
          summary: "Saved matches for the files you upload",
          content: <MappingsTab mappings={props.mappings} />,
        },
        props.aiAssistant && {
          value: "ai-assistant",
          title: "AI assistant",
          summary: "Turn the assistant on or off",
          content: <AiAssistantTab aiAssistant={props.aiAssistant} />,
        },
      ],
    },
  ].map((g) => ({ ...g, parts: g.parts.filter((p) => !!p) }))
  const asked = params.get("tab")
  const openPart = groups.some((g) => g.parts.some((p) => p.value === asked)) ? asked : props.profile ? "organisation" : "stages"
  const openGroup = groups.find((g) => g.value === asked) ?? groups.find((g) => g.parts.some((p) => p.value === openPart))!
  return (
    <Tabs defaultValue={openGroup.value} className="gap-4">
      <TabsList
        className="flex h-auto w-full justify-start overflow-x-auto rounded-2xl [scrollbar-width:none] max-sm:flex-nowrap sm:w-fit sm:flex-wrap"
        aria-label="Settings groups"
      >
        {groups.map((g) => (
          <TabsTrigger key={g.value} value={g.value} className="min-h-9 px-4">
            {g.label}
          </TabsTrigger>
        ))}
      </TabsList>
      {/* Groups and closed parts stay mounted: text typed in one is still there after opening another. */}
      {groups.map((g) => (
        <TabsContent key={g.value} value={g.value} keepMounted className="grid min-w-0 gap-3 *:min-w-0 [&[hidden]]:hidden">
          {g.parts.map((p) => (
            <Disclosure key={p.value} id={`settings-${p.value}`} title={p.title} summary={p.summary} defaultOpen={p.value === openPart}>
              <div className="min-w-0">{p.content}</div>
            </Disclosure>
          ))}
        </TabsContent>
      ))}
    </Tabs>
  )
}

export type OrganisationProfileState = CompanyInput & { canEdit: boolean }

type ProfileKey = Exclude<keyof CompanyInput, "businessType" | "country" | "timeZone">
const PROFILE_FIELDS: { key: ProfileKey; label: string; placeholder: string; type?: string; wide?: boolean; multiline?: boolean }[] = [
  { key: "companyName", label: "Organisation name", placeholder: "e.g. Meptor Consultants Pvt Ltd", wide: true },
  { key: "contactEmail", label: "Contact email", placeholder: "e.g. hello@yourcompany.com", type: "email" },
  { key: "phone", label: "Phone", placeholder: "e.g. +91 98470 12345", type: "tel" },
  { key: "website", label: "Website", placeholder: "e.g. https://yourcompany.com", type: "url" },
  { key: "industry", label: "Industry", placeholder: "e.g. Healthcare recruitment" },
  { key: "address", label: "Address", placeholder: "Street, city, state, PIN code", wide: true, multiline: true },
]

/**
 * Organisation profile: the same details the setup wizard collects, editable later. Owner/administrator only; everyone else sees
 * them read-only. The name is also the organisation name shown in the header.
 */
function OrganisationProfileTab({ profile }: { profile: OrganisationProfileState }) {
  const { canEdit, ...initial } = profile
  const [v, setV] = useState<CompanyInput>(initial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const zones = useState(() => timeZoneList())[0]
  const dirty = JSON.stringify(v) !== JSON.stringify(initial)
  const set = <K extends keyof CompanyInput>(k: K, value: CompanyInput[K]) => {
    setError(null)
    setV((prev) => ({ ...prev, [k]: value }))
  }
  async function save() {
    const parsed = companyProfileSchema(initial.contactEmail).safeParse(v)
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the highlighted details.")
      return
    }
    setSaving(true)
    try {
      const r = await answerOf(() => saveOrganisationProfile(parsed.data))
      if (!r.ok) {
        setError(r.error)
        toast.error(r.error)
        return
      }
      setV(r.data)
      toast.success("Organisation profile saved.")
    } finally {
      setSaving(false)
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Organisation profile</CardTitle>
        <CardDescription>
          Your organisation&apos;s name and contact details. The name appears in the header and organisation switcher. Invoice sender
          details are set separately under Invoice details.
          {!canEdit && " Only an owner or administrator can change these."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup className="grid gap-4 *:min-w-0 md:grid-cols-2">
          {PROFILE_FIELDS.map((f) => (
            <Field key={f.key} className={f.wide ? "md:col-span-2" : undefined}>
              <FieldLabel htmlFor={`org-${f.key}`}>{f.label}</FieldLabel>
              {f.multiline ? (
                <Textarea
                  id={`org-${f.key}`}
                  rows={3}
                  placeholder={f.placeholder}
                  value={v[f.key]}
                  disabled={!canEdit}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              ) : (
                <Input
                  id={`org-${f.key}`}
                  type={f.type ?? "text"}
                  placeholder={f.placeholder}
                  value={v[f.key]}
                  disabled={!canEdit}
                  onChange={(e) => set(f.key, e.target.value)}
                />
              )}
            </Field>
          ))}
          <Field>
            <FieldLabel htmlFor="org-businessType">Type of business</FieldLabel>
            <Select value={v.businessType} disabled={!canEdit} onValueChange={(x) => x && set("businessType", x as CompanyInput["businessType"])}>
              <SelectTrigger id="org-businessType" className="w-full">
                <SelectValue>{v.businessType}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {BUSINESS_TYPES.map((b) => (
                  <SelectItem key={b} value={b}>
                    {b}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="org-country">Country</FieldLabel>
            <Select value={v.country} disabled={!canEdit} onValueChange={(x) => x && set("country", String(x))}>
              <SelectTrigger id="org-country" className="w-full">
                <SelectValue>{COUNTRIES.find((c) => c.code === v.country)?.name ?? v.country}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {COUNTRIES.map((c) => (
                  <SelectItem key={c.code} value={c.code}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="org-timeZone">Time zone</FieldLabel>
            <Input
              id="org-timeZone"
              list="org-timezones"
              placeholder="e.g. Asia/Kolkata"
              value={v.timeZone}
              disabled={!canEdit}
              onChange={(e) => set("timeZone", e.target.value)}
            />
            <datalist id="org-timezones">
              {zones.map((z) => (
                <option key={z} value={z} />
              ))}
            </datalist>
            <FieldDescription>Used for dates, weeks and reports.</FieldDescription>
          </Field>
        </FieldGroup>
        {error && (
          <p role="alert" className="mt-4 text-body-sm text-destructive">
            {error}
          </p>
        )}
      </CardContent>
      {canEdit && (
        <CardFooter className="gap-2">
          <Button disabled={!dirty || saving} onClick={() => void save()}>
            {saving && <LoaderCircleIcon className="animate-spin" aria-hidden />}
            {saving ? "Saving…" : "Save organisation profile"}
          </Button>
          {dirty && !saving && (
            <Button variant="ghost" onClick={() => { setV(initial); setError(null) }}>
              Discard changes
            </Button>
          )}
        </CardFooter>
      )}
    </Card>
  )
}
