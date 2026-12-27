import { Loader2Icon } from "lucide-react"

/** A check that draws itself. */
export function DrawnCheck() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="check-draw size-4"
    >
      <path pathLength={1} d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  )
}

/** What a button says. While `busy` that text and a spinner (or, once `done`, a check) take its place. The button is never narrower than before. */
export function BusyLabel({ busy, done, children }: { busy?: string; done?: boolean; children: React.ReactNode }) {
  return (
    <span className="inline-grid place-items-center">
      <span className={`col-start-1 row-start-1 inline-flex items-center gap-1.5 ${busy ? "invisible" : ""}`}>{children}</span>
      {busy && (
        <span className="col-start-1 row-start-1 inline-flex items-center gap-1.5">
          {done ? <DrawnCheck /> : <Loader2Icon aria-hidden className="animate-spin" />}
          {busy}
        </span>
      )}
    </span>
  )
}
