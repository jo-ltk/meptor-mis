import "server-only"
import { Resend } from "resend"

/**
 * Transactional mail sent by the Resend SDK. Keys and sender addresses are server-only.
 */
export class EmailNotConfiguredError extends Error {}

export async function sendEmail({
  to,
  subject,
  html,
  text,
  from,
  replyTo,
  idempotencyKey,
}: {
  to: string
  subject: string
  html: string
  text: string
  from?: string
  replyTo?: string
  idempotencyKey?: string
}): Promise<string> {
  const apiKey = process.env.RESEND_API_KEY
  const sender = from || process.env.MAIL_FROM
  if (!apiKey || !sender) throw new EmailNotConfiguredError("Email sending is not configured.")
  const resend = new Resend(apiKey)
  const { data, error } = await resend.emails.send(
    { from: sender, to: [to], subject, html, text, ...(replyTo ? { replyTo } : {}) },
    idempotencyKey ? { idempotencyKey } : undefined,
  )
  if (error || !data?.id) throw new Error(`Email provider rejected the request${error?.statusCode ? ` (HTTP ${error.statusCode})` : ""}.`)
  return data.id
}

export async function sendPasswordResetEmail(to: string, url: string) {
  await sendEmail({
    to,
    subject: "Reset your Meptor MIS password",
    text: `We received a request to reset your Meptor MIS password.\n\nOpen this link to choose a new password (valid for 1 hour):\n${url}\n\nIf you did not ask for this, you can ignore this email.`,
    html: `<p>We received a request to reset your Meptor MIS password.</p><p><a href="${url}">Choose a new password</a> (valid for 1 hour).</p><p>If you did not ask for this, you can ignore this email.</p>`,
  })
}
