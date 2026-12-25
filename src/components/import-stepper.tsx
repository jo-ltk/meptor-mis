import { CheckIcon, XIcon } from "lucide-react"
import { cn } from "@/lib/utils"

export type StepState = "done" | "current" | "upcoming" | "error"

/**
 * Header of the Excel import wizard: an ordered list of steps. Done = tinted circle with a check,
 * current = theme-coloured circle, upcoming = outlined, error = destructive. Under 768px it collapses to
 * "Step 3 of 5 · Map columns".
 */
export function ImportStepper({
  steps,
  current,
  states,
  className,
}: {
  steps: string[]
  current: number
  states?: Partial<Record<number, StepState>>
  className?: string
}) {
  const stateOf = (i: number): StepState => states?.[i] ?? (i < current ? "done" : i === current ? "current" : "upcoming")
  return (
    <nav aria-label="Import steps" className={className}>
      <p className="text-label text-foreground md:hidden">
        Step {current + 1} of {steps.length} · {steps[current]}
      </p>
      <ol className="hidden flex-wrap items-center gap-x-3 gap-y-2 md:flex">
        {steps.map((s, i) => {
          const st = stateOf(i)
          return (
            <li key={s} className="flex items-center gap-3" aria-current={st === "current" ? "step" : undefined}>
              <span className="flex items-center gap-2">
                <span
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium tabular-nums",
                    st === "done" && "border-transparent bg-secondary text-secondary-foreground",
                    st === "current" && "border-transparent bg-primary text-primary-foreground",
                    st === "upcoming" && "border-input text-muted-foreground",
                    st === "error" && "border-transparent bg-destructive text-destructive-foreground",
                  )}
                >
                  {st === "done" ? (
                    <CheckIcon className="size-3.5" aria-hidden />
                  ) : st === "error" ? (
                    <XIcon className="size-3.5" aria-hidden />
                  ) : (
                    i + 1
                  )}
                </span>
                <span className={cn("text-label", st === "current" ? "font-semibold text-foreground" : "text-muted-foreground")}>
                  {s}
                  <span className="sr-only">{st === "done" ? " (done)" : st === "error" ? " (needs attention)" : ""}</span>
                </span>
              </span>
              {i < steps.length - 1 && <span aria-hidden className="h-px w-6 bg-border lg:w-10" />}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}
