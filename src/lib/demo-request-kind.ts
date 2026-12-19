/**
 * Public enquiries share one table (`demo_requests`). Its `intent` column only allows "demo" | "buy" (CHECK in 0046), so a
 * Contact-page message is stored as intent "demo" with this marker at the start of its message. Pure, so the API route, the
 * notification email and the platform list all label a request the same way.
 */
export const CONTACT_MESSAGE_PREFIX = "[Contact form] "

export type DemoRequestKind = "demo" | "licence" | "contact"

export function demoRequestKind(intent: string, message: string | null | undefined): DemoRequestKind {
  if (intent === "buy") return "licence"
  return message?.startsWith(CONTACT_MESSAGE_PREFIX) ? "contact" : "demo"
}

export const DEMO_REQUEST_KIND_LABEL: Record<DemoRequestKind, string> = {
  demo: "Demo request",
  licence: "Licence request",
  contact: "Contact message",
}
