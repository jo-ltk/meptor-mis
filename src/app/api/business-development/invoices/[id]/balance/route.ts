import { NextResponse } from "next/server"
import { apiError } from "@/lib/api"
import { invoiceBalance } from "@/lib/business-development/service"

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params,
      balance = await invoiceBalance(id)
    if (!balance) return NextResponse.json({ error: "Invoice not found." }, { status: 404 })
    return NextResponse.json(balance, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    return apiError(error)
  }
}
