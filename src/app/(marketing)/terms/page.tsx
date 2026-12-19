import type { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = { title: "Terms" }

export default function Page() {
  return (
    <main className="wrap" style={{ padding: "140px 24px 80px", maxWidth: 760, margin: "0 auto" }}>
      <h1>Terms</h1>
      <p style={{ marginTop: 16, lineHeight: 1.7 }}>
        Meptor MIS is provided under a one-time licence for your company&apos;s internal use, as a hosted service: the app runs on Vercel
        and your data is stored in Supabase, so there is no server of your own to install or maintain. Demo workspaces are time-limited
        trials with sample limits and are not a licence. You are responsible for your user accounts and the data your team enters. The
        software is provided as agreed in your licence document.
      </p>
      <p style={{ marginTop: 24 }}>
        <Link href="/">Back to home</Link> · <Link href="/login">Login</Link> · <Link href="/get-started">Get Started</Link>
      </p>
    </main>
  )
}
