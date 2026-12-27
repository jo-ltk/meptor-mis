import { Suspense } from "react"
import { serverEnv } from "@/config/server"
import { LoadingWatch } from "@/components/loading-timeout"
import type { Metadata } from "next"
import Link from "next/link"
import { connection } from "next/server"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { userCount } from "./user-count"
import { SetupForm } from "./setup-form"

export const metadata: Metadata = { title: "Initial setup" }

async function SetupContent() {
  await connection()
  const n = await userCount()
  if (n > 0)
    return (
      <div className="space-y-4 text-sm text-muted-foreground">
        <p>Setup is complete – administrators add further users in Administration → User Management.</p>
        <Button nativeButton={false} render={<Link href="/login" />}>
          Go to sign in
        </Button>
      </div>
    )
  if (!serverEnv.SETUP_TOKEN)
    return (
      <div className="space-y-2 text-sm text-muted-foreground">
        <p>Browser setup is disabled because SETUP_TOKEN is not set.</p>
        <p>
          Either set a long random <code>SETUP_TOKEN</code> in the server environment and reload this page, or run{" "}
          <code>pnpm admin:create</code> on the server.
        </p>
      </div>
    )
  return <SetupForm />
}

export default function SetupPage() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center bg-muted p-6 md:p-10">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-page-title">Create the first administrator</CardTitle>
          <CardDescription>This page works only once, while no user accounts exist.</CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<Skeleton className="h-64 w-full" />}>
            <SetupContent />
          </Suspense>
          <LoadingWatch />
        </CardContent>
      </Card>
    </div>
  )
}
