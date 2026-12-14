import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { BdCard, BdError, BdPage, BdCursorPager, BdSaved, buttonClass, inputClass, labelClass, money, secondaryButtonClass, str, tableClass } from "@/components/business-development/shared"
import { SubmitButton } from "@/components/business-development/form-controls"
import { paymentRegister, unpaidInvoicesByCompany } from "@/lib/business-development/service"
import { can } from "@/lib/permissions"
import { requireAreaPage } from "@/lib/session"
import { allocatePaymentAction, reversePaymentAction } from "../business-development/actions"

type Props={searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Payments"}
export default function PaymentsPage({searchParams}:Props){
  return <Suspense fallback={<PageSkeleton variant="table" />}><Content searchParams={searchParams}/></Suspense>
}

async function Content({searchParams}:Props){
  const [sp,user]=await Promise.all([searchParams,requireAreaPage("bd-invoices","bd:view")])
  if(user.role==="employee") return <BdPage title="Payments"><p className="text-sm text-muted-foreground">The payments register is available to finance staff. Your assigned invoices show their payment history on each invoice.</p></BdPage>
  const result=await paymentRegister({cursor:str(sp.cursor)||undefined})
  const finance=can(user.role,"bd:finance")
  const companies=[...new Set(result.rows.filter((r)=>r.unallocatedMinor>0).map((r)=>r.payment.companyId))]
  const openInvoices=finance?await unpaidInvoicesByCompany(companies):{}
  return <BdPage title="Payments" subtitle="Receipts, allocations to invoices, and reversals">
    <BdError message={str(sp.error)||undefined}/>
    <BdSaved saved={sp.saved}/>
    {finance&&<div><Link className={buttonClass} href="/dashboard/payments/new">Record payment</Link></div>}
    <BdCard title="Payment register">
      <div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Received</th><th>Company</th><th>Reference</th><th>Method</th><th className="text-right">Amount</th><th className="text-right">Allocated</th><th className="text-right">Unapplied</th><th>Status</th><th>Allocations</th>{finance&&<th>Actions</th>}</tr></thead><tbody>{result.rows.map((x)=>{
        const invs=(openInvoices[x.payment.companyId]??[]).filter((i)=>i.invoice.currency===x.payment.currency)
        return <tr key={x.payment.id} className="align-top"><td>{x.payment.paymentDate}</td><td><Link className="text-primary hover:underline" href={`/dashboard/companies/${x.company.id}/balance`}>{x.company.name}</Link></td><td>{x.payment.reference??"—"}</td><td>{x.payment.method??"—"}</td><td className="text-right">{money(x.payment.amountMinor,x.payment.currency)}</td><td className="text-right">{money(x.allocatedMinor,x.payment.currency)}</td><td className="text-right">{money(x.unallocatedMinor,x.payment.currency)}</td><td>{x.status}{x.reversal&&<div className="text-xs text-muted-foreground">on {x.reversal.paymentDate}: {x.reversal.notes}</div>}</td><td><ul className="grid gap-0.5 text-xs">{x.allocations.map((a)=><li key={a.allocation.id}><Link className="text-primary hover:underline" href={`/dashboard/invoices/${a.allocation.invoiceId}`}>{a.invoiceNumber}</Link> {a.allocation.reversesAllocationId?"reversed −":""}{money(a.allocation.amountMinor,x.payment.currency)}</li>)}{!x.allocations.length&&<li className="text-muted-foreground">None</li>}</ul></td>
          {finance&&<td className="min-w-64">{!x.reversal&&<div className="grid gap-3">
            {x.unallocatedMinor>0&&(invs.length?<form action={allocatePaymentAction} className="grid gap-2"><input type="hidden" name="paymentId" value={x.payment.id}/><label className={labelClass}>Allocate to invoice<select className={inputClass} name="invoiceId" required>{invs.map((i)=><option key={i.invoice.id} value={i.invoice.id}>{i.invoice.invoiceNumber} · due {money(i.outstandingMinor,i.invoice.currency)}</option>)}</select></label><label className={labelClass}>Amount<input className={inputClass} name="allocationAmount" inputMode="decimal" required defaultValue={(Math.min(x.unallocatedMinor,invs[0].outstandingMinor)/100).toFixed(2)}/></label><SubmitButton className={buttonClass}>Allocate</SubmitButton></form>:<p className="text-xs text-muted-foreground">No unpaid {x.payment.currency} invoices for this company.</p>)}
            <details><summary className="cursor-pointer text-sm text-destructive">Reverse payment…</summary><form action={reversePaymentAction} className="mt-2 grid gap-2"><input type="hidden" name="paymentId" value={x.payment.id}/><label className={labelClass}>Correction reason<input className={inputClass} name="reason" required maxLength={1000}/></label><SubmitButton className={secondaryButtonClass} confirm="Record a reversal for this whole payment? Its allocations are reversed too. This cannot be undone.">Reverse</SubmitButton></form></details>
          </div>}</td>}
        </tr>})}{!result.rows.length&&<tr><td colSpan={finance?10:9} className="py-8 text-center text-muted-foreground">No payments recorded.</td></tr>}</tbody></table></div>
      <BdCursorPager total={result.total} shown={result.rows.length} prevCursor={result.prevCursor} nextCursor={result.nextCursor} params={sp} path="/dashboard/payments"/>
    </BdCard>
  </BdPage>
}
