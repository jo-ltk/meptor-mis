import { Badge } from "@/components/ui/badge"
import { VACANCY_STATE_LABEL, type VacancyCandidate, type VacancyState, type VacancySuggestion } from "@/lib/recruitment/vacancy-view"
import type { VacancySummary } from "./vacancy-live-state"

export type VacancyRow = VacancySummary & {
  employerArchived: boolean
  candidates: VacancyCandidate[]
  /** Undefined for a vacancy just added: the page has not looked for them yet. */
  suggestions?: VacancySuggestion[]
}

const LOOK: Record<VacancyState, { variant: "warning" | "secondary" | "success" | "muted"; dot: string }> = {
  needs: { variant: "warning", dot: "bg-warning" },
  shared: { variant: "secondary", dot: "bg-primary" },
  interview: { variant: "secondary", dot: "bg-primary" },
  selected: { variant: "success", dot: "bg-success" },
  filled: { variant: "success", dot: "bg-success" },
  closed: { variant: "muted", dot: "bg-muted-foreground" },
}

export function VacancyStatePill({ state }: { state: VacancyState }) {
  return (
    <Badge variant={LOOK[state].variant}>
      <span aria-hidden className={`size-1.5 rounded-full ${LOOK[state].dot}`} />
      {VACANCY_STATE_LABEL[state]}
    </Badge>
  )
}

/** "1 of 4 filled" with a bar. */
export function FilledBar({ joined, positions }: { joined: number; positions: number }) {
  return (
    <div className="min-w-0">
      <p>
        <span className="font-medium tabular-nums">
          {joined} of {positions}
        </span>{" "}
        <span className="text-muted-foreground">filled</span>
      </p>
      <div aria-hidden className="mt-1.5 h-1.5 max-w-40 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (joined / positions) * 100)}%` }} />
      </div>
    </div>
  )
}
