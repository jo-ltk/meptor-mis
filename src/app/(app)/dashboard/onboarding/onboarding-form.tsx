"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Building2 } from "lucide-react"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { BrandedLoader } from "@/components/branding/branded-loader"
import { SubmitButton, TextField, ValidatedForm } from "@/components/form/form-kit"
import { timeoutSignal } from "@/lib/request-timeout"

function toSlug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
}

export function OnboardingForm() {
  const router = useRouter()
  const [name, setName] = useState("")
  const [slug, setSlug] = useState("")
  const [slugTouched, setSlugTouched] = useState(false)
  const [created, setCreated] = useState(false)

  if (created) return <BrandedLoader message="Creating your workspace…" name={name.trim()} />
  return (
    <div className="mx-auto flex min-h-[70vh] max-w-lg items-center justify-center p-4">
      <Card className="w-full">
        <CardHeader>
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-primary" />
            <CardTitle>Create your organisation</CardTitle>
          </div>
          <CardDescription>Set up a new organisation workspace. You will be assigned as the organisation owner.</CardDescription>
        </CardHeader>
        <CardContent>
          <ValidatedForm
            action={async (form) => {
              const orgName = String(form.get("name") ?? "").trim()
              const slug = String(form.get("slug") ?? "").trim()
              setName(orgName)
              const limit = timeoutSignal(30_000)
              try {
                const res = await fetch("/api/organisations", {
                  method: "POST",
                  signal: limit.signal,
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ name: orgName, slug }),
                })
                const data = (await res.json()) as { error?: string }
                if (!res.ok) return { error: data.error ?? "Failed to create organisation." }
                setCreated(true)
                router.replace("/dashboard/onboarding")
                router.refresh()
              } catch {
                if (limit.timedOut())
                  return { error: "The server did not answer in time. Reload the page to see whether your workspace was created, then try again if it was not." }
                return { error: "Network error while creating organisation." }
              } finally {
                limit.done()
              }
            }}
            errorTitle="Organisation not created"
            className="grid gap-x-4 gap-y-3"
          >
            <TextField
              id="org-name"
              name="name"
              label="Organisation name"
              value={name}
              onTextChange={(v) => {
                setName(v)
                if (!slugTouched) setSlug(toSlug(v))
              }}
              required
              validate={(v) => (v.trim().length >= 2 ? null : "Enter at least 2 characters.")}
              maxLength={100}
              placeholder="Acme Consulting"
              autoFocus
            />
            <TextField
              id="org-slug"
              name="slug"
              label="Organisation slug"
              value={slug}
              onTextChange={(v) => {
                setSlug(v)
                setSlugTouched(true)
              }}
              required
              validate={(v) =>
                /^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(v)
                  ? null
                  : "Use lowercase letters, numbers, and hyphens; start and end with a letter or number."
              }
              allow={/^[a-z0-9-]*$/}
              maxLength={60}
              placeholder="acme-consulting"
              hint="Lowercase letters, numbers, and hyphens only. Must be unique."
            />
            <SubmitButton className="w-full">Create organisation</SubmitButton>
          </ValidatedForm>
        </CardContent>
      </Card>
    </div>
  )
}
