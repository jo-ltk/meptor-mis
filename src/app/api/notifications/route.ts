import { NextResponse } from "next/server"
import { apiError } from "@/lib/api"
import { notificationsFor } from "@/lib/notifications/service"
import { getCurrentUser, SessionEndedError } from "@/lib/session"

/** The notification bell's feed for the signed-in user (polled about once a minute while the tab is visible). */
export async function GET() {
  try {
    const user = await getCurrentUser()
    if (!user) throw new SessionEndedError()
    const items = await notificationsFor(user)
    return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } })
  } catch (error) {
    return apiError(error)
  }
}
