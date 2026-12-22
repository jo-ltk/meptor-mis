"use client"

import { Suspense, useState } from "react"
import { apiRequest } from "@/lib/api-client"
import { useSearchParams } from "next/navigation"
import { CheckCircle2, Loader2, MailCheck } from "lucide-react"
import { PAGE_LOADING } from "@/components/loading-timeout"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

function AcceptInvitationInner() {
  const searchParams = useSearchParams()
  const token = searchParams.get("token") ?? ""

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [accepted, setAccepted] = useState(false)

  async function handleAccept() {
    if (!token || submitting) return
    setSubmitting(true)
    setError(null)
    const r = await apiRequest("/organisations/invitations/accept", { method: "POST", body: { token } })
    if (!r.ok) {
      setError(r.error)
      setSubmitting(false)
      return
    }
    setAccepted(true)
    // The new organisation becomes the active one: a full load (like the organisation switcher) so nothing rendered or
    // cached in this tab for the previous organisation survives.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load is the point (identity changed)
    window.location.href = "/dashboard"
  }

  return (
    <div className="mx-auto flex min-h-[70vh] max-w-md items-center justify-center p-4">
      <Card className="w-full">
        <CardHeader>
          <div className="flex items-center gap-2">
            <MailCheck className="h-5 w-5 text-primary" />
            <CardTitle>Organisation invitation</CardTitle>
          </div>
          <CardDescription>Accept this invitation to join the organisation with your signed-in account.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!token ? (
            <div className="space-y-2 text-sm">
              <p className="font-medium">This page needs the link from your invitation.</p>
              <p className="text-muted-foreground">
                Open the link in the invitation email, or ask your administrator to resend it (Administration → User management → Resend).
                They can also copy the link and send it to you directly.
              </p>
            </div>
          ) : accepted ? (
            <div className="flex items-center gap-2 text-sm text-success">
              <CheckCircle2 className="h-4 w-4" />
              <span>Invitation accepted. Redirecting...</span>
            </div>
          ) : (
            <Button onClick={handleAccept} className="w-full" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Accepting...
                </>
              ) : (
                "Accept invitation"
              )}
            </Button>
          )}
          {error && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

export default function AcceptInvitationPage() {
  return (
    <Suspense fallback={<div {...PAGE_LOADING} className="p-8 text-center text-sm text-muted-foreground">Loading invitation...</div>}>
      <AcceptInvitationInner />
    </Suspense>
  )
}
