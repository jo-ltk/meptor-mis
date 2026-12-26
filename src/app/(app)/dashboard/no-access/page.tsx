import { Suspense } from "react"
import { redirect } from "next/navigation"
import { PageSkeleton } from "@/components/page-skeleton"
import { Mascot } from "@/components/fun/mascot"
import { getCurrentUser, homePathFor } from "@/lib/session"
import { NoAccessActions } from "./actions-client"

export const metadata = { title: "No access" }

/** Where somebody ends whose role has no page here, for example an Employee in a company without Business Development. */
export default function NoAccessPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Content />
    </Suspense>
  )
}

async function Content() {
  const user = await getCurrentUser()
  if (!user) redirect("/login")
  // The administrator may have given access in the meantime.
  const home = await homePathFor(user)
  if (home) redirect(home)
  return (
    <main className="mx-auto flex min-h-[50vh] max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <Mascot name="curious-ghost" size={140} />
      <h1 className="text-2xl font-semibold tracking-tight">There is nothing here for you yet</h1>
      <p className="text-sm text-muted-foreground">
        You are signed in as <span className="font-medium break-all text-foreground">{user.email}</span>, but your role has no pages in this
        company. Ask your administrator to change your role, then check again.
      </p>
      <NoAccessActions />
    </main>
  )
}
