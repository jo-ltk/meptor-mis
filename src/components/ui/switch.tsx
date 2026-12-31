"use client"

import { LoaderCircleIcon } from "lucide-react"
import { Switch as SdkSwitch, SwitchThumb } from "@ui-sdk/react/switch"
import { cn } from "@/lib/utils"

/** The app's one on/off switch. `busy` shows a small spinner while the change is saved. */
export function Switch({
  busy = false,
  checked,
  disabled,
  onChange,
  ...label
}: {
  checked: boolean
  disabled?: boolean
  busy?: boolean
  onChange: (checked: boolean) => void
  "aria-label"?: string
  "aria-labelledby"?: string
}) {
  return (
    <SdkSwitch
      {...label}
      checked={checked}
      disabled={disabled || busy}
      aria-busy={busy}
      onCheckedChange={(next) => onChange(next)}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/45 disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-primary" : "bg-muted-foreground/30",
      )}
    >
      <SwitchThumb
        className={cn(
          "pointer-events-none grid size-5 place-items-center rounded-full bg-paper shadow transition-transform motion-reduce:transition-none",
          checked ? "translate-x-[1.35rem]" : "translate-x-0.5",
        )}
      >
        {busy && <LoaderCircleIcon className="size-3 animate-spin text-muted-foreground" aria-hidden />}
      </SwitchThumb>
    </SdkSwitch>
  )
}
