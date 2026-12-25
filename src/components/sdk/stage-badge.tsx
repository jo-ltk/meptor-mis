import { Badge } from "@/components/ui/badge"
import type { CandidateStep } from "@/lib/recruitment/vacancy-view"
import { cn } from "@/lib/utils"

/**
 * How far something is, with one colour and one mark each, in recruitment and Business Development alike:
 * grey not started · blue sent, waiting for their answer · violet under way · berry nearly done · green done · stone stopped.
 * On hold is amber, which like red is otherwise kept for "look at this".
 */
export type Phase = "start" | "sent" | "doing" | "nearly" | "done" | "stopped" | "hold"

/** Sets --phase and --phase-soft (globals.css). Written out so that Tailwind finds the class names. */
export const PHASE: Record<Phase, string> = {
  start: "phase-start",
  sent: "phase-sent",
  doing: "phase-doing",
  nearly: "phase-nearly",
  done: "phase-done",
  stopped: "phase-stopped",
  hold: "phase-hold",
}
const PILL = "bg-(--phase-soft) text-(color:--phase)"
/** A button in the colour of the step it leads to. */
export const PHASE_BUTTON =
  "border-(color:--phase)/35 bg-(--phase-soft) text-(color:--phase) hover:border-(color:--phase) hover:bg-(--phase-soft) hover:text-(color:--phase)"

export const STEP_PHASE: Record<CandidateStep, Phase> = {
  shared: "sent",
  interview: "doing",
  selected: "nearly",
  joined: "done",
  out: "stopped",
}

const CATEGORY: Record<string, Phase> = { won: "done", lost: "stopped", on_hold: "hold" }
/** Stages are editable in Settings, so an open one is known by its name. The first match counts; any other is "sent": in talks. */
const ENDED: [RegExp, Phase][] = [
  [/reject|not interested|not selected|lost|not converted|dropped|withdr/i, "stopped"],
  [/on hold|paused/i, "hold"],
  [/joined|joining|converted|placed/i, "done"],
]
const OPEN: [RegExp, Phase][] = [
  [/^(new|contacted|enquiry|fresh|screening|regist|suitable)/i, "start"],
  [/select|offer|placement/i, "nearly"],
  [/interview|agreement|recruitment active/i, "doing"],
]

export function stagePhase(label: string, category?: string | null): Phase {
  const known = category && CATEGORY[category]
  if (known) return known
  return (category === "open" ? OPEN : [...ENDED, ...OPEN]).find(([name]) => name.test(label))?.[1] ?? "sent"
}

/** The pill colours alone, for a control that shows a stage. */
export const stagePill = (label: string, category?: string | null) => cn(PHASE[stagePhase(label, category)], PILL)

const FILLED: Partial<Record<Phase, number>> = { sent: 1, doing: 2, nearly: 3 }

/** A circle that fills up on the way to done, so a phase is never told by colour alone. */
export function PhaseIcon({ phase, className }: { phase: Phase; className?: string }) {
  const mark =
    phase === "done"
      ? "m5 8.2 2 2 4-4.4"
      : phase === "stopped"
        ? "m5.8 5.8 4.4 4.4m0-4.4-4.4 4.4"
        : phase === "hold"
          ? "M6.5 5.7v4.6m3-4.6v4.6"
          : null
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      fill="none"
      strokeWidth={1.75}
      className={cn(PHASE[phase], "size-4 shrink-0 stroke-(--phase)", className)}
    >
      <circle cx={8} cy={8} r={6.5} className={phase === "done" ? "fill-(--phase)" : undefined} />
      {FILLED[phase] && (
        <circle cx={8} cy={8} r={2} pathLength={4} strokeWidth={4} strokeDasharray={`${FILLED[phase]} 4`} transform="rotate(-90 8 8)" />
      )}
      {mark && <path d={mark} strokeLinecap="round" strokeLinejoin="round" className={phase === "done" ? "stroke-card" : undefined} />}
    </svg>
  )
}

export function PhaseBadge({ phase, children, className }: { phase: Phase; children: React.ReactNode; className?: string }) {
  return (
    <Badge variant="outline" className={cn("border-transparent", PHASE[phase], PILL, className)}>
      <PhaseIcon phase={phase} />
      {children}
    </Badge>
  )
}

/** The stage of a lead. Without a category (won, lost, on hold, open) the stage name decides. */
export function StageBadge({ label, category, className }: { label: string; category?: string | null; className?: string }) {
  return (
    <PhaseBadge phase={stagePhase(label, category)} className={className}>
      {label}
    </PhaseBadge>
  )
}
