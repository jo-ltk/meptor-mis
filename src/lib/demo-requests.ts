import "server-only"
import { and, eq, lt, or, sql } from "drizzle-orm"
import { getDb } from "@/db"
import { demoRequests } from "@/db/schema"
import { CONTACT_MESSAGE_PREFIX, DEMO_REQUEST_KIND_LABEL, demoRequestKind } from "@/lib/demo-request-kind"
import { EmailNotConfiguredError, sendEmail } from "@/lib/email"
import { isEmail } from "@/lib/validation"

export type DemoRequestEmailStatus = "pending" | "sending" | "sent" | "failed"

export const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
const text = (value: string | null | undefined) => value?.trim() || "—"

function getMailSettings() {
  const apiKey = process.env.RESEND_API_KEY?.trim()
  const to = process.env.DEMO_REQUEST_TO_EMAIL?.trim()
  const from = process.env.DEMO_REQUEST_FROM_EMAIL?.trim()
  const senderEmail = from?.match(/<([^<>]+)>/)?.[1] ?? from
  if (!apiKey || !to || !from || !isEmail(to) || !senderEmail || !isEmail(senderEmail)) {
    throw new EmailNotConfiguredError("Demo request email settings are incomplete.")
  }
  if (process.env.NODE_ENV === "production" && senderEmail.toLowerCase().endsWith("@resend.dev")) {
    throw new EmailNotConfiguredError("Production requires a sender address on a verified domain.")
  }
  return { to, from }
}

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
    const settings = getMailSettings()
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
      ["Submitted", record.createdAt.toISOString()],
      ["Request ID", record.id],
    ] as const
    const htmlRows = lines
      .map(
        ([label, value]) =>
          `<tr><th align="left" style="padding:10px 14px;color:#52615a;font-size:13px;font-weight:600;vertical-align:top">${escapeHtml(label)}</th><td style="padding:10px 14px;color:#10221a;font-size:14px;white-space:pre-wrap">${escapeHtml(String(value))}</td></tr>`,
      )
      .join("")
    const html = `<div style="margin:0;background:#f3f5f2;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#10221a"><div style="max-width:640px;margin:0 auto;background:#fff;border:1px solid #dce4de;border-radius:16px;overflow:hidden"><div style="background:#12241d;padding:24px 28px;color:#f1f0ea"><div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#ddee6b">Meptor MIS</div><h1 style="margin:8px 0 0;font-size:24px;line-height:1.2">New ${DEMO_REQUEST_KIND_LABEL[kind].toLowerCase()}</h1></div><table role="presentation" style="width:100%;border-collapse:collapse">${htmlRows}</table></div></div>`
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
    const isConfigured = !(error instanceof EmailNotConfiguredError)
    const status = isConfigured ? "failed" : "pending"
    await db
      .update(demoRequests)
      .set({
        emailDeliveryStatus: status,
        emailLastError: isConfigured ? "delivery_failed" : "configuration_missing",
        updatedAt: new Date(),
      })
      .where(eq(demoRequests.id, requestId))
    if (isConfigured) console.error("Demo request email delivery failed.")
    else console.error("Demo request email notification is pending configuration.")
    return status
  }
}
