"use client"

import { useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"
import { z } from "zod"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { authClient } from "@/lib/auth-client"
import { withSaveTimeout } from "@/lib/save-timeout"

const schema = z
  .object({
    password: z.string().min(10, "Use at least 10 characters.").max(128, "Use at most 128 characters."),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "The passwords do not match." })

export function ResetPasswordForm() {
  const params = useSearchParams()
  const token = params.get("token")
  const linkError = params.get("error")
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { password: "", confirm: "" } })

  if (!token || linkError) {
    return (
      <div className="flex flex-col gap-4">
        <Alert variant="destructive">
          <AlertDescription>This reset link is missing or has expired. Request a new one.</AlertDescription>
        </Alert>
        <Link href="/login/forgot-password" className="text-center text-sm underline-offset-4 hover:underline">
          Request a new link
        </Link>
      </div>
    )
  }

  if (done) {
    return (
      <div className="flex flex-col gap-4">
        <Alert>
          <AlertDescription>Your password has been changed. You can now sign in with the new password.</AlertDescription>
        </Alert>
        <Link href="/login" className="text-center text-sm underline-offset-4 hover:underline">
          Go to sign in
        </Link>
      </div>
    )
  }

  async function onSubmit(values: z.infer<typeof schema>) {
    setError(null)
    const answer = await withSaveTimeout(authClient.resetPassword({ newPassword: values.password, token: token! }), 15_000).catch(() => null)
    // The link works once, so a lost answer may mean the password did change.
    if (!answer) return setError("We could not confirm the change. Try to sign in with the new password. If that fails, try again here.")
    const { error } = answer
    if (error) {
      setError(
        [
          error.message || error.statusText || "Could not reset the password.",
          error.code && `code: ${error.code}`,
          error.status && `HTTP ${error.status}`,
        ]
          .filter(Boolean)
          .join(" · "),
      )
      return
    }
    setDone(true)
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
          name="password"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="password">New password</FieldLabel>
              <Input {...field} id="password" type="password" autoComplete="new-password" aria-invalid={fieldState.invalid} />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Controller
          name="confirm"
          control={form.control}
          render={({ field, fieldState }) => (
            <Field data-invalid={fieldState.invalid}>
              <FieldLabel htmlFor="confirm">Confirm new password</FieldLabel>
              <Input {...field} id="confirm" type="password" autoComplete="new-password" aria-invalid={fieldState.invalid} />
              {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
            </Field>
          )}
        />
        <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Spinner />}
          Set new password
        </Button>
      </FieldGroup>
    </form>
  )
}
