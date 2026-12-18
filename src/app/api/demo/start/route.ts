import { connection, NextResponse } from "next/server"
import { demoSignupEnabled, demoSignupSchema } from "@/lib/demo/model"
import { createDemoAccount } from "@/lib/demo/service"
import { clientIp, rateLimitedResponse } from "@/lib/rate-limit"

/**
 * Start a free demo: creates the account only. The caller then signs in through the normal sign-in (Better Auth) and creates the
 * demo workspace on the organisation page, where the server grants the demo licence. Off unless DEMO_SIGNUP=on. Never creates an
 * administrator, never links an external account, and never touches an existing account.
 */
export async function POST(req: Request) {
  await connection()
  if (!demoSignupEnabled()) return NextResponse.json({ ok: false, error: "Sign-up is not available right now." }, { status: 404 })

  let raw: unknown
  try {
    const text = await req.text()
    if (new TextEncoder().encode(text).byteLength > 4_000)
      return NextResponse.json({ ok: false, error: "That request is too large." }, { status: 413 })
    raw = JSON.parse(text)
  } catch {
    return NextResponse.json({ ok: false, error: "That request could not be read." }, { status: 400 })
  }
  const parsed = demoSignupSchema.safeParse(raw)
  if (!parsed.success)
    return NextResponse.json({ ok: false, error: parsed.error.issues[0]?.message ?? "Please check your details." }, { status: 422 })
  const body = parsed.data
  if (body.website) return NextResponse.json({ ok: false, error: "That request could not be accepted." }, { status: 422 })

  const ip = clientIp(req.headers)
  const limited =
    (await rateLimitedResponse(`demo-start:ip:${ip}`, 5, 3600)) ??
    (await rateLimitedResponse(`demo-start:email:${body.email.toLowerCase()}`, 3, 3600))
  if (limited) return limited

  const r = await createDemoAccount(body)
  if (!r.ok) {
    if (r.code === "exists")
      return NextResponse.json(
        { ok: false, error: "An account with this email may already exist. Try signing in instead." },
        { status: 409 },
      )
    return NextResponse.json({ ok: false, error: "We could not create your account. Please try again shortly." }, { status: 500 })
  }
  return NextResponse.json({ ok: true }, { status: 201 })
}
