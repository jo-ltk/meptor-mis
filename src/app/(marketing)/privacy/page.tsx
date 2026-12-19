import type { Metadata } from "next"
import { connection } from "next/server"
import Link from "next/link"
import { PublicPage } from "@/components/landing/PublicPage"
import { getStartedHref, siteConfig } from "@/config/site"
import { demoSignupEnabled } from "@/lib/demo/model"

export const instant = false

export const metadata: Metadata = { title: "Privacy" }

const h2 = { marginTop: 12, fontSize: 22, fontWeight: 650 } as const
const p = { lineHeight: 1.7 } as const

export default async function Page() {
  await connection()
  // Only describe the demo sign-up when it is actually open on this deployment (read at request time, like the sign-up pages).
  const signup = !siteConfig.leadForms && demoSignupEnabled()
  return (
    <PublicPage title="Privacy">
      <p style={p}>
        Meptor MIS is a hosted service, not software you install on your own server. The app runs on Vercel and company data is stored in a
        Supabase (Postgres) database, so Vercel and Supabase process that data as our hosting providers. Your workspace is private to your
        company: only the people your administrators invite can sign in and see it.
      </p>
      <h2 style={h2}>What this website collects</h2>
      <ul style={{ ...p, paddingLeft: 20, listStyle: "disc", display: "grid", gap: 6 }}>
        <li>
          <Link href="/contact">Contact form</Link>: your name, work email, company (optional) and message.
        </li>
        <li>
          <Link href={getStartedHref}>{signup ? "Get Started" : "Request a demo or licence"}</Link>
          {signup
            ? ": your name, work email and password, to create a 14-day demo workspace you then set up."
            : ": your name, work email, phone (optional), company, team size, the modules you are interested in and your message."}
        </li>
        <li>
          <Link href="/login">Login</Link>: your email and password (or Google sign-in where your company enabled it), checked to sign you
          in. Signing in sets a session cookie that keeps you logged in; it is not used for advertising.
        </li>
      </ul>
      <p style={p}>
        We use form details only to reply to that enquiry or set up the workspace you asked for, and we email them to the Meptor team for
        that purpose. Error reports from the app may be sent to our error-monitoring provider with query strings and personal details
        removed. We do not use advertising trackers and we do not sell personal data.
      </p>
      <h2 style={h2}>Data inside your workspace</h2>
      <p style={p}>
        Records your team enters (candidates, clients, invoices and so on) belong to your company. Your administrators control who can see
        them and can export them at any time.
      </p>
      <p style={p}>
        For access, correction or deletion requests, contact us through the <Link href="/contact">Contact</Link> page.
      </p>
    </PublicPage>
  )
}
