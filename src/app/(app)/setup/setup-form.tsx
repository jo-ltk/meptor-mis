"use client"

import { useState } from "react"
import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"
import { z } from "zod"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { createInitialAdmin } from "./actions"

const schema = z
  .object({
    token: z.string().min(1, "Enter the setup token from the server environment."),
    name: z.string().trim().min(2, "Enter a name."),
    email: z.email("Enter a valid email."),
    password: z.string().min(12, "Use at least 12 characters."),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ["confirm"], message: "Passwords do not match." })

type Values = z.infer<typeof schema>

export function SetupForm() {
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { token: "", name: "", email: "", password: "", confirm: "" },
  })

  if (done)
    return (
      <Alert>
        <AlertTitle>Administrator created</AlertTitle>
        <AlertDescription>
          You can now{" "}
          <Link className="underline" href="/login">
            sign in
          </Link>
          . Remove SETUP_TOKEN from the environment.
        </AlertDescription>
      </Alert>
    )

  const fields: { name: keyof Values; label: string; type: string; help?: string; auto?: string }[] = [
    { name: "token", label: "Setup token", type: "password", help: "The value of SETUP_TOKEN on the server." },
    { name: "name", label: "Full name", type: "text", auto: "name" },
    { name: "email", label: "Email", type: "email", auto: "email" },
    { name: "password", label: "Password", type: "password", help: "At least 12 characters.", auto: "new-password" },
    { name: "confirm", label: "Confirm password", type: "password", auto: "new-password" },
  ]

  return (
    <form
      noValidate
      onSubmit={form.handleSubmit(async (v) => {
        setError(null)
        const res = await createInitialAdmin({ token: v.token, name: v.name, email: v.email, password: v.password })
        if (res.ok) setDone(true)
        else setError(res.error)
      })}
    >
      <FieldGroup>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {fields.map((f) => (
          <Controller
            key={f.name}
            name={f.name}
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor={f.name}>{f.label}</FieldLabel>
                <Input {...field} id={f.name} type={f.type} autoComplete={f.auto} aria-invalid={fieldState.invalid} />
                {f.help && <FieldDescription>{f.help}</FieldDescription>}
                {fieldState.invalid && <FieldError errors={[fieldState.error]} />}
              </Field>
            )}
          />
        ))}
        <Button type="submit" disabled={form.formState.isSubmitting}>
          {form.formState.isSubmitting && <Spinner />}
          Create administrator
        </Button>
      </FieldGroup>
    </form>
  )
}
