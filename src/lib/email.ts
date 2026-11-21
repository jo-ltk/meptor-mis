import "server-only"

/**
 * Transactional email for password reset, sent through Resend's REST API (no SDK dependency).
 * Required environment variables: RESEND_API_KEY, MAIL_FROM (a sender on a domain verified in Resend,
 * e.g. "Meptor MIS <no-reply@yourdomain.com>").
 */
export class EmailNotConfiguredError extends Error {}

export async function sendEmail({ to, subject, html, text }: { to: string; subject: string; html: string; text: string }) {
  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.MAIL_FROM
  if (!apiKey || !from) throw new EmailNotConfiguredError("Email sending is not configured (RESEND_API_KEY and MAIL_FROM are required).")
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, html, text }),
  })
  if (!res.ok) throw new Error(`Email provider responded with HTTP ${res.status}.`)
}

export async function sendPasswordResetEmail(to: string, url: string) {
  await sendEmail({
    to,
    subject: "Reset your Meptor MIS password",
    text: `We received a request to reset your Meptor MIS password.\n\nOpen this link to choose a new password (valid for 1 hour):\n${url}\n\nIf you did not ask for this, you can ignore this email.`,
    html: `<p>We received a request to reset your Meptor MIS password.</p><p><a href="${url}">Choose a new password</a> (valid for 1 hour).</p><p>If you did not ask for this, you can ignore this email.</p>`,
  })
}
