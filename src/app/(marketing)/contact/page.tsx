import type { Metadata } from "next"
import Link from "next/link"
import { PublicPage } from "@/components/landing/PublicPage"
import { AccountCta, SignedOutOnly } from "@/components/landing/AccountCtas"

export const metadata: Metadata = { title: "Contact" }

export default function Page() {
  return (
    <PublicPage title="Contact">
      <p style={{ marginTop: 16, lineHeight: 1.7 }}>
        For a demo or a licence, send us the short form and the Meptor team will reply to the work email you give there. You can also start
        a demo workspace yourself, straight away.
      </p>
      <p style={{ marginTop: 24, display: "flex", flexWrap: "wrap", gap: 12 }}>
        <SignedOutOnly>
          <Link className="mp-btn mp-btn--primary mp-btn--plain" href="/request-demo">
            Request a Demo
          </Link>
        </SignedOutOnly>
        <AccountCta className="mp-btn mp-btn--ghost mp-btn--plain" variant="start" />
      </p>
      <SignedOutOnly>
        <p style={{ marginTop: 24, lineHeight: 1.7 }}>
          Already a customer? <Link href="/login">Login</Link> and contact your workspace administrator for account help.
        </p>
      </SignedOutOnly>
    </PublicPage>
  )
}
