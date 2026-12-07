"use client"

import { safeRedirectPath } from "@/lib/safe-redirect"
import { useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"
import { z } from "zod"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { authClient } from "@/lib/auth-client"

const schema = z.object({
  email: z.email("Please enter a valid email address."),
  password: z.string().min(1, "Please enter your password."),
})

export function LoginForm() {
  const router = useRouter()
  const params = useSearchParams()
  const [error, setError] = useState<string | null>(null)
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { email: "", password: "" } })

  async function onSubmit(values: z.infer<typeof schema>) {
    setError(null)
    const { data, error } = await authClient.signIn.email({ email: values.email, password: values.password })
    if (error) {
      // Show the exact server error so the cause (wrong password, locked account, rate limit, ...) is visible.
      const detail = [error.message || error.statusText || "Sign-in failed.", error.code && `code: ${error.code}`, error.status && `HTTP ${error.status}`]
        .filter(Boolean)
        .join(" · ")
      setError(detail)
      return
    }
    const next = params.get("next")
    const dest = safeRedirectPath(next)
    // With MFA enabled the two-factor client plugin navigates to /login/two-factor; pushing "/" here would race it
    // and bounce the pending sign-in back to /login. Stash the destination so the verify step can return to it.
    if (data && typeof data === "object" && "twoFactorRedirect" in data) {
      try {
        sessionStorage.setItem("mis.post-2fa.next", dest)
      } catch {}
      return
    }
    router.push(dest)
    router.refresh()
  }

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} noValidate>
      <FieldGroup>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Controller
          name="email"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <Input {...field} id="email" type="email" autoComplete="email" aria-invalid={fieldState.invalid} />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Controller
          name="password"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Input {...field} id="password" type="password" autoComplete="current-password" aria-invalid={fieldState.invalid} />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Spinner />}
          Sign in
        </Button>
        <Link href="/login/forgot-password" className="text-center text-sm text-muted-foreground underline-offset-4 hover:underline">
          Forgot password?
        </Link>
      </FieldGroup>
    </form>
  )
}
