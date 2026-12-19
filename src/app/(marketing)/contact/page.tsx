import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = { title: "Contact" }

export default function Page() {
  return (
    <main className="wrap" style={{ padding: "140px 24px 80px", maxWidth: 760, margin: "0 auto" }}>
      <h1>Contact</h1>
      <p style={{ marginTop: 16, lineHeight: 1.7 }}>
        For a demo or a licence, send us the short form and the Meptor team will reply to the work email you give there. You can also start
        a demo workspace yourself, straight away.
      </p>
      <p style={{ marginTop: 24, display: "flex", flexWrap: "wrap", gap: 12 }}>
        <Link className="mp-btn mp-btn--primary mp-btn--plain" href="/request-demo">
          Request a Demo
        </Link>
        <Link className="mp-btn mp-btn--ghost mp-btn--plain" href="/get-started">
          Get Started
        </Link>
      </p>
      <p style={{ marginTop: 24, lineHeight: 1.7 }}>
        Already a customer? <Link href="/login">Login</Link> and contact your workspace administrator for account help.
      </p>
      <p style={{ marginTop: 24 }}>
        <Link href="/">Back to home</Link>
      </p>
    </main>
  )
}
