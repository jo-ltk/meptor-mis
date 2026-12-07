import Link from "next/link"
import type { Metadata } from "next"
import { Button } from "@/components/ui/button"

export const metadata: Metadata = { title: "Not found — Meptor MIS" }

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">404 — Page not found</h1>
      <p className="text-sm text-muted-foreground">The page you are looking for does not exist or you may not have access.</p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Link href="/">
          <Button variant="default">Go to dashboard</Button>
        </Link>
        <Link href="/login">
          <Button variant="outline">Sign in</Button>
        </Link>
      </div>
    </main>
  )
}
