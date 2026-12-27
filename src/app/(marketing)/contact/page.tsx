import type { Metadata } from "next"
import Link from "next/link"
import { serverEnv } from "@/config/server"
import { PublicPage } from "@/components/landing/PublicPage"
import { ContactForm } from "@/components/landing/ContactForm"
import { AccountCta, SignedOutOnly } from "@/components/landing/AccountCtas"
import { isEmail } from "@/lib/validation"

export const metadata: Metadata = {
  title: "Contact",
  description: "Contact the Meptor MIS team about a demo, a licence or your account.",
}

/** The address shown on the page: the configured licence-support mailbox, if there is one. The form works either way. */
function contactEmail() {
  const email = serverEnv.LICENCE_SUPPORT_EMAIL?.trim()
  return email && isEmail(email) ? email : null
}

export default function Page() {
  const email = contactEmail()
  return (
    <PublicPage title="Contact">
      <p style={{ marginTop: 8, lineHeight: 1.7 }}>
        Questions about a demo, a licence or your account? Send us a message below and the Meptor team will reply to the email you give.
        {email ? (
          <>
            {" "}
            You can also email <a href={`mailto:${email}`}>{email}</a>.
          </>
        ) : null}
      </p>
      <ContactForm />
      <SignedOutOnly>
        <p style={{ lineHeight: 1.7 }}>
          Accounts are created by invitation: your company administrator adds users from the dashboard. To have a workspace set up for your
          company, use <AccountCta variant="start" /> or the form above.
        </p>
        <p style={{ lineHeight: 1.7 }}>
          Already a customer? <Link href="/login">Login</Link>, or contact your workspace administrator for account help.
        </p>
      </SignedOutOnly>
    </PublicPage>
  )
}
