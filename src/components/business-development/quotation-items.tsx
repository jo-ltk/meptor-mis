"use client"

import { DropToFill } from "@/components/drop-to-fill/drop-to-fill"
import { FillTag, markOf, type FillMarks } from "@/components/form/fill-mark"
import { useReportValue } from "@/components/form/form-kit"
import { AppDropdown } from "@/components/ui/app-dropdown"
import { cn } from "@/lib/utils"
import { useMemo, useState } from "react"
import { LARGE_MONEY } from "@/lib/money-input"
import { itemsFromTable, MAX_ITEMS, readItems, type Item } from "@/lib/drop-to-fill/readers"
import {
  computeQuoteLine,
  formatMinorAmount,
  parseNonNegativeMinorAmount,
  parseQuantity,
  parseTaxRate,
} from "@/lib/business-development/rules"

type Row = Item & { key: number }
const blank = (key: number, description = ""): Row => ({ key, description, quantity: "1", unitPrice: "", discount: "", taxRate: "" })
const textOf = (rows: Row[]) =>
  JSON.stringify(rows.map(({ description, quantity, unitPrice, discount, taxRate }) => ({ description, quantity, unitPrice, discount, taxRate })))
const cell =
  "h-9 w-full rounded-md border border-input bg-input-background px-2 text-sm outline-none hover:border-input-hover focus-visible:ring-3 focus-visible:ring-ring/45"

const link = "rounded-sm text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/45"

/**
 * Quotation line-item editor. Live totals use the same integer minor-unit rules as the server (rules.ts); the server
 * recalculates everything on submit and never trusts these figures.
 */
export function QuotationItemsEditor({
  currency,
  currencies,
  defaultDescription,
}: {
  currency: string
  currencies: string[]
  defaultDescription?: string
}) {
  const [rows, setRows] = useState<Row[]>([blank(1, defaultDescription ?? "")])
  const [cur, setCur] = useState(currency)
  const [extras, setExtras] = useState(false)
  const [marks, setMarks] = useState<FillMarks>({})
  // The first line with only the enquiry's words in it is what the form opens with.
  const items = rows.some((r) => r.unitPrice.trim() || r.discount.trim() || r.taxRate.trim()) || rows.length > 1 ? textOf(rows) : ""
  const mark = markOf(marks, "items", items)
  useReportValue("items", items)
  const found = (list: Item[], check: boolean) => ({
    values: { items: list.length ? JSON.stringify(list) : undefined },
    check: check ? ["items"] : [],
    note: list.length ? undefined : "No items with a price were found. Please type them.",
  })
  function fill(values: Record<string, string>, check: string[]) {
    const list = values.items ? (JSON.parse(values.items) as Item[]) : null
    setRows(list ? list.map((x, i) => ({ ...x, key: i + 1 })) : [blank(1, defaultDescription ?? "")])
    setMarks(list ? { items: { value: values.items, check: check.length > 0 } } : {})
    if (list?.some((x) => x.discount || x.taxRate)) setExtras(true)
  }
  const computed = useMemo(
    () =>
      rows.map((r) => {
        if (!r.description.trim() && !r.unitPrice.trim()) return { ok: false as const, error: "" }
        try {
          return {
            ok: true as const,
            line: computeQuoteLine({
              description: r.description || "-",
              quantityMilli: parseQuantity(r.quantity || "1"),
              unitPriceMinor: parseNonNegativeMinorAmount(r.unitPrice),
              discountMinor: parseNonNegativeMinorAmount(r.discount),
              taxRateBp: parseTaxRate(r.taxRate),
            }),
          }
        } catch (e) {
          return { ok: false as const, error: e instanceof Error ? e.message : "Invalid item" }
        }
      }),
    [rows],
  )
  const valid = computed.filter((c) => c.ok).map((c) => c.line)
  const sum = (pick: (l: (typeof valid)[number]) => number) => valid.reduce((a, l) => a + pick(l), 0)
  const fmt = (minor: number) => {
    try {
      return formatMinorAmount(minor, cur)
    } catch {
      return (minor / 100).toFixed(2)
    }
  }
  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  return (
    <div className="grid gap-3" data-testid="quotation-items">
      {/* Read by the form before it saves (confirm-large-money.ts). */}
      <input type="hidden" data-money="" value={sum((l) => l.totalMinor) / 100} readOnly />
      <DropToFill
        compact
        section="quotation"
        read={({ text, picture }) => {
          const { items, sure } = readItems(text)
          return found(items, picture || !sure)
        }}
        readSheet={(sheet) => found(itemsFromTable([sheet.headers, ...sheet.rows.map((r) => sheet.headers.map((h) => r[h]))]).slice(0, MAX_ITEMS), false)}
        current={{ items }}
        onFill={fill}
      />
      <div data-filled={mark} className="grid gap-3">
        {mark && (
          <p className="-mb-1 flex justify-end">
            <FillTag mark={mark} />
          </p>
        )}
        {rows.map((r, i) => {
          const c = computed[i]
          return (
            <fieldset key={r.key} className="grid gap-2 rounded-lg border p-3">
              <legend className="px-1 text-xs font-medium text-muted-foreground">Item {i + 1}</legend>
              <label className="grid gap-1 text-xs font-medium">
                Description
                <input
                  aria-label={`Item ${i + 1} description`}
                  className={cell}
                  name="itemDescription"
                  value={r.description}
                  maxLength={500}
                  required
                  onChange={(e) => update(r.key, { description: e.target.value })}
                />
              </label>
              <div className={cn("grid grid-cols-2 gap-2", extras && "sm:grid-cols-4")}>
                <label className="grid gap-1 text-xs font-medium">
                  Qty
                  <input
                    aria-label={`Item ${i + 1} quantity`}
                    className={cell}
                    name="itemQuantity"
                    inputMode="decimal"
                    value={r.quantity}
                    required
                    onChange={(e) => update(r.key, { quantity: e.target.value })}
                  />
                </label>
                <label className="grid gap-1 text-xs font-medium">
                  Unit price
                  <input
                    aria-label={`Item ${i + 1} unit price`}
                    className={cell}
                    name="itemUnitPrice"
                    inputMode="decimal"
                    placeholder="0.00"
                    value={r.unitPrice}
                    required
                    onChange={(e) => update(r.key, { unitPrice: e.target.value })}
                  />
                </label>
                <label hidden={!extras} className={cn("gap-1 text-xs font-medium", extras && "grid")}>
                  Discount
                  <input
                    aria-label={`Item ${i + 1} discount`}
                    className={cell}
                    name="itemDiscount"
                    inputMode="decimal"
                    placeholder="0.00"
                    value={r.discount}
                    onChange={(e) => update(r.key, { discount: e.target.value })}
                  />
                </label>
                <label hidden={!extras} className={cn("gap-1 text-xs font-medium", extras && "grid")}>
                  Tax %
                  <input
                    aria-label={`Item ${i + 1} tax rate`}
                    className={cell}
                    name="itemTaxRate"
                    inputMode="decimal"
                    placeholder="0"
                    value={r.taxRate}
                    onChange={(e) => update(r.key, { taxRate: e.target.value })}
                  />
                </label>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs">
                {c.ok ? (
                  <span className="text-muted-foreground">
                    Line total <strong className="text-foreground">{fmt(c.line.totalMinor)}</strong>
                    {c.line.taxMinor ? ` (incl. tax ${fmt(c.line.taxMinor)})` : ""}
                  </span>
                ) : (
                  <span className="text-destructive">{c.error}</span>
                )}
                {rows.length > 1 && (
                  <button
                    type="button"
                    className="text-destructive underline-offset-4 hover:underline"
                    onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                  >
                    Remove item
                  </button>
                )}
              </div>
            </fieldset>
          )
        })}
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {rows.length < MAX_ITEMS && (
          <button type="button" className={link} onClick={() => setRows((rs) => [...rs, blank(Math.max(...rs.map((x) => x.key)) + 1)])}>
            + Add item
          </button>
        )}
        {!extras && (
          <button type="button" className={link} onClick={() => setExtras(true)}>
            + Discount or tax
          </button>
        )}
        <div className={cn("ms-auto w-28", currencies.length < 2 && "hidden")}>
          <AppDropdown
            aria-label="Currency"
            name="currency"
            value={cur}
            onChange={setCur}
            options={currencies.map((c) => ({ value: c, label: c }))}
          />
        </div>
      </div>
      <dl className="grid gap-1 rounded-lg bg-muted/40 p-3 text-sm" aria-label="Quotation totals">
        {extras && (
          <>
            <div className="flex justify-between">
              <dt>Subtotal</dt>
              <dd>{fmt(sum((l) => l.grossMinor))}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Discount</dt>
              <dd>− {fmt(sum((l) => l.discountMinor))}</dd>
            </div>
            <div className="flex justify-between">
              <dt>Tax</dt>
              <dd>{fmt(sum((l) => l.taxMinor))}</dd>
            </div>
          </>
        )}
        <div className="flex justify-between text-base font-medium">
          <dt>Total</dt>
          <dd data-testid="quote-grand-total">{fmt(sum((l) => l.totalMinor))}</dd>
        </div>
      </dl>
      {sum((l) => l.totalMinor) >= LARGE_MONEY * 100 && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
          This quotation is very large ({fmt(sum((l) => l.totalMinor))}). Check the quantities and unit prices before saving.
        </p>
      )}
    </div>
  )
}
