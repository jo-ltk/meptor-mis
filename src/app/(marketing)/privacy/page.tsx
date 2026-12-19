import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = { title: "Privacy" }

export default function Page() {
  return (
    <main className="wrap" style={{ padding: "140px 24px 80px", maxWidth: 760, margin: "0 auto" }}>
      <h1>Privacy</h1>
      <p style={{ marginTop: 16, lineHeight: 1.7 }}>
        Meptor MIS is a hosted service, not software you install on your own server. The app runs on Vercel and company data is stored in a
        Supabase (Postgres) database, so Vercel and Supabase process that data as our hosting providers. Your workspace is private to your
        company: only the people your administrators invite can sign in and see it.
      </p>
      <p style={{ marginTop: 16, lineHeight: 1.7 }}>
        This site collects only the details you submit through its forms (such as name, work email, company and message) to respond to demo
        and licence enquiries and to create a demo workspace when you ask for one. We do not sell personal data. For access or deletion
        requests, contact us through the <Link href="/contact">Contact</Link> page.
      </p>
      <p style={{ marginTop: 24 }}>
        <Link href="/">Back to home</Link> · <Link href="/login">Login</Link> · <Link href="/get-started">Get Started</Link>
      </p>
    </main>
  )
}
