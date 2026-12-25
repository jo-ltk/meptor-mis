import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

type Tone = "early" | "progress" | "late" | "hold" | "won" | "lost"

/** Soft tints per pipeline position. Theme tokens only, so light/dark/brand presets stay consistent. */
const TONE: Record<Tone, { pill: string; dot: string }> = {
  early: { pill: "bg-muted text-muted-foreground", dot: "bg-muted-foreground" },
  progress: { pill: "bg-accent text-primary", dot: "bg-primary" },
  late: { pill: "bg-secondary text-secondary-foreground", dot: "bg-primary-strong" },
  hold: { pill: "bg-warning-soft text-warning", dot: "bg-warning" },
  won: { pill: "bg-success-soft text-success", dot: "bg-success" },
  lost: { pill: "bg-destructive-soft text-destructive", dot: "bg-destructive" },
}

const LOST = /reject|not interested|lost|not converted|dropped/i
const WON = /joined|joining|converted|placed/i
const HOLD = /on hold|paused/i
const EARLY = /^(new|contacted|enquiry|fresh)/i
const LATE = /suitable|cv shared|interview|selected|offer|proposal|agreement|placement|recruitment active|commercial|payment model|fee/i

/**
 * Pick a tone. The category wins when known (won / lost / on hold); otherwise, and for open stages, the stage name decides
 * (stages are editable in Settings, so ranks are not reliable): new/contacted early, proposal/CV/interview/placement late, the rest in progress.
 */
export function stageTone(label: string, category?: string | null): Tone {
  if (category === "won" || category === "lost" || category === "on_hold") return category === "on_hold" ? "hold" : category
  if (category !== "open") {
    if (LOST.test(label)) return "lost"
    if (HOLD.test(label)) return "hold"
    if (WON.test(label)) return "won"
  }
  if (EARLY.test(label)) return "early"
  return LATE.test(label) ? "late" : "progress"
}

/** The pill colours alone, for a control that shows a stage. */
export const stagePill = (label: string, category?: string | null) => TONE[stageTone(label, category)].pill

/** Hues for telling stages apart in a list of choices. Outcomes keep their meaning: won green, on hold amber, lost red. */
const HUES = {
  open: [235, 290, 190, 330, 105, 262, 210, 310, 125],
  on_hold: [65, 85],
  won: [155, 170, 140],
  lost: [27, 5, 350, 42],
}

/** One hue per stage, by its place among the stages of the same category (stages are editable in Settings). */
export function stageHues(stages: { id: number; category: string }[]) {
  const used: Record<string, number> = {}
  return new Map(
    stages.map((x) => {
      const hues = HUES[x.category as keyof typeof HUES] ?? HUES.open
      const at = (used[x.category] = (used[x.category] ?? -1) + 1)
      return [x.id, hues[at % hues.length]]
    }),
  )
}

/** Stage pill: soft tint by funnel position plus a small dot (category is optional; without it the tone is read from the stage name), so the pipeline reads at a glance. */
export function StageBadge({ label, category, className }: { label: string; category?: string | null; className?: string }) {
  const t = TONE[stageTone(label, category)]
  return (
    <Badge variant="outline" className={cn("border-transparent", t.pill, className)}>
      <span aria-hidden className={cn("size-1.5 rounded-full", t.dot)} />
      {label}
    </Badge>
  )
}
