/**
 * Invoice PDF download: GET /api/business-development/invoices/:id/pdf (?inline=1 to open in the browser).
 * Same access rules as the invoice page (bd:view; employees only for work assigned to them). Downloads are audit-logged.
 */
import { NextResponse } from "next/server"
import { apiError } from "@/lib/api"
import { audit } from "@/lib/audit"
import { invoiceDocument } from "@/lib/business-development/service"
import { invoicePdfFilename, renderInvoicePdf } from "@/lib/business-development/invoice-pdf"
import { requirePermission, withRequestUser } from "@/lib/session"

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requirePermission("bd:view")
    const { id } = await params
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Invoice not found." }, { status: 404 })
    const doc = await withRequestUser(user, () => invoiceDocument(id))
    if (!doc) return NextResponse.json({ error: "Invoice not found." }, { status: 404 })
    const pdf = await renderInvoicePdf(doc)
    await audit({
      userId: user.id,
      userEmail: user.email,
      action: "bd.invoice.pdf",
      entity: "bd_invoice",
      entityId: id,
      details: { invoiceNumber: doc.number },
    })
    const inline = new URL(request.url).searchParams.get("inline") === "1"
    return new Response(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `${inline ? "inline" : "attachment"}; filename="${invoicePdfFilename(doc.number)}"`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    })
  } catch (error) {
    return apiError(error)
  }
}
