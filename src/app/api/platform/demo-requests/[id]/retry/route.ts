import { eq } from "drizzle-orm"
import { NextResponse } from "next/server"
import { getDb, schema } from "@/db"
import { deliverDemoRequestEmail } from "@/lib/demo-requests"
import { requirePlatformAdmin } from "@/lib/platform-admin"
import { PermissionError, SessionEndedError } from "@/lib/session"

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePlatformAdmin()
    const { id } = await params
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: "Invalid request ID." }, { status: 400 })
    }
    const [exists] = await getDb()
      .select({ id: schema.demoRequests.id })
      .from(schema.demoRequests)
      .where(eq(schema.demoRequests.id, id))
      .limit(1)
    if (!exists) return NextResponse.json({ error: "Request not found." }, { status: 404 })
    const emailStatus = await deliverDemoRequestEmail(id)
    return NextResponse.json({ ok: true, emailStatus }, { headers: { "Cache-Control": "private, no-store" } })
  } catch (error) {
    if (error instanceof SessionEndedError) return NextResponse.json({ error: error.message }, { status: 401 })
    if (error instanceof PermissionError) return NextResponse.json({ error: error.message }, { status: 403 })
    console.error("Demo request email retry failed.")
    return NextResponse.json({ error: "Email retry could not be completed." }, { status: 500 })
  }
}
