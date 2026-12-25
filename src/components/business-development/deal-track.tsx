import Link from "next/link"
import { CheckIcon, XIcon } from "lucide-react"
import type { Track } from "@/lib/business-development/flow"
import { dealStep, ENQUIRY_CLOSED, STEP_LABEL, trackStops, type Can, type Stage, type Step } from "@/lib/business-development/next-step"
import { cn } from "@/lib/utils"
import { StepButton } from "./steps"

const SAYS: Record<Step["kind"], string> = {
  call: "Call the client",
  quote: "Send them a price",
  send: "Send the quotation to the client, then mark it here",
  accept: "Waiting for the client's answer",
  start: "The client said yes. Start the work",
  finish: "Work is going on",
  invoice: "The work is ready to be invoiced",
  pay: "Waiting for the money",
}

/** The bar under the track: what to do next, and the button that does it. */
export function NextStep({ step, also }: { step: Step; also?: Step | null }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-accent/60 px-4 py-3">
      <p>
        <span className="block text-caption text-muted-foreground">Next step</span>
        <span className="font-medium">{SAYS[step.kind]}</span>
      </p>
      <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:flex-col-reverse">
        {also && <StepButton step={also} size="lg" variant="outline" className="max-sm:w-full" />}
        <StepButton step={step} size="lg" className="max-sm:w-full" />
      </div>
    </div>
  )
}

const EVERYTHING: Can = { manage: true, finance: true, write: true }

/** Without a button: why there is none, so nobody looks for it. */
function waiting(track: Track) {
  const step = dealStep(track, EVERYTHING)
  if (step) return `Next: ${STEP_LABEL[step.kind].toLowerCase()}. Your role cannot do this; ask your manager or finance.`
  if (ENQUIRY_CLOSED.includes(track.enquiryStatus)) return "This enquiry is closed."
  return track.invoices.length ? "All done. Everything is paid." : "Nothing to do here."
}

/** Where this deal stands, from enquiry to paid, and the one thing to do next. On top of every record page of the deal. */
export function DealTrack({
  track,
  here,
  can,
  step,
  also,
  children,
}: {
  track: Track | null
  /** The page this is on. */
  here: Stage
  can: Can
  /** The open record's own next step; without one the deal's is shown. Null: nothing can be done here (archived). */
  step?: Step | null
  /** A second thing that is often done here. */
  also?: Step | null
  /** Instead of the button, where the page follows a change by itself. */
  children?: React.ReactNode
}) {
  if (!track) return null
  const next = step === undefined ? dealStep(track, can) : step
  return (
    <section aria-label="Progress of this deal" className="grid gap-4 rounded-2xl border border-border bg-card p-4 shadow-card sm:p-5">
      <ol className="flex gap-1 sm:gap-2">
        {trackStops(track).map((s) => {
          const current = s.stage === here
          const body = (
            <>
              <span className="flex gap-1.5 max-sm:flex-col sm:items-center">
                <span
                  aria-hidden
                  className={cn(
                    "grid size-5 shrink-0 place-items-center rounded-full border text-[0.6875rem] font-semibold",
                    s.state === "done" && "border-primary bg-primary text-primary-foreground",
                    s.state === "now" && "border-primary bg-card text-primary ring-4 ring-primary/15",
                    s.state === "later" && "border-input text-muted-foreground",
                    s.state === "stopped" && "border-destructive bg-destructive text-destructive-foreground",
                  )}
                >
                  {s.state === "done" ? <CheckIcon className="size-3" /> : s.state === "stopped" ? <XIcon className="size-3" /> : null}
                </span>
                <span className={cn("truncate text-label max-sm:text-caption", s.state === "later" ? "text-muted-foreground" : "text-foreground")}>{s.label}</span>
              </span>
              <span className="mt-1 hidden truncate text-caption text-muted-foreground sm:block">
                {s.note || (s.state === "later" ? "Not yet" : "")}
              </span>
              <span className="sr-only">{s.state === "done" ? "Finished" : s.state === "now" ? "Now" : s.state === "stopped" ? "Closed" : "Later"}</span>
            </>
          )
          const box = cn(
            "block min-w-0 border-t-4 pt-2.5 pb-1",
            s.state === "done" ? "border-primary" : s.state === "now" ? "border-primary/40" : s.state === "stopped" ? "border-destructive" : "border-muted",
          )
          return (
            <li key={s.stage} className="min-w-0 flex-1" aria-current={current ? "page" : undefined}>
              {s.href && !current ? (
                <Link href={s.href} className={cn(box, "rounded-b-md outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring")}>
                  {body}
                </Link>
              ) : (
                <div className={box}>{body}</div>
              )}
            </li>
          )
        })}
      </ol>
      {children ??
        (next ? <NextStep step={next} also={also} /> : step === undefined && <p className="text-body-sm text-muted-foreground">{waiting(track)}</p>)}
    </section>
  )
}
