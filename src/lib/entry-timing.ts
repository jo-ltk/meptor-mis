/**
 * Dev-only timing for the basic entry saves (candidate / employer / income / target).
 *
 * Off unless MEPTOR_ENTRY_TIMING=1 (or a development build), so production logs stay clean. The log line
 * carries only the flow name, stage names and millisecond durations — never form values or other PII:
 *   [entry-timing] candidate total=412ms permission=180ms validate=1ms tx=210ms redirect=2ms outcome=saved
 * That is enough to see whether a slow save is the session/permission guards, the transaction, or the
 * redirect target, without guessing.
 */
import { serverEnv } from "@/config/server"
const enabled = () => serverEnv.MEPTOR_ENTRY_TIMING === "1" || serverEnv.NODE_ENV === "development"

export type EntryTimer = {
  /** Record the end of a named stage (duration since the previous mark). */
  mark: (stage: string) => void
  /** Log the finished save. `outcome` is a short fixed word (saved / rejected / error), never user data. */
  done: (outcome: string) => void
}

export function entryTimer(flow: string): EntryTimer {
  if (!enabled()) return { mark: () => {}, done: () => {} }
  const start = performance.now()
  let last = start
  const stages: string[] = []
  return {
    mark(stage) {
      const now = performance.now()
      stages.push(`${stage}=${Math.round(now - last)}ms`)
      last = now
    },
    done(outcome) {
      console.info(`[entry-timing] ${flow} total=${Math.round(performance.now() - start)}ms ${stages.join(" ")} outcome=${outcome}`)
    },
  }
}
