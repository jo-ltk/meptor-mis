import { NextResponse } from "next/server"

/** Liveness probe: confirms the application process is running. */
export async function GET() {
  return NextResponse.json(
    {
      status: "ok",
      timestamp: new Date().toISOString(),
    },
    { status: 200 },
  )
}
