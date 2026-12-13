"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Building2, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { BrandedLoader } from "@/components/branding/branded-loader"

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
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState(false)

  function handleNameChange(value: string) {
    setName(value)
    if (!slugTouched) {
      setSlug(toSlug(value))
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setError(null)

    try {
      const res = await fetch("/api/organisations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), slug: slug.trim() }),
      })
      const data = (await res.json()) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? "Failed to create organisation.")
        setSubmitting(false)
        return
      }
      setCreated(true)
      router.replace("/dashboard/onboarding")
      router.refresh()
    } catch {
      setError("Network error while creating organisation.")
      setSubmitting(false)
    }
  }

  if (created) return <BrandedLoader message="Creating your workspace…" name={name.trim()} />
  return (
    <div className="mx-auto flex min-h-[70vh] max-w-lg items-center justify-center p-4">
      <Card className="w-full">
        <CardHeader>
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-primary" />
            <CardTitle>Create your organisation</CardTitle>
          </div>
          <CardDescription>
            Set up a new organisation workspace. You will be assigned as the organisation owner.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="org-name">Organisation name</Label>
              <Input
                id="org-name"
                name="name"
                placeholder="Acme Consulting"
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                required
                minLength={2}
                maxLength={100}
                disabled={submitting}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="org-slug">Organisation slug</Label>
              <Input
                id="org-slug"
                name="slug"
                placeholder="acme-consulting"
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true)
                  setSlug(e.target.value.toLowerCase())
                }}
                required
                minLength={2}
                maxLength={60}
                pattern="[a-z0-9][a-z0-9-]*[a-z0-9]"
                disabled={submitting}
              />
              <p className="text-xs text-muted-foreground">
                Lowercase letters, numbers, and hyphens only. Must be unique.
              </p>
            </div>

            {error && (
              <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">
                {error}
              </p>
            )}

            <Button type="submit" className="w-full" disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creating organisation...
                </>
              ) : (
                "Create organisation"
              )}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
