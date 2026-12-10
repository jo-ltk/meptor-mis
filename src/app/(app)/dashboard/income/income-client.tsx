"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { zodResolver } from "@hookform/resolvers/zod"
import type { ColumnDef } from "@tanstack/react-table"
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { Controller, useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"
import { BarsChart, IncomeVsTargetChart } from "@/components/charts"
import { DataTable, SortHeader } from "@/components/data-table"
import { StatusBadge, type StatusTone } from "@/components/status-badge"
import { confirmDialog } from "@/components/confirm-dialog"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { formatDate, formatMonth } from "@/lib/dates"
import { INCOME_STATUS_LABEL, INCOME_TYPE_LABEL, type IncomeStatus, type IncomeType } from "@/lib/domain"
import { formatMoney, formatPct } from "@/lib/format"
import { deleteTarget, saveIncomeRecord, saveTarget } from "./actions"

export type IncomeRow = {
  id: string
  externalId: string
  incomeDate: string
  type: string
  status: string
  amount: number
  currency: string
  invoiceDate: string | null
  paid: number
  lastPayment: string | null
  related: string | null
  consultantId?: string | null
  consultant?: string | null
}
export type TargetRow = { id: string; periodType: string; periodStart: string; incomeType: string; currency: string; amount: number; notes: string | null }

function CurrencyPicker({ value, options, onChange }: { value: string; options: string[]; onChange: (v: string) => void }) {
  if (options.length < 2) return null
  return (
    <Select value={value} onValueChange={(v) => onChange(v as string)}>
      <SelectTrigger size="sm" className="w-24 rounded-full" aria-label="Currency">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((c) => (
          <SelectItem key={c} value={c}>
            {c}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function IncomeCharts({ monthly, weekly, currencies, base }: { monthly: Record<string, string | number>[]; weekly: Record<string, string | number>[]; currencies: string[]; base: string }) {
  const [cur, setCur] = useState(currencies.includes(base) ? base : currencies[0])
  return (
    <div className="grid gap-4 *:min-w-0 lg:grid-cols-2">
      <IncomeVsTargetChart
        title="Income versus target"
        description={`Monthly collected income against target (${cur}). Hatched = remaining to target.`}
        action={<CurrencyPicker value={cur} options={currencies} onChange={setCur} />}
        data={monthly}
        currency={cur}
      />
      <BarsChart
        title="Weekly collections"
        description={`Payments received per week (${cur}), last 26 weeks of the period`}
        data={weekly}
        currency={cur}
        series={[{ key: `collected_${cur}`, label: "Collected", color: 1 }]}
      />
    </div>
  )
}

const incomeColumns: ColumnDef<IncomeRow, unknown>[] = [
  { accessorKey: "externalId", header: "ID", cell: ({ row }) => <span className="font-mono text-xs">{row.original.externalId}</span>, meta: { label: "ID" } },
  { accessorKey: "incomeDate", header: ({ column }) => <SortHeader column={column} title="Date" />, cell: ({ row }) => <span className="whitespace-nowrap">{formatDate(row.original.incomeDate)}</span>, meta: { label: "Date" } },
  { accessorKey: "type", header: "Income type", cell: ({ row }) => INCOME_TYPE_LABEL[row.original.type as IncomeType] ?? row.original.type, meta: { label: "Income type" } },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => <StatusBadge tone={STATUS_TONE[row.original.status] ?? "neutral"}>{INCOME_STATUS_LABEL[row.original.status as IncomeStatus] ?? row.original.status}</StatusBadge>,
    meta: { label: "Status" },
  },
  { accessorKey: "amount", header: ({ column }) => (
      <div className="flex justify-end">
        <SortHeader column={column} title="Amount" className="-mr-2.5 ml-0" />
      </div>
    ), cell: ({ row }) => <div className="text-right">{formatMoney(row.original.amount, row.original.currency)}</div>, meta: { label: "Amount" } },
  { accessorKey: "paid", header: () => <div className="text-right">Collected</div>, cell: ({ row }) => <div className="text-right font-semibold">{formatMoney(row.original.paid, row.original.currency)}</div>, meta: { label: "Collected" } },
  { accessorKey: "lastPayment", header: "Last payment", cell: ({ row }) => formatDate(row.original.lastPayment), meta: { label: "Last payment" } },
  { accessorKey: "invoiceDate", header: "Invoice date", cell: ({ row }) => formatDate(row.original.invoiceDate), meta: { label: "Invoice date" } },
  { accessorKey: "related", header: "Related lead", cell: ({ row }) => row.original.related ?? "—", meta: { label: "Related lead" } },
  { accessorKey: "consultant", header: "Consultant", cell: ({ row }) => row.original.consultant ?? "—", meta: { label: "Consultant" } },
]

/** Paid → success · partly paid / invoiced → warning (money still due) · cancelled → destructive · proposed / expected → neutral. */
const STATUS_TONE: Record<string, StatusTone> = { paid: "success", partly_paid: "warning", invoiced: "warning", cancelled: "destructive", proposed: "neutral", expected: "neutral" }

export function IncomeTable({ data, canManage = false, currencies = ["INR"], consultants = [], allowedTypes }: { data: IncomeRow[]; canManage?: boolean; currencies?: string[]; consultants?: { id: string; name: string }[]; allowedTypes?: readonly IncomeType[] }) {
  const typeOptions = (["candidate", "employer", "hr_service"] as const).filter((t) => !allowedTypes || allowedTypes.includes(t))
  const router=useRouter()
  const [record,setRecord]=useState<IncomeRow|null>(null)
  const [creating,setCreating]=useState(false)
  const [busy,setBusy]=useState(false)
  const columns:ColumnDef<IncomeRow,unknown>[]=[...incomeColumns,...(canManage?[{id:"actions",header:"",enableHiding:false,cell:({row}: {row:{original:IncomeRow}})=><Button size="icon-sm" variant="ghost" aria-label={`Edit income ${row.original.externalId}`} onClick={()=>setRecord(row.original)}><PencilIcon/></Button>} as ColumnDef<IncomeRow,unknown>]:[])]
  async function submit(form:FormData){
    setBusy(true)
    const res=await saveIncomeRecord({id:record?.id,externalId:String(form.get("externalId")??""),incomeDate:String(form.get("incomeDate")??""),incomeType:String(form.get("incomeType")??"candidate") as IncomeType,status:String(form.get("status")??"proposed") as IncomeStatus,amount:Number(form.get("amount")),currency:String(form.get("currency")??"INR"),invoiceDate:String(form.get("invoiceDate")??""),relatedExternalId:String(form.get("relatedExternalId")??""),consultantId:String(form.get("consultantId")??""),notes:String(form.get("notes")??"")})
    setBusy(false)
    if(res.ok){toast.success(record?"Income record updated.":"Income record created.");setRecord(null);setCreating(false);router.refresh()}else toast.error(res.error)
  }
  return (
    <div className="space-y-3">
    {canManage&&<div className="flex justify-end"><Button onClick={()=>setCreating(true)}><PlusIcon/>Add income record</Button></div>}
    <DataTable
      columns={columns}
      data={data}
      searchPlaceholder="Search ID, type, status…"
      initialSorting={[{ id: "incomeDate", desc: true }]}
      emptyMessage="No income records in this period."
      facets={[
        { columnId: "status", title: "Status", options: Object.entries(INCOME_STATUS_LABEL).map(([value, label]) => ({ value, label })) },
        { columnId: "type", title: "Income type", options: Object.entries(INCOME_TYPE_LABEL).filter(([v]) => v !== "all" && (!allowedTypes || (allowedTypes as readonly string[]).includes(v))).map(([value, label]) => ({ value, label })) },
      ]}
      mobileHidden={["lastPayment", "invoiceDate", "related", "type", "paid"]}
    />
    {canManage&&<Dialog open={creating||!!record} onOpenChange={(open)=>{if(!open){setCreating(false);setRecord(null)}}}><DialogContent><DialogHeader><DialogTitle>{record?"Edit income record":"Add income record"}</DialogTitle><DialogDescription>Received payments are preserved and cannot be edited here.</DialogDescription></DialogHeader>
      <form action={submit} className="grid max-h-[70vh] gap-3 overflow-y-auto sm:grid-cols-2">
        <label className="grid gap-1 sm:col-span-2">Record ID<Input name="externalId" required maxLength={180} defaultValue={record?.externalId??""}/></label>
        <label className="grid gap-1">Income date<Input name="incomeDate" type="date" required defaultValue={record?.incomeDate??""}/></label>
        <label className="grid gap-1">Type<select className="h-9 rounded-md border bg-card px-3" name="incomeType" defaultValue={record?.type??typeOptions[0]}>{typeOptions.map(t=><option key={t} value={t}>{INCOME_TYPE_LABEL[t]}</option>)}</select></label>
        <label className="grid gap-1">Status<select className="h-9 rounded-md border bg-card px-3" name="status" defaultValue={record?.status??"proposed"}>{Object.entries(INCOME_STATUS_LABEL).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        <label className="grid gap-1">Total amount<Input name="amount" type="number" min="0.01" step="0.01" required defaultValue={record?.amount??""}/></label>
        <label className="grid gap-1">Currency<select className="h-9 rounded-md border bg-card px-3" name="currency" defaultValue={record?.currency??currencies[0]}>{currencies.map(c=><option key={c}>{c}</option>)}</select></label>
        <label className="grid gap-1">Invoice date<Input name="invoiceDate" type="date" defaultValue={record?.invoiceDate??""}/></label>
        <label className="grid gap-1 sm:col-span-2">Related candidate/employer ID<Input name="relatedExternalId" maxLength={180} defaultValue={record?.related??""}/></label>
        <label className="grid gap-1 sm:col-span-2">Consultant (HR service income only)<select className="h-9 rounded-md border bg-card px-3" name="consultantId" defaultValue={record?.consultantId??""}><option value="">No consultant assigned</option>{consultants.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="grid gap-1 sm:col-span-2">Notes<Textarea name="notes" maxLength={4000}/></label>
        <DialogFooter className="sm:col-span-2"><Button type="submit" disabled={busy}>{busy?<Spinner/>:null}{record?"Save changes":"Create record"}</Button></DialogFooter>
      </form></DialogContent></Dialog>}
    </div>
  )
}

const targetForm = z.object({
  periodType: z.enum(["month", "quarter", "year"]),
  periodStart: z.string().min(1, "Choose the start date."),
  incomeType: z.enum(["candidate", "employer", "hr_service", "all"]),
  currency: z.string().min(3),
  targetAmount: z.string().refine((v) => v !== "" && Number(v) >= 0, "Enter a target amount (0 or more)."),
  notes: z.string().optional(),
})
type TargetForm = z.infer<typeof targetForm>

export function TargetsCard({ data, currencies, canManage, allowedTypes }: { data: TargetRow[]; currencies: string[]; canManage: boolean; allowedTypes?: readonly IncomeType[] }) {
  const targetTypes = (["candidate", "employer", "hr_service", "all"] as const).filter((t) => t === "all" || !allowedTypes || allowedTypes.includes(t))
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const form = useForm<TargetForm>({
    resolver: zodResolver(targetForm),
    defaultValues: { periodType: "month", periodStart: "", incomeType: targetTypes[0] === "all" ? "employer" : targetTypes[0], currency: currencies[0] ?? "INR", targetAmount: "", notes: "" },
  })
  const columns: ColumnDef<TargetRow, unknown>[] = [
    { accessorKey: "periodStart", header: ({ column }) => <SortHeader column={column} title="Period" />, cell: ({ row }) => (row.original.periodType === "month" ? formatMonth(row.original.periodStart) : `${row.original.periodType} from ${formatDate(row.original.periodStart)}`), meta: { label: "Period" } },
    { accessorKey: "incomeType", header: "Income type", cell: ({ row }) => INCOME_TYPE_LABEL[row.original.incomeType as IncomeType | "all"], meta: { label: "Income type" } },
    { accessorKey: "amount", header: () => <div className="text-right">Target</div>, cell: ({ row }) => <div className="text-right font-semibold">{formatMoney(row.original.amount, row.original.currency)}</div>, meta: { label: "Target" } },
    { accessorKey: "notes", header: "Notes", cell: ({ row }) => <span className="text-muted-foreground">{row.original.notes ?? ""}</span>, meta: { label: "Notes" } },
    ...(canManage
      ? [
          {
            id: "actions",
            header: "",
            enableHiding: false,
            cell: ({ row }: { row: { original: TargetRow } }) => (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Delete target"
                className="ml-auto flex"
                onClick={async () => {
                  const ok = await confirmDialog({
                    title: "Delete this target?",
                    description: `${INCOME_TYPE_LABEL[row.original.incomeType as IncomeType | "all"]} · ${formatMoney(row.original.amount, row.original.currency)}. Reports for this period will show no target until you set a new one.`,
                    confirmLabel: "Delete target",
                    destructive: true,
                  })
                  if (!ok) return
                  const r = await deleteTarget(row.original.id)
                  if (r.ok) {
                    toast.success("Target deleted.")
                    router.refresh()
                  } else toast.error(r.error)
                }}
              >
                <Trash2Icon />
              </Button>
            ),
          } as ColumnDef<TargetRow, unknown>,
        ]
      : []),
  ]
  return (
    <Card>
      <CardHeader>
        <CardTitle>Targets</CardTitle>
        <CardDescription>Monthly targets are used for monthly reports; quarter / year targets only where no monthly target exists.</CardDescription>
        {canManage && (
          <CardAction>
            <Dialog open={open} onOpenChange={setOpen}>
              <DialogTrigger render={<Button size="sm" />}>
                <PlusIcon />
                Set target
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Set an income target</DialogTitle>
                  <DialogDescription>An existing target for the same period, income type and currency is replaced.</DialogDescription>
                </DialogHeader>
                <form
                  id="target-form"
                  onSubmit={form.handleSubmit(async (v) => {
                    const r = await saveTarget({ ...v, targetAmount: Number(v.targetAmount), notes: v.notes || null })
                    if (!r.ok) return toast.error(r.error)
                    toast.success("Target saved.")
                    setOpen(false)
                    form.reset()
                    router.refresh()
                  })}
                >
                  <FieldGroup>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <Controller
                        name="periodType"
                        control={form.control}
                        render={({ field }) => (
                          <Field>
                            <FieldLabel>Period</FieldLabel>
                            <Select value={field.value} onValueChange={field.onChange}>
                              <SelectTrigger className="w-full">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="month">Month</SelectItem>
                                <SelectItem value="quarter">Quarter (financial year)</SelectItem>
                                <SelectItem value="year">Financial year</SelectItem>
                              </SelectContent>
                            </Select>
                          </Field>
                        )}
                      />
                      <Controller
                        name="periodStart"
                        control={form.control}
                        render={({ field, fieldState }) => (
                          <Field data-invalid={fieldState.invalid}>
                            <FieldLabel htmlFor="ps">Any date in the period</FieldLabel>
                            <Input id="ps" type="date" {...field} aria-invalid={fieldState.invalid} />
                            {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                          </Field>
                        )}
                      />
                      <Controller
                        name="incomeType"
                        control={form.control}
                        render={({ field }) => (
                          <Field>
                            <FieldLabel>Income type</FieldLabel>
                            <Select value={field.value} onValueChange={field.onChange}>
                              <SelectTrigger className="w-full">
                                <SelectValue>{INCOME_TYPE_LABEL[field.value]}</SelectValue>
                              </SelectTrigger>
                              <SelectContent>
                                {targetTypes.map((t) => (
                                  <SelectItem key={t} value={t}>
                                    {INCOME_TYPE_LABEL[t]}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                        )}
                      />
                      <Controller
                        name="currency"
                        control={form.control}
                        render={({ field }) => (
                          <Field>
                            <FieldLabel>Currency</FieldLabel>
                            <Select value={field.value} onValueChange={field.onChange}>
                              <SelectTrigger className="w-full">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {currencies.map((c) => (
                                  <SelectItem key={c} value={c}>
                                    {c}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                        )}
                      />
                    </div>
                    <Controller
                      name="targetAmount"
                      control={form.control}
                      render={({ field, fieldState }) => (
                        <Field data-invalid={fieldState.invalid}>
                          <FieldLabel htmlFor="amt">Target amount</FieldLabel>
                          <Input id="amt" inputMode="decimal" {...field} aria-invalid={fieldState.invalid} />
                          {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
                        </Field>
                      )}
                    />
                    <Controller
                      name="notes"
                      control={form.control}
                      render={({ field }) => (
                        <Field>
                          <FieldLabel htmlFor="tn">Notes (optional)</FieldLabel>
                          <Textarea id="tn" rows={2} {...field} />
                        </Field>
                      )}
                    />
                  </FieldGroup>
                </form>
                <DialogFooter>
                  <Button type="submit" form="target-form" disabled={form.formState.isSubmitting}>
                    {form.formState.isSubmitting && <Spinner />}
                    Save target
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        <DataTable columns={columns} data={data} searchPlaceholder={null} pageSize={12} initialSorting={[{ id: "periodStart", desc: true }]} emptyMessage="No targets yet." />
      </CardContent>
    </Card>
  )
}

export function pctText(v: number | null) {
  return formatPct(v)
}
