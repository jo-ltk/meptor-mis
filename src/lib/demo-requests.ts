import "server-only"
import { and, eq, lt, or, sql } from "drizzle-orm"
import { getDb } from "@/db"
import { demoRequests } from "@/db/schema"
import { CONTACT_MESSAGE_PREFIX, DEMO_REQUEST_KIND_LABEL, demoRequestKind } from "@/lib/demo-request-kind"
import { formatDateTime } from "@/lib/dates"
import { demoEmailSettings, EmailDeliveryError, EmailNotConfiguredError, sendEmail } from "@/lib/email"
import { EMAIL_COLOURS as E, PAPER } from "@/lib/fixed-colours"

export type DemoRequestEmailStatus = "pending" | "sending" | "sent" | "failed"

export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
const text = (value: string | null | undefined) => value?.trim() || "—"

export async function deliverDemoRequestEmail(requestId: string): Promise<DemoRequestEmailStatus> {
  const db = getDb()
  const [record] = await db.select().from(demoRequests).where(eq(demoRequests.id, requestId)).limit(1)
  if (!record) throw new Error("Demo request not found.")
  if (record.emailDeliveryStatus === "sent") return "sent"

  const now = new Date()
  const staleSending = new Date(now.getTime() - 10 * 60 * 1000)
  const [claimed] = await db
    .update(demoRequests)
    .set({
      emailDeliveryStatus: "sending",
      emailAttempts: sql`${demoRequests.emailAttempts} + 1`,
      emailLastAttemptAt: now,
      emailLastError: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(demoRequests.id, requestId),
        or(
          eq(demoRequests.emailDeliveryStatus, "pending"),
          eq(demoRequests.emailDeliveryStatus, "failed"),
          and(eq(demoRequests.emailDeliveryStatus, "sending"), lt(demoRequests.emailLastAttemptAt, staleSending)),
        ),
      ),
    )
    .returning({ id: demoRequests.id })

  if (!claimed) {
    const [current] = await db
      .select({ status: demoRequests.emailDeliveryStatus })
      .from(demoRequests)
      .where(eq(demoRequests.id, requestId))
      .limit(1)
    return (current?.status as DemoRequestEmailStatus | undefined) ?? "pending"
  }

  try {
    const settings = demoEmailSettings()
    const kind = demoRequestKind(record.intent, record.message)
    const message = kind === "contact" ? (record.message ?? "").slice(CONTACT_MESSAGE_PREFIX.length) : record.message
    const modules = record.modules as { recruitment?: boolean; hrServices?: boolean; businessDevelopment?: boolean }
    const lines = [
      ["Request type", DEMO_REQUEST_KIND_LABEL[kind]],
      ["Name", record.name],
      ["Email", record.email],
      ["Phone", text(record.phone)],
      ["Company", record.company],
      ["Team size", text(record.teamSize)],
      [
        "Modules",
        [modules.recruitment && "Recruitment", modules.hrServices && "HR Services", modules.businessDevelopment && "Business Development"]
          .filter(Boolean)
          .join(", ") || "—",
      ],
      ["Message", text(message)],
      ["Submitted", formatDateTime(record.createdAt)],
      ["Request ID", record.id],
    ] as const
    const htmlRows = lines
      .map(
        ([label, value]) =>
          `<tr><th align="left" style="padding:10px 14px;color:${E.muted};font-size:13px;font-weight:600;vertical-align:top">${escapeHtml(label)}</th><td style="padding:10px 14px;color:${E.text};font-size:14px;white-space:pre-wrap">${escapeHtml(String(value))}</td></tr>`,
      )
      .join("")
    const html = `<div style="margin:0;background:${E.page};padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:${E.text}"><div style="max-width:640px;margin:0 auto;background:${PAPER};border:1px solid ${E.line};border-radius:16px;overflow:hidden"><div style="background:${E.banner};padding:24px 28px;color:${E.onBanner}"><div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:${E.highlight}">Meptor MIS</div><h1 style="margin:8px 0 0;font-size:24px;line-height:1.2">New ${DEMO_REQUEST_KIND_LABEL[kind].toLowerCase()}</h1></div><table role="presentation" style="width:100%;border-collapse:collapse">${htmlRows}</table></div></div>`
    const plain = lines.map(([label, value]) => `${label}: ${String(value)}`).join("\n")
    const emailId = await sendEmail({
      ...settings,
      replyTo: record.email,
      subject: `New Meptor MIS ${DEMO_REQUEST_KIND_LABEL[kind].toLowerCase()}`,
      html,
      text: plain,
      idempotencyKey: `demo-request/${record.id}`,
    })
    await db
      .update(demoRequests)
      .set({ emailDeliveryStatus: "sent", emailProviderId: emailId, emailLastError: null, emailSentAt: new Date(), updatedAt: new Date() })
      .where(eq(demoRequests.id, requestId))
    return "sent"
  } catch (error) {
    // Never a silent "pending": record WHY on the row (variable names / provider status only, no
    // values) so the admin page shows exactly what to fix, and log it with the request id.
    // Configuration problems stay "pending" (the outbox row is retryable once Vercel env is fixed);
    // provider rejections are "failed" and retryable from admin.
    const notConfigured = error instanceof EmailNotConfiguredError
    const status = notConfigured ? "pending" : "failed"
    const detail = notConfigured
      ? `configuration_missing:${error.problems.map((p) => `${p.variable}(${p.problem})`).join(",") || "unknown"}`
      : error instanceof EmailDeliveryError
        ? `delivery_failed:${error.statusCode ?? "network"}:${error.providerName ?? "unknown"}`
        : "delivery_failed:unknown"
    await db
      .update(demoRequests)
      .set({ emailDeliveryStatus: status, emailLastError: detail, updatedAt: new Date() })
      .where(eq(demoRequests.id, requestId))
    console.error(`[email] demo request ${requestId} notification NOT SENT (${status}): ${detail}`)
    return status
  }
}
