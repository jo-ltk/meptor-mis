/** Receipt PDF of one plan payment, for administrators of the organisation that paid. */
import { NextResponse } from "next/server"
import { apiError } from "@/lib/api"
import { readPlanPayment } from "@/lib/billing/plan-payments"
import { renderPlanReceipt } from "@/lib/billing/plan-receipt"
import { requireOrganisationPermission } from "@/lib/organisation-permissions"
import { withOrganisationContext } from "@/lib/organisation-context"
import { requirePermission } from "@/lib/session"

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const me = await requirePermission("settings:manage")
    const { membership } = await requireOrganisationPermission("org:settings:manage")
    const { id } = await params
    const payment = /^[0-9a-f-]{36}$/i.test(id)
      ? await withOrganisationContext(me.id, membership.organisationId, (tx) => readPlanPayment(tx, membership.organisationId, id))
      : null
    if (!payment?.paidAt) return NextResponse.json({ error: "Receipt not found." }, { status: 404 })
    return new Response(new Uint8Array(await renderPlanReceipt(payment, membership.name)), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="Meptor receipt ${payment.id.slice(0, 8)}.pdf"`,
        "cache-control": "private, no-store",
      },
    })
  } catch (error) {
    return apiError(error)
  }
}
