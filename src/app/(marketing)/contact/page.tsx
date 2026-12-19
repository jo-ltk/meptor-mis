import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = { title: "Contact" }

export default function Page() {
  return (
    <main className="wrap" style={{ padding: "140px 24px 80px", maxWidth: 760, margin: "0 auto" }}>
      <h1>Contact</h1>
      <p style={{ marginTop: 16, lineHeight: 1.7 }}>For a demo, licence or support, contact the Meptor team through your administrator, or use Get Started to request a demo workspace. Existing customers: sign in and contact your workspace administrator for account help.</p>
      <p style={{ marginTop: 24 }}>
        <Link href="/">Back to home</Link> · <Link href="/login">Login</Link> · <Link href="/get-started">Get Started</Link>
      </p>
    </main>
  )
}
