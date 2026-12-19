import type { Metadata } from "next"
import { PublicPage } from "@/components/landing/PublicPage"

export const metadata: Metadata = { title: "Terms" }

export default function Page() {
  return (
    <PublicPage title="Terms">
      <p style={{ marginTop: 16, lineHeight: 1.7 }}>
        Meptor MIS is provided under a one-time licence for your company&apos;s internal use, as a hosted service: the app runs on Vercel
        and your data is stored in Supabase, so there is no server of your own to install or maintain. Demo workspaces are time-limited
        trials with sample limits and are not a licence. You are responsible for your user accounts and the data your team enters. The
        software is provided as agreed in your licence document.
      </p>
    </PublicPage>
  )
}
