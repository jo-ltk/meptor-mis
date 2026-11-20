import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { BdCard, BdError, BdPage, buttonClass, inputClass, labelClass } from "@/components/business-development/shared"
import { listCompanies, listInvoices } from "@/lib/business-development/service"
import { getSettings } from "@/lib/settings"
import { requirePage } from "@/lib/session"
import { createPaymentAction } from "../../business-development/actions"

type Props={searchParams:Promise<Record<string,string|string[]|undefined>>}
const today=()=>new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Kolkata"})
export const metadata={title:"Business Development · Record payment"}
export default function NewPaymentPage({searchParams}:Props){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content searchParams={searchParams}/></Suspense>
}

async function Content({searchParams}:Props){
  await requirePage("bd:finance")
  const sp=await searchParams,companyId=typeof sp.company==="string"?sp.company:""
  const [companies,allInvoices,settings]=await Promise.all([listCompanies(),listInvoices(companyId||undefined),getSettings()])
  const invoices=companyId?allInvoices.filter((x)=>x.invoice.companyId===companyId):allInvoices
  const current=companies.find((x)=>x.id===companyId)
  return <BdPage title="Record payment" subtitle="Only allocated payments count as collected income">
    <BdError message={typeof sp.error==="string"?sp.error:undefined}/>
    <BdCard title="Payment details"><form action={createPaymentAction} className="grid gap-4 lg:grid-cols-2">
      <input type="hidden" name="idempotencyKey" value={crypto.randomUUID()}/>
      <label className={labelClass}>Company<select className={inputClass} name="companyId" required defaultValue={companyId}><option value="">Choose company</option>{companies.map((x)=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label className={labelClass}>Payment received date<input className={inputClass} type="date" name="paymentDate" required defaultValue={today()}/></label>
      <label className={labelClass}>Amount<input className={inputClass} name="amount" inputMode="decimal" placeholder="0.00" required/></label>
      <label className={labelClass}>Currency<select className={inputClass} name="currency" defaultValue={settings.baseCurrency}>{settings.currencies.map((c)=><option key={c}>{c}</option>)}</select></label>
      <label className={labelClass}>Method<input className={inputClass} name="method" placeholder="Bank transfer, UPI, cheque"/></label>
      <label className={labelClass}>Reference<input className={inputClass} name="reference" placeholder="Unique per company"/></label>
      <label className={`${labelClass} lg:col-span-2`}>Notes<textarea className={`${inputClass} min-h-16 py-2`} name="notes"/></label>
      <div className="grid gap-3 lg:col-span-2"><h2 className="font-semibold">Allocate to invoices (optional)</h2><p className="text-sm text-muted-foreground">Allocation must match the selected company and currency. Unallocated amounts remain visible separately.</p>{Array.from({length:4},(_,i)=><div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(120px,1fr)]" key={i}><label className={labelClass}>Invoice {i+1}<select className={inputClass} name="invoiceId" defaultValue=""><option value="">Unallocated</option>{invoices.map((x)=><option key={x.invoice.id} value={x.invoice.id}>{x.invoice.invoiceNumber} · {x.company.name} · {x.invoice.currency}</option>)}</select></label><label className={labelClass}>Allocation amount<input className={inputClass} name="allocationAmount" inputMode="decimal" placeholder="0.00"/></label></div>)}</div>
      <button className={`${buttonClass} lg:col-span-2`}>Record payment</button>
    </form></BdCard>
    <div className="flex gap-4"><Link className="text-primary hover:underline" href="/invoices">← Invoices</Link>{current&&<Link className="text-primary hover:underline" href={`/companies/${current.id}/balance`}>Company balance</Link>}</div>
  </BdPage>
}
