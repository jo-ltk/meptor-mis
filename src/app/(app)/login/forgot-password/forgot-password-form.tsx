"use client"

import { useState } from "react"
import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"
import { z } from "zod"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { authAnswer } from "@/lib/auth-adapter"
import { authClient } from "@/lib/auth-client"

const schema = z.object({ email: z.email("Please enter a valid email address.") })

export function ForgotPasswordForm() {
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { email: "" } })

  async function onSubmit(values: z.infer<typeof schema>) {
    setError(null)
    const { error } = await authAnswer(
      authClient.requestPasswordReset({
        email: values.email,
        redirectTo: `${window.location.origin}/login/reset-password`,
      }),
    )
    if (error) {
      setError(
        [
          error.message || error.statusText || "Could not send the reset email.",
          error.code && `code: ${error.code}`,
          error.status && `HTTP ${error.status}`,
        ]
          .filter(Boolean)
          .join(" · "),
      )
      return
    }
    // Same answer whether or not the address has an account, so the form cannot be used to find accounts.
    setSent(true)
  }

  if (sent) {
    return (
      <div className="flex flex-col gap-4">
        <Alert>
          <AlertDescription>If an account exists for that email, a reset link is on its way. The link expires in 1 hour.</AlertDescription>
        </Alert>
        <Link href="/login" className="text-center text-sm text-muted-foreground underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </div>
    )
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
        <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Spinner />}
          Send reset link
        </Button>
        <Link href="/login" className="text-center text-sm text-muted-foreground underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </FieldGroup>
    </form>
  )
}
