"use client"

import { useEffect, useRef, useState } from "react"
import { companyChoicesAction } from "@/app/(app)/dashboard/business-development/flow-actions"
import { TextField } from "@/components/form/form-kit"
import type { CompanyChoice } from "@/lib/business-development/flow"

/** The list is sent with the popup up to this many names; past it, typing asks the server for more. */
const SENT = 100

/** Two companies may share a name: the phone number or e-mail tells them apart. */
const labels = (list: CompanyChoice[]) => {
  const same = (c: CompanyChoice) => list.some((x) => x.id !== c.id && x.name.toLowerCase() === c.name.toLowerCase())
  return list.map((c) => ({ ...c, label: same(c) ? `${c.name} · ${c.phone ?? c.email ?? c.id.slice(0, 6)}` : c.name }))
}

/** Type a company, or pick it from the suggestions. Tells its owner which known company the text is, if any. */
export function CompanyField({
  label,
  companies,
  hint,
  onPick,
}: {
  label: string
  companies: CompanyChoice[]
  hint?: (picked: boolean, typed: string) => React.ReactNode
  onPick: (company: CompanyChoice | null) => void
}) {
  const [known, setKnown] = useState(() => labels(companies))
  const [typed, setTyped] = useState("")
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const find = (text: string, list = known) => list.find((c) => c.label.toLowerCase() === text.trim().toLowerCase()) ?? null
  const picked = find(typed)
  useEffect(() => () => clearTimeout(timer.current), [])
  return (
    <TextField
      name="company"
      label={label}
      required
      requiredMessage="Type or choose the company."
      maxLength={180}
      autoComplete="off"
      placeholder="Start typing the name…"
      suggestions={known.map((c) => c.label)}
      hint={hint?.(!!picked, typed)}
      onTextChange={(text) => {
        setTyped(text)
        onPick(find(text))
        clearTimeout(timer.current)
        if (companies.length < SENT || text.trim().length < 2 || find(text)) return
        timer.current = setTimeout(async () => {
          const more = await companyChoicesAction(text).catch(() => null)
          if (!more?.ok || !more.data.length) return
          setKnown((now) => {
            const list = labels([...now, ...more.data.filter((c) => !now.some((x) => x.id === c.id))])
            onPick(find(text, list))
            return list
          })
        }, 250)
      }}
    />
  )
}
