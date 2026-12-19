import type { Metadata } from "next"
import Link from "next/link"
import { PublicPage } from "@/components/landing/PublicPage"
import { formatInr, siteConfig } from "@/config/site"
import { EDITION_DEFINITIONS } from "@/lib/licence/model"
import { DEMO_DAYS, DEMO_MAX_USERS } from "@/lib/demo/model"

export const metadata: Metadata = { title: "Terms" }

const h2 = { marginTop: 12, fontSize: 22, fontWeight: 650 } as const
const p = { lineHeight: 1.7 } as const
const seats = (n: number | null) => (n === null ? "no user limit" : `up to ${n} users`)

/* Wording follows the licence model the app enforces (src/lib/licence/model.ts, Settings > Licence), so the two never disagree. */
export default function Page() {
  const editions = Object.values(EDITION_DEFINITIONS)
  return (
    <PublicPage title="Terms">
      <p style={p}>
        Meptor MIS is provided as a hosted service for your company&apos;s internal use: the app runs on Vercel and your data is stored in
        Supabase, so there is no server of your own to install or maintain.
      </p>
      <h2 style={h2}>Your licence</h2>
      <p style={p}>
        Full use needs a licence for your organisation, paid once (listed at {formatInr(siteConfig.licencePrice)}), not a recurring
        subscription. Each licence is issued for one organisation and is activated in the app under Settings, Licence, with the licence key
        you receive. The licence sets your edition, the modules included and the number of user seats:
      </p>
      <ul style={{ ...p, paddingLeft: 20, listStyle: "disc", display: "grid", gap: 6 }}>
        {editions.map((e) => (
          <li key={e.id}>
            <b>{e.name}</b>: {e.description} ({seats(e.maxUsers)}).
          </li>
        ))}
      </ul>
      <p style={p}>
        Your licence document states the edition, seats and any end date that apply to you; where it differs from this page, the licence
        document applies. If a licence ends, is suspended or is revoked, your records stay visible and exportable but cannot be changed
        until the licence is renewed or activated again.
      </p>
      <h2 style={h2}>Demo workspaces</h2>
      <p style={p}>
        A demo workspace is a {DEMO_DAYS}-day trial for up to {DEMO_MAX_USERS} users with sample limits. It is not a licence.
      </p>
      <h2 style={h2}>Accounts and data</h2>
      <p style={p}>
        User accounts in a licensed workspace are created by invitation from your organisation&apos;s administrators. You are responsible
        for your user accounts and the data your team enters, and that data remains yours. Questions about these terms:{" "}
        <Link href="/contact">contact us</Link>.
      </p>
    </PublicPage>
  )
}
