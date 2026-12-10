import { NextResponse } from "next/server";
import { isEmail } from "@/lib/validation";

interface Payload {
  intent?: string;
  name?: string;
  email?: string;
  phone?: string;
  company?: string;
  size?: string;
  msg?: string;
  modules?: { rec?: boolean; hr?: boolean; bd?: boolean };
}

const clip = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");

/**
 * Receives the Request a Demo / Get Started form. It validates the fields and, when DEMO_REQUEST_WEBHOOK_URL is set,
 * forwards the request there as JSON (Slack, Zapier, your CRM...). Replace the forwarding block to save to your own database or send email.
 */
export async function POST(req: Request) {
  let body: Payload;
  try {
    body = (await req.json()) as Payload;
  } catch {
    return NextResponse.json({ ok: false, error: "That request could not be read." }, { status: 400 });
  }
  const lead = {
    intent: body.intent === "buy" ? "buy" : "demo",
    name: clip(body.name, 120),
    email: clip(body.email, 200),
    phone: clip(body.phone, 40),
    company: clip(body.company, 160),
    size: clip(body.size, 20),
    message: clip(body.msg, 2000),
    modules: { recruitment: !!body.modules?.rec, hrServices: !!body.modules?.hr, businessDevelopment: !!body.modules?.bd },
    receivedAt: new Date().toISOString(),
  };
  if (!lead.name || !lead.company || !isEmail(lead.email)) {
    return NextResponse.json({ ok: false, error: "Please check your name, email and company." }, { status: 422 });
  }

  const hook = process.env.DEMO_REQUEST_WEBHOOK_URL;
  if (!hook) return NextResponse.json({ ok: true, delivered: false });
  try {
    const r = await fetch(hook, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(lead) });
    if (!r.ok) throw new Error(String(r.status));
    return NextResponse.json({ ok: true, delivered: true });
  } catch {
    return NextResponse.json({ ok: false, error: "We could not deliver your request. Please try again shortly." }, { status: 502 });
  }
}
