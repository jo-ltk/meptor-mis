import { Badge } from "@/components/sdk/badge"
import { cn } from "@/lib/utils"

type Tone = "early" | "progress" | "late" | "hold" | "won" | "lost"

/** Soft tints per pipeline position. Teal family + existing success/warning/destructive tokens; slate and indigo cover the early and late open stages. */
const TONE: Record<Tone, { pill: string; dot: string }> = {
  early: { pill: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200", dot: "bg-slate-400" },
  progress: { pill: "bg-accent text-primary", dot: "bg-primary" },
  late: { pill: "bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200", dot: "bg-indigo-500" },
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
