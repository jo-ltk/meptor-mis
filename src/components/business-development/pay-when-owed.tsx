import "server-only"
import { hasUnpaidInvoice } from "@/lib/business-development/service"
import { RecordPaymentButton } from "./steps"

/** Record payment, only once there is an invoice to pay: the company's own, or any invoice on a list page. */
export async function PayWhenOwed({ company }: { company?: { id: string; name: string } }) {
  const owed = await hasUnpaidInvoice(company?.id).catch((e: unknown) => {
    console.error("[bd] unpaid invoices:", e instanceof Error ? e.message : e)
    return false
  })
  return owed ? <RecordPaymentButton company={company} /> : null
}
