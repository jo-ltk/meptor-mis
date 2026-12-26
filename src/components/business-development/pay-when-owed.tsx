import "server-only"
import { hasUnpaidInvoice } from "@/lib/business-development/service"
import { safeErrorFacts } from "@/lib/db-errors"
import { anyInvoiceUnpaid } from "@/lib/follow-up-badge"
import { getCurrentUser } from "@/lib/session"
import { BdMoreActions } from "./steps"

/** Record payment, only once there is an invoice to pay: the company's own, or any invoice on a list page. */
export async function PayWhenOwed({ company }: { company?: { id: string; name: string } }) {
  const user = await getCurrentUser()
  const owed = await (company || !user ? hasUnpaidInvoice(company?.id) : anyInvoiceUnpaid(user)).catch((e: unknown) => {
    console.error("[bd] unpaid invoices:", safeErrorFacts(e))
    return false
  })
  return owed ? <BdMoreActions add={{ paymentFrom: company }} /> : null
}
