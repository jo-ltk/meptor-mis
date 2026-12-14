import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { LiveSearchInput } from "@/components/business-development/live-search-input"
import { BdCard, BdError, BdPage, buttonClass, inputClass, labelClass, money, str } from "@/components/business-development/shared"
import { SubmitButton } from "@/components/business-development/form-controls"
import { companyDetail, invoicePage, listCompanies } from "@/lib/business-development/service"
import { getSettings } from "@/lib/settings"
import { requireAreaPage } from "@/lib/session"
import { createPaymentAction } from "../../business-development/actions"
import { withActiveOrganisationContext } from "@/lib/organisation-context"

type Props={searchParams:Promise<Record<string,string|string[]|undefined>>}
const today=()=>new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"})
export const metadata={title:"Business Development · Record payment"}
export default function NewPaymentPage({searchParams}:Props){
  return <Suspense fallback={<PageSkeleton variant="form" />}><Content searchParams={searchParams}/></Suspense>
}

async function Content({searchParams}:Props){
  const user=await requireAreaPage("bd-invoices","bd:finance")
  const sp=await searchParams, companyId=/^[0-9a-f-]{36}$/i.test(str(sp.company))?str(sp.company):"", preselect=str(sp.invoice)
  const settings=await withActiveOrganisationContext(user.id, user.activeOrganisationId, ()=>getSettings())
  if(!companyId){
    const q=str(sp.q), companies=await listCompanies(q)
    return <BdPage title="Record payment" subtitle="Step 1 · choose the paying company">
      <BdError message={str(sp.error)||undefined}/>
      <BdCard title="Company"><form method="get" className="mb-4 flex gap-2"><LiveSearchInput className={inputClass} aria-label="Search companies" placeholder="Search company" defaultValue={q}/><button className={buttonClass}>Search</button></form>
        <ul className="grid gap-2 text-sm">{companies.map((c)=><li key={c.id}><Link className="text-primary hover:underline" href={`/dashboard/payments/new?company=${c.id}`}>{c.name}</Link>{c.email?<span className="text-muted-foreground"> · {c.email}</span>:null}</li>)}{!companies.length&&<li className="text-muted-foreground">No companies found.</li>}</ul>
        {companies.length>=100&&<p className="mt-3 text-xs text-muted-foreground">Showing the first 100 matches — refine the search.</p>}
      </BdCard>
    </BdPage>
  }
  const [detail,invoices]=await Promise.all([companyDetail(companyId),invoicePage({companyId,status:"Unpaid"})])
  if(!detail) return <BdPage title="Record payment"><BdError message="Company not found."/></BdPage>
  return <BdPage title="Record payment" subtitle={`${detail.company.name} · only allocated amounts count as collected income`}>
    <BdError message={str(sp.error)||undefined}/>
    <BdCard title="Payment details"><form action={createPaymentAction} className="grid gap-4 lg:grid-cols-2">
      <input type="hidden" name="idempotencyKey" value={crypto.randomUUID()}/>
      <input type="hidden" name="companyId" value={companyId}/>
      <label className={labelClass}>Payment received date<input className={inputClass} type="date" name="paymentDate" required defaultValue={today()} max={today()}/></label>
      <label className={labelClass}>Amount<input className={inputClass} name="amount" inputMode="decimal" placeholder="0.00" required pattern="[0-9,]+(\.[0-9]{1,2})?" title="A positive amount with up to two decimals"/></label>
      <label className={labelClass}>Currency<select className={inputClass} name="currency" defaultValue={settings.baseCurrency}>{settings.currencies.map((c)=><option key={c}>{c}</option>)}</select></label>
      <label className={labelClass}>Method<input className={inputClass} name="method" placeholder="Bank transfer, UPI, cheque" maxLength={80}/></label>
      <label className={labelClass}>Reference<input className={inputClass} name="reference" placeholder="Unique per company" maxLength={120}/></label>
      <label className={labelClass}>Notes<textarea className={`${inputClass} min-h-16 py-2`} name="notes" maxLength={4000}/></label>
      <div className="grid gap-3 lg:col-span-2"><h2 className="font-semibold">Allocate to invoices (optional)</h2><p className="text-sm text-muted-foreground">Only this company&apos;s unpaid invoices are listed. Allocations must match the payment currency and cannot exceed the payment or an invoice&apos;s outstanding balance. Unallocated amounts can be applied later from the Payments register.</p>
        {invoices.rows.length?Array.from({length:Math.min(4,invoices.rows.length)},(_,i)=><div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(120px,1fr)]" key={i}><label className={labelClass}>Invoice {i+1}<select className={inputClass} name="invoiceId" defaultValue={i===0&&preselect?preselect:""}><option value="">Unallocated</option>{invoices.rows.map((x)=><option key={x.invoice.id} value={x.invoice.id}>{x.invoice.invoiceNumber} · {x.invoice.currency} · outstanding {money(x.outstandingMinor,x.invoice.currency)}</option>)}</select></label><label className={labelClass}>Allocation amount<input className={inputClass} name="allocationAmount" inputMode="decimal" placeholder="0.00"/></label></div>):<p className="text-sm text-muted-foreground">This company has no unpaid invoices; the payment will be recorded as unapplied.</p>}
      </div>
      <SubmitButton className={`${buttonClass} lg:col-span-2`} pendingText="Recording…">Record payment</SubmitButton>
    </form></BdCard>
    <div className="flex gap-4"><Link className="text-primary hover:underline" href="/dashboard/payments">← Payments</Link><Link className="text-primary hover:underline" href={`/dashboard/companies/${companyId}/balance`}>Company balance</Link></div>
  </BdPage>
}
