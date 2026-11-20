import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { BdCard, BdError, BdPage, buttonClass, tableClass } from "@/components/business-development/shared"
import { ConfirmSubmit } from "@/components/business-development/confirm-submit"
import { listQuotes } from "@/lib/business-development/service"
import { decideQuotationAction } from "../business-development/actions"
import { requirePage } from "@/lib/session"
import { can } from "@/lib/permissions"

type Props={searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Quotations"}
export default function QuotationsPage({searchParams}:Props){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content searchParams={searchParams}/></Suspense>
}

async function Content({searchParams}:Props){
  const [sp,user,rows]=await Promise.all([searchParams,requirePage("bd:view"),listQuotes()])
  const status=typeof sp.status==="string"?sp.status:"",items=status?rows.filter((x)=>x.quote.status===status):rows
  return <BdPage title="Quotations" subtitle="Drafts, decisions, and accepted work">
    <BdError message={typeof sp.error==="string"?sp.error:undefined}/>
    <BdCard title="Quotation register"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Number</th><th>Company</th><th>Date</th><th>Amount</th><th>Status</th><th>Actions</th></tr></thead><tbody>{items.map(({quote,company})=><tr key={quote.id}><td><Link className="text-primary hover:underline" href={`/enquiries/${quote.enquiryId}`}>{quote.quoteNumber}</Link></td><td><Link className="text-primary hover:underline" href={`/companies/${company.id}`}>{company.name}</Link></td><td>{quote.quoteDate}{quote.validUntil&&<small className="block text-muted-foreground">Valid until {quote.validUntil}</small>}</td><td>{new Intl.NumberFormat("en-IN",{style:"currency",currency:quote.currency}).format(quote.amountMinor/100)}</td><td>{quote.status}</td><td>{can(user.role,"bd:manage")&&(quote.status==="Draft"||quote.status==="Sent")?<div className="flex flex-wrap gap-2">{(quote.status==="Draft"?["Sent","Rejected"]:["Accepted","Rejected","Expired"]).map((next)=><form action={decideQuotationAction} key={next}><input type="hidden" name="quotationId" value={quote.id}/><input type="hidden" name="status" value={next}/><ConfirmSubmit className={buttonClass} message={`${next} quotation ${quote.quoteNumber}?`}>{next}</ConfirmSubmit></form>)}</div>:"—"}</td></tr>)}{!items.length&&<tr><td colSpan={6} className="py-8 text-center text-muted-foreground">No quotations match this filter.</td></tr>}</tbody></table></div></BdCard>
  </BdPage>
}
