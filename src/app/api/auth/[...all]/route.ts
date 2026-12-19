import { toNextJsHandler } from "better-auth/next-js"
import { NextResponse } from "next/server"
import { ensureDatabase } from "@/db/bootstrap"
import { isTransientConnectionError } from "@/db/runtime-role"
import { getAuth } from "@/lib/auth"

async function handle(req: Request) {
  try {
    await ensureDatabase()
    const h = toNextJsHandler(getAuth())
    return await (req.method === "GET" ? h.GET(req) : h.POST(req))
  } catch (error) {
    // A saturated pooler / dropped socket must not surface as a 500 HTML page the login form cannot read:
    // answer retryable 503 JSON in Better Auth's error shape. Anything else is a real bug/config error and
    // keeps throwing so it stays visible (including a verified unsafe DB role, which must fail closed).
    if (!isTransientConnectionError(error)) throw error
    console.error("[auth] transient database error; answering 503")
    return NextResponse.json(
      { message: "Sign-in is temporarily unavailable. Please try again in a minute.", code: "DATABASE_UNAVAILABLE" },
      { status: 503, headers: { "retry-after": "30", "cache-control": "no-store" } },
    )
  }
}

export const GET = handle
export const POST = handle
