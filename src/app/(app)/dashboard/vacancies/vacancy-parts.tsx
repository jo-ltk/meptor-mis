import { PHASE, PhaseBadge, type Phase } from "@/components/sdk/stage-badge"
import { StatusBadge } from "@/components/status-badge"
import { VACANCY_STATE_LABEL, type StepCounts, type VacancyCandidate, type VacancyState } from "@/lib/recruitment/vacancy-view"
import type { VacancySummary } from "./vacancy-live-state"

export type VacancyRow = VacancySummary & {
  employerArchived: boolean
  candidates: VacancyCandidate[]
}

const STATE_PHASE: Record<Exclude<VacancyState, "needs">, Phase> = {
  shared: "sent",
  interview: "doing",
  selected: "nearly",
  filled: "done",
  closed: "stopped",
}

export function VacancyStatePill({ state }: { state: VacancyState }) {
  const label = VACANCY_STATE_LABEL[state]
  return state === "needs" ? <StatusBadge tone="warning">{label}</StatusBadge> : <PhaseBadge phase={STATE_PHASE[state]}>{label}</PhaseBadge>
}

/** "1 of 4 filled" with a bar: joined in green, then who is selected and about to join. */
export function FilledBar({ counts: { joined, selected }, positions }: { counts: StepCounts; positions: number }) {
  const width = (people: number) => ({ width: `${Math.min(100, (people / positions) * 100)}%` })
  return (
    <div className="min-w-0">
      <p>
        <span className="font-medium tabular-nums">
          {joined} of {positions}
        </span>{" "}
        <span className="text-muted-foreground">filled</span>
      </p>
      <div
        aria-hidden
        className="mt-1.5 flex h-2 max-w-40 overflow-hidden rounded-full bg-muted *:bg-(--phase) *:transition-[width] *:duration-300 motion-reduce:*:transition-none"
      >
        <div className={PHASE.done} style={width(joined)} />
        <div className={PHASE.nearly} style={width(Math.min(selected, Math.max(0, positions - joined)))} />
      </div>
    </div>
  )
}
