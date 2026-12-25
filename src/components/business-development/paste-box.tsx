"use client"

import { useId, useState } from "react"
import { ClipboardPasteIcon } from "lucide-react"
import { Textarea } from "@ui-sdk/react/textarea"
import { controlClass } from "@/components/ui/control"
import { cn } from "@/lib/utils"

/** Paste a message and the form below fills itself. `note` says what was found, or what to do instead. */
export function PasteBox({ label, placeholder, note, onText }: { label: string; placeholder: string; note?: React.ReactNode; onText: (text: string) => void }) {
  const [text, setText] = useState("")
  const id = useId()
  return (
    // data-form-field: what is pasted here is not a value of the form, so it does not count as unsaved typing.
    <div data-form-field="" className="grid gap-2 rounded-xl border border-dashed border-primary/40 bg-primary/5 p-3">
      <label htmlFor={id} className="flex items-center gap-2 text-label text-primary">
        <ClipboardPasteIcon aria-hidden className="size-4" />
        {label}
      </label>
      <Textarea
        id={id}
        rows={text ? 3 : 1}
        value={text}
        placeholder={placeholder}
        maxLength={6000}
        onValueChange={(v) => {
          setText(v)
          onText(v)
        }}
        className={cn(controlClass, "h-auto min-h-10 resize-y bg-card py-2 leading-relaxed sm:h-auto")}
      />
      {note && (
        <p role="status" className="text-caption text-muted-foreground">
          {note}
        </p>
      )}
    </div>
  )
}
