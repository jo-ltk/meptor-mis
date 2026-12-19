import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = { title: "Privacy" }

export default function Page() {
  return (
    <main className="wrap" style={{ padding: "140px 24px 80px", maxWidth: 760, margin: "0 auto" }}>
      <h1>Privacy</h1>
      <p style={{ marginTop: 16, lineHeight: 1.7 }}>Meptor MIS is self-hosted: your company data stays on infrastructure your company controls. This site collects only the details you submit through its forms (name, work email and message) to respond to demo and licence enquiries. We do not sell personal data. For access or deletion requests, contact us through the Contact page.</p>
      <p style={{ marginTop: 24 }}>
        <Link href="/">Back to home</Link> · <Link href="/login">Login</Link> · <Link href="/get-started">Get Started</Link>
      </p>
    </main>
  )
}
