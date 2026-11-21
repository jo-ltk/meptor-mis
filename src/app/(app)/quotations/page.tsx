import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { BdCard, BdError, BdPage, BdPager, BdSaved, buttonClass, inputClass, money, str, tableClass } from "@/components/business-development/shared"
import { SubmitButton } from "@/components/business-development/form-controls"
import { QUOTATION_STATUSES } from "@/lib/business-development/rules"
import { quotePage } from "@/lib/business-development/service"
import { decideQuotationAction } from "../business-development/actions"
import { requirePage } from "@/lib/session"
import { can } from "@/lib/permissions"

type Props={searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Quotations"}
export default function QuotationsPage({searchParams}:Props){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content searchParams={searchParams}/></Suspense>
}

async function Content({searchParams}:Props){
  const [sp,user]=await Promise.all([searchParams,requirePage("bd:view")])
  const status=(QUOTATION_STATUSES as readonly string[]).includes(str(sp.status))?str(sp.status):""
  const result=await quotePage({status:status||undefined,page:Number(str(sp.page))||1})
  return <BdPage title="Quotations" subtitle="Drafts, decisions, and accepted work">
    <BdError message={str(sp.error)||undefined}/>
    <BdSaved saved={sp.saved}/>
    <BdCard title="Quotation register">
      <form className="mb-4 flex flex-wrap gap-2" method="get"><select className={`${inputClass} max-w-xs`} name="status" aria-label="Status" defaultValue={status}><option value="">All statuses</option>{QUOTATION_STATUSES.map((x)=><option key={x}>{x}</option>)}</select><button className={buttonClass}>Filter</button></form>
      <div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Number</th><th>Company</th><th>Date</th><th>Total</th><th>Status</th><th>Actions</th></tr></thead><tbody>{result.rows.map(({quote,company})=><tr key={quote.id}><td><Link className="text-primary hover:underline" href={`/quotations/${quote.id}`}>{quote.quoteNumber}</Link></td><td><Link className="text-primary hover:underline" href={`/companies/${company.id}`}>{company.name}</Link></td><td>{quote.quoteDate}{quote.validUntil&&<small className="block text-muted-foreground">Valid until {quote.validUntil}</small>}</td><td>{money(quote.amountMinor,quote.currency)}</td><td>{quote.status}</td><td>{can(user.role,"bd:manage")&&(quote.status==="Draft"||quote.status==="Sent")?<div className="flex flex-wrap gap-2">{quote.status==="Draft"?<form action={decideQuotationAction}><input type="hidden" name="quotationId" value={quote.id}/><input type="hidden" name="status" value="Sent"/><SubmitButton className={buttonClass} confirm={`Mark quotation ${quote.quoteNumber} as sent?`}>Sent</SubmitButton></form>:<form action={decideQuotationAction}><input type="hidden" name="quotationId" value={quote.id}/><input type="hidden" name="status" value="Accepted"/><SubmitButton className={buttonClass} confirm={`Accept quotation ${quote.quoteNumber}? This creates a work order.`}>Accepted</SubmitButton></form>}<Link className="self-center text-sm text-primary hover:underline" href={`/quotations/${quote.id}`}>Reject / expire…</Link></div>:<Link className="text-primary hover:underline" href={`/quotations/${quote.id}`}>View</Link>}</td></tr>)}{!result.rows.length&&<tr><td colSpan={6} className="py-8 text-center text-muted-foreground">No quotations match this filter.</td></tr>}</tbody></table></div>
      <BdPager {...result} params={sp} path="/quotations"/>
    </BdCard>
  </BdPage>
}
