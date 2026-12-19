import { eq } from "drizzle-orm"
import { connection, NextResponse } from "next/server"
import { z } from "zod"
import { getDb, schema } from "@/db"
import { withTransientRetry } from "@/db/runtime-role"
import { CONTACT_MESSAGE_PREFIX } from "@/lib/demo-request-kind"
import { deliverDemoRequestEmail } from "@/lib/demo-requests"
import { clientIp, rateLimitedResponse } from "@/lib/rate-limit"
import { EMAIL_HINT } from "@/lib/validation"

const payloadSchema = z.object({
  submissionId: z.uuid(),
  /** "contact" is the Contact page form; it is stored as a "demo" row whose message carries CONTACT_MESSAGE_PREFIX (no migration). */
  intent: z.enum(["demo", "buy", "contact"]),
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().pipe(z.email().max(200)),
  phone: z.string().trim().max(40).optional().default(""),
  company: z.string().trim().max(160).optional().default(""),
  size: z.enum(["", "1-10", "11-50", "51-200", "200+"]).optional().default(""),
  msg: z.string().trim().max(2000).optional().default(""),
  website: z.string().max(300).optional().default(""),
  modules: z.object({ rec: z.boolean(), hr: z.boolean(), bd: z.boolean() }).optional().default({ rec: false, hr: false, bd: false }),
})

export async function POST(req: Request) {
  await connection()
  let raw: unknown
  try {
    const text = await req.text()
    if (new TextEncoder().encode(text).byteLength > 12_000)
      return NextResponse.json({ ok: false, error: "That request is too large." }, { status: 413 })
    raw = JSON.parse(text)
  } catch {
    return NextResponse.json({ ok: false, error: "That request could not be read." }, { status: 400 })
  }
  const parsed = payloadSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return NextResponse.json(
      { ok: false, error: issue?.path[0] === "email" ? EMAIL_HINT : "Please check your details and try again." },
      { status: 422 },
    )
  }
  const body = parsed.data
  const contact = body.intent === "contact"
  // Demo/licence requests need the company; a contact message needs the message itself.
  if (contact ? !body.msg : !body.company)
    return NextResponse.json({ ok: false, error: "Please check your details and try again." }, { status: 422 })
  if (body.website) return NextResponse.json({ ok: false, error: "That request could not be accepted." }, { status: 422 })

  // The rate-limit counter is a database write: during a pooler outage it used to throw out of the handler
  // as a 500 HTML page. Retry a transient failure once, then answer friendly 503 JSON (fail closed: never
  // accept an un-rate-limited public submission).
  let limited: Response | null
  try {
    limited = await withTransientRetry(() => rateLimitedResponse(`demo-request:ip:${clientIp(req.headers)}`, 5, 15 * 60), [400])
  } catch {
    console.error("Demo request rate-limit check could not reach the database.")
    return NextResponse.json(
      { ok: false, error: "We are having a temporary problem saving requests. Please try again in a minute." },
      { status: 503 },
    )
  }
  if (limited) return limited

  const db = getDb()
  const { demoRequestSubmissions, demoRequests } = schema
  let saved: { id: string; emailDeliveryStatus: string; duplicate: boolean }
  try {
    // Retry a transient failure once: submissionId is an idempotency key, so if the first attempt actually
    // committed but its acknowledgement was lost, the retry returns the saved row instead of duplicating it.
    saved = await withTransientRetry(
      () =>
        db.transaction(async (tx) => {
          const [reservation] = await tx
            .insert(demoRequestSubmissions)
            .values({ idempotencyKey: body.submissionId, status: "processing" })
            .onConflictDoNothing()
            .returning({ id: demoRequestSubmissions.idempotencyKey })

          if (!reservation) {
            const [existing] = await tx
              .select({ id: demoRequests.id, emailDeliveryStatus: demoRequests.emailDeliveryStatus })
              .from(demoRequests)
              .where(eq(demoRequests.idempotencyKey, body.submissionId))
              .limit(1)
            if (!existing) throw new Error("Idempotency reservation has no request row.")
            return { ...existing, duplicate: true }
          }

          const [request] = await tx
            .insert(demoRequests)
            .values({
              id: crypto.randomUUID(),
              name: body.name,
              email: body.email,
              phone: body.phone || null,
              company: body.company || "Not given",
              teamSize: body.size || null,
              message: contact ? CONTACT_MESSAGE_PREFIX + body.msg : body.msg || null,
              intent: contact ? "demo" : body.intent,
              modules: { recruitment: body.modules.rec, hrServices: body.modules.hr, businessDevelopment: body.modules.bd },
              idempotencyKey: body.submissionId,
            })
            .returning({ id: demoRequests.id, emailDeliveryStatus: demoRequests.emailDeliveryStatus })
          await tx
            .update(demoRequestSubmissions)
            .set({ status: "received" })
            .where(eq(demoRequestSubmissions.idempotencyKey, body.submissionId))
          return { ...request, duplicate: false }
        }),
      [400],
    )
  } catch {
    console.error("Demo request could not be saved.")
    return NextResponse.json(
      { ok: false, error: "We are having a temporary problem saving requests. Please try again in a minute." },
      { status: 503 },
    )
  }

  if (saved.duplicate) {
    // A repeat submission must not strand an unsent notification: if the first attempt was left
    // pending/failed (e.g. email env fixed since), retry delivery now. The claim in
    // deliverDemoRequestEmail + the provider idempotency key prevent a double send.
    let emailStatus = saved.emailDeliveryStatus
    if (emailStatus !== "sent") {
      try {
        emailStatus = await deliverDemoRequestEmail(saved.id)
      } catch {
        console.error("Demo request was saved, but email notification could not be completed.")
      }
    }
    return NextResponse.json({ ok: true, received: true, duplicate: true, requestId: saved.id, emailStatus }, { status: 200 })
  }

  let emailStatus = saved.emailDeliveryStatus
  try {
    emailStatus = await deliverDemoRequestEmail(saved.id)
  } catch {
    console.error("Demo request was saved, but email notification could not be completed.")
  }
  return NextResponse.json({ ok: true, received: true, requestId: saved.id, emailStatus }, { status: 201 })
}
