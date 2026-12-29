"use client"

import { useRef, useState } from "react"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { createSubmissionAction, undoShareAction, updateSubmissionAction } from "@/app/(app)/dashboard/recruitment-actions"
import { confirmDialog } from "@/components/confirm-dialog"
import { candidateLink, closeTip, showTip } from "@/lib/next-step-tip"
import { recordsChanged as readAgain, useRecordsChanged } from "@/lib/query/records-changed"
import { CANDIDATE_STEP_LABEL, candidateStep, JOIN_AFTER_SELECTED, joinedQuestion, progressAt, skipsSelected, type CandidateStep, type VacancyCandidate } from "@/lib/recruitment/vacancy-view"
import { answerOf } from "@/lib/use-action"
import { useRedrawAfterSave } from "@/lib/page-drawn"
import { cheer } from "@/components/fun/cheer"

type Answer = Awaited<ReturnType<typeof createSubmissionAction>>
type Panel = NonNullable<Extract<Answer, { ok: true }>["data"]["panel"]>
export type ShareTarget = {
  candidate: { id: string; name: string }
  employerLeadId: string
  vacancyId: string
  sharedDate: string
  label: string
}
export type ShareValues = Pick<VacancyCandidate, "interviewStage" | "outcome"> & { interviewDate: string; notes: string }

/** An open candidate popup reads the lead-detail cache. Patched from the save's own answer: a re-read would queue behind other actions. */
function patchLeadDetail(client: QueryClient, candidateId: string, lead: Panel["lead"]) {
  if (!lead) return
  client.setQueryData(["lead-detail", candidateId], (d: unknown) => {
    if (!d || typeof d !== "object") return d
    const detail = d as { lead: Record<string, unknown>; events: unknown }
    const { events, milestoneDates, ...now } = lead
    return {
      ...detail,
      lead: { ...detail.lead, ...now, milestoneDates, dates: { ...(detail.lead.dates as Record<string, unknown>), ...milestoneDates } },
      events,
    }
  })
}

/**
 * Every CV share and every move of a candidate, wherever it is pressed. Each candidate saves on their own, so several can be
 * moved one after the other without waiting. `onSaved` gets the entry as the server now has it.
 */
export function useShares(onSaved: (share: VacancyCandidate, panel: Panel) => void, onRemoved?: (id: string) => void) {
  const client = useQueryClient()
  const redraw = useRedrawAfterSave()
  const recordsChanged = useRecordsChanged(["employer-recruitment", "notifications"])
  const sending = useRef(new Set<string>())
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  // One key per share until it is confirmed: a press repeated after a lost answer finds the share already recorded.
  const keys = useRef(new Map<string, string>())

  async function send(
    id: string,
    candidate: { id: string; name: string },
    call: () => Promise<Answer>,
    done: string,
    before?: VacancyCandidate,
    /** The share this call deletes. */
    undone?: VacancyCandidate,
  ): Promise<string | null> {
    if (sending.current.has(id)) return null
    sending.current.add(id)
    setBusy(new Set(sending.current))
    const r = await answerOf(call)
    sending.current.delete(id)
    setBusy(new Set(sending.current))
    if (!r.ok) return r.error
    const { panel } = r.data
    if (panel) {
      client.setQueryData(["candidate-recruitment", candidate.id], panel)
      patchLeadDetail(client, candidate.id, panel.lead)
    }
    // Saved, but the panel took too long.
    else readAgain(client, ["candidate-recruitment", "lead-detail"])
    if (undone) {
      client.setQueriesData<{ submissions: { id: string }[] }>(
        { queryKey: ["employer-recruitment"] },
        (d) => d && { ...d, submissions: d.submissions.filter((x) => x.id !== undone.id) },
      )
      void client.invalidateQueries({ queryKey: ["candidate-matches"] })
      // Sharing the same job again is a new share, not a repeat of the one just removed.
      keys.current.clear()
      closeTip(undone.id)
      onRemoved?.(undone.id)
    }
    const saved = panel?.submissions.find((x) => x.id === r.data.id)
    if (panel && saved) {
      onSaved({ ...saved, candidateName: candidate.name }, panel)
      closeTip(saved.id)
      if (before && candidateStep(before) !== "joined" && candidateStep(saved) === "joined") cheer("balloons")
      if (!before && !saved.interviewDate)
        showTip({
          flow: "shared",
          done: "CV shared with employer",
          next: "Add the interview date when it is fixed.",
          action: { label: "Add interview date", href: candidateLink(candidate.id, saved.id) },
          about: saved.id,
        })
      else if (before && before.interviewStage !== "interviewed" && saved.interviewStage === "interviewed" && candidateStep(saved) === "interview")
        showTip({
          flow: "interview",
          done: "Interview done",
          next: "Now move the candidate to the next stage.",
          action: { label: "Move stage", href: candidateLink(candidate.id, "jobs") },
          about: saved.id,
        })
    }
    recordsChanged()
    redraw()
    toast.success(done, { id: "share-saved" })
    return null
  }
  /** The problem, null once saved, or false when the person said no. */
  async function save(
    c: VacancyCandidate,
    values: ShareValues,
    done = `${c.candidateName} updated.`,
    question = joinedQuestion(c.candidateName, c, values),
  ): Promise<string | null | false> {
    if (skipsSelected(c, values)) return `${JOIN_AFTER_SELECTED} Move ${c.candidateName} to Selected first, then to Joined.`
    if (question && !(await confirmDialog(question))) return false
    const input = { id: c.id, version: c.updatedAt, ...values, confirmed: !!question }
    return send(c.id, { id: c.candidateLeadId, name: c.candidateName }, () => updateSubmissionAction(input), done, c)
  }
  const orToast = async (problem: Promise<string | null | false>) => {
    const text = await problem
    if (text) toast.error(text, { id: "share-saved" })
  }

  return {
    busy,
    save,
    share({ candidate, employerLeadId, vacancyId, sharedDate, label }: ShareTarget) {
      const target = `${candidate.id}:${employerLeadId}:${vacancyId}`
      const submissionKey = keys.current.get(target) ?? crypto.randomUUID()
      keys.current.set(target, submissionKey)
      const input = { candidateLeadId: candidate.id, employerLeadId, vacancyId, sharedDate, submissionKey }
      return orToast(send(target, candidate, () => createSubmissionAction(input), `CV of ${candidate.name} shared for ${label}.`))
    },
    /** Takes back a CV shared by mistake. */
    async undo(c: VacancyCandidate) {
      const question = { title: "Undo this CV share?", description: "Candidate will move back to Good matches.", confirmLabel: "Undo share" }
      if (!(await confirmDialog(question))) return
      const call = () => undoShareAction({ id: c.id, version: c.updatedAt })
      await orToast(send(c.id, { id: c.candidateLeadId, name: c.candidateName }, call, `CV share of ${c.candidateName} undone.`, undefined, c))
    },
    /** Saves at once. Only what counts in the reports or ends the process asks first. */
    async move(c: VacancyCandidate, to: CandidateStep | "withdrawn") {
      const name = c.candidateName
      const question =
        to === "out" || to === "withdrawn"
          ? {
              title: to === "out" ? `${name} was not selected?` : `${name} does not want this job?`,
              description:
                "They stay in your candidate list for other jobs. If no other job is in progress, their planned follow-up is removed.",
              confirmLabel: to === "out" ? "Not selected" : "Withdrew",
            }
          : undefined
      const done = to === "out" ? "marked not selected" : to === "withdrawn" ? "marked withdrawn" : `moved to ${CANDIDATE_STEP_LABEL[to]}`
      const values = { ...progressAt(c, to), interviewDate: c.interviewDate ?? "", notes: c.notes ?? "" }
      await orToast(save(c, values, `${name} ${done}.`, question))
    },
  }
}
export type Shares = ReturnType<typeof useShares>
