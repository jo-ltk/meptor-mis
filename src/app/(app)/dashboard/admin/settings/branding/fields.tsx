"use client"

import { useId, type ReactNode } from "react"
import { RotateCcwIcon } from "lucide-react"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { normaliseHex } from "@/lib/branding/colour"
import { cn } from "@/lib/utils"

export function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border bg-card p-4 shadow-card md:p-5">
      <h2 className="text-card-title">{title}</h2>
      {description && <p className="mt-0.5 text-body-sm text-muted-foreground">{description}</p>}
      <div className="mt-4 space-y-4">{children}</div>
    </section>
  )
}

export function TextField({
  label,
  value,
  onChange,
  error,
  placeholder,
  hint,
  type = "text",
  maxLength,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  error?: string
  placeholder?: string
  hint?: string
  type?: string
  maxLength?: number
}) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type={type}
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        aria-invalid={!!error}
        aria-describedby={error ? `${id}-e` : hint ? `${id}-h` : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {error ? (
        <p id={`${id}-e`} role="alert" className="text-caption text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-h`} className="text-caption text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

/** Visual picker + HEX input + readability badge + per-colour reset. `value` is the raw text so partial typing is allowed. */
export function ColourField({
  label,
  hint,
  value,
  defaultValue,
  onChange,
  error,
}: {
  label: string
  hint: string
  value: string
  defaultValue: string
  onChange: (v: string) => void
  error?: string
}) {
  const id = useId()
  const valid = normaliseHex(value)
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} colour picker`}
          value={valid ?? defaultValue}
          onChange={(e) => onChange(e.target.value)}
          className="size-9 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
        />
        <Input
          id={id}
          value={value}
          spellCheck={false}
          maxLength={7}
          aria-invalid={!!error}
          onChange={(e) => onChange(e.target.value)}
          className="font-mono uppercase"
        />
        <button
          type="button"
          aria-label={`Reset ${label} to default`}
          title="Reset to default"
          disabled={valid === defaultValue}
          onClick={() => onChange(defaultValue)}
          className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/45 disabled:opacity-30"
        >
          <RotateCcwIcon className="size-4" />
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-caption text-destructive">
          {error}
        </p>
      ) : (
        <p className="text-caption text-muted-foreground">{hint}</p>
      )}
    </div>
  )
}

export function Choice<T extends string>({
  legend,
  value,
  onChange,
  options,
  name,
}: {
  legend: string
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string; icon?: ReactNode; hint?: string }[]
  name: string
}) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-label">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-body-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
              value === o.value
                ? "border-primary bg-accent font-medium text-accent-foreground"
                : "border-border bg-card hover:bg-accent/60",
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="sr-only"
            />
            {o.icon}
            <span>{o.label}</span>
            {o.hint && <span className="hidden text-caption text-muted-foreground sm:inline">{o.hint}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string
  hint?: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex items-start gap-3">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(!!v)} className="mt-0.5" />
      <div>
        <Label htmlFor={id}>{label}</Label>
        {hint && <p className="text-caption text-muted-foreground">{hint}</p>}
      </div>
    </div>
  )
}
