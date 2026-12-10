import Link from "next/link"
import { Button } from "@/components/ui/button"

export default function AppNotFound() {
  return (
    <main className="mx-auto flex min-h-[50vh] max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-semibold tracking-tight">404 — Page not found</h1>
      <p className="text-sm text-muted-foreground">We couldn&apos;t find that page in your organisation.</p>
      <Link href="/dashboard">
        <Button variant="default">Back to dashboard</Button>
      </Link>
    </main>
  )
}
