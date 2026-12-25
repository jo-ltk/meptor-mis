import { redirect } from "next/navigation"

/** Plan, payments and receipts live on the Licence page. Kept for old links. */
export default function BillingPage() {
  redirect("/dashboard/admin/settings/licence")
}
