import { Suspense } from "react"
import { PageSkeleton } from "@/components/page-skeleton"
import Link from "next/link"
import { BdCard, BdError, BdPage, buttonClass, tableClass } from "@/components/business-development/shared"
import { ConfirmSubmit } from "@/components/business-development/confirm-submit"
import { invoiceRegister, unallocatedPayments } from "@/lib/business-development/service"
import { requirePage } from "@/lib/session"
import { can } from "@/lib/permissions"
import { reversePaymentAction } from "../business-development/actions"
import { formatMinorAmount } from "@/lib/business-development/rules"

type Props={searchParams:Promise<Record<string,string|string[]|undefined>>}
export const metadata={title:"Business Development · Invoices"}
export default function InvoicesPage({searchParams}:Props){
  return <Suspense fallback={<PageSkeleton cards={0} charts={0} />}><Content searchParams={searchParams}/></Suspense>
}

async function Content({searchParams}:Props){
  const [sp,user,rows,payments]=await Promise.all([searchParams,requirePage("bd:view"),invoiceRegister(),unallocatedPayments()])
  return <BdPage title="Invoices" subtitle="Balances are calculated from payment allocations">
    <BdError message={typeof sp.error==="string"?sp.error:undefined}/>
    <div className="flex flex-wrap gap-3"><Link className={buttonClass} href="/payments/new">Record payment</Link><Link className="text-primary hover:underline" href="/work">Work orders</Link></div>
    <BdCard title="Invoice register"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Invoice</th><th>Company</th><th>Invoice date</th><th>Due</th><th>Total</th><th>Allocated</th><th>Outstanding</th><th>Status</th></tr></thead><tbody>{rows.map((x)=><tr key={x.invoice.id}><td>{x.invoice.invoiceNumber}</td><td><Link className="text-primary hover:underline" href={`/companies/${x.company.id}`}>{x.company.name}</Link></td><td>{x.invoice.invoiceDate}</td><td>{x.invoice.dueDate??"—"}</td><td>{formatMinorAmount(x.invoice.amountMinor,x.invoice.currency)}</td><td>{formatMinorAmount(x.allocatedMinor,x.invoice.currency)}</td><td className="font-semibold">{formatMinorAmount(x.outstandingMinor,x.invoice.currency)}</td><td>{x.status}</td></tr>)}{!rows.length&&<tr><td colSpan={8} className="py-8 text-center text-muted-foreground">No invoices yet.</td></tr>}</tbody></table></div></BdCard>
    {payments.length>0&&<BdCard title="Unapplied payments"><div className="overflow-x-auto"><table className={tableClass}><thead><tr><th>Company</th><th>Received</th><th>Reference</th><th>Unapplied</th><th>Correction</th></tr></thead><tbody>{payments.map((x)=><tr key={x.payment.id}><td>{x.company.name}</td><td>{x.payment.paymentDate}</td><td>{x.payment.reference??"—"}</td><td>{formatMinorAmount(x.unallocatedMinor,x.payment.currency)}</td><td>{can(user.role,"bd:finance")&&<form action={reversePaymentAction} className="flex gap-2"><input type="hidden" name="paymentId" value={x.payment.id}/><input className="h-9 rounded-md border bg-background px-2" name="reason" placeholder="Correction reason" required/><ConfirmSubmit className={buttonClass} message="Record a new reversal for this payment?">Reverse</ConfirmSubmit></form>}</td></tr>)}</tbody></table></div></BdCard>}
  </BdPage>
}
