"use client"

import { useState } from "react"
import {
  Dialog as SdkDialog,
  DialogBackdrop as SdkDialogBackdrop,
  DialogClose as SdkDialogClose,
  DialogContent as SdkDialogContent,
  DialogDescription as SdkDialogDescription,
  DialogTitle as SdkDialogTitle,
} from "@ui-sdk/react/dialog"
import { toast } from "sonner"
import { FormDropToFill } from "@/components/drop-to-fill/form-drop-to-fill"
import { DateField, SelectField, SubmitButton, TextField, ValidatedForm } from "@/components/form/form-kit"
import { useOnePressClose } from "@/components/records/record-dialog"
import { Button } from "@/components/ui/button"
import { PortalContainerContext } from "@/components/ui/portal-container"
import { FOLLOW_UP_OUTCOMES, statusAfterFollowUp, type FollowUpOutcome } from "@/lib/business-development/rules"
import { readFollowUp } from "@/lib/drop-to-fill/readers"
import { bdFollowUpKey, leadFollowUpKey } from "@/lib/follow-up-figures"
import { useRecordsChanged } from "@/lib/query/records-changed"
import { completeBdFollowUpAction, completeLeadFollowUpAction } from "./actions"
import { useFollowUpCompleted, useFollowUpRestore } from "./follow-ups-live"
import { useRedrawAfterSave } from "@/lib/page-drawn"
import { dueChange, followUpSaving } from "@/lib/follow-up-pending"
import { answerOf } from "@/lib/use-action"
import { BACKDROP, DIALOG } from "@/components/sdk/styles"
import { cn } from "@/lib/utils"

export type Target = { kind: "lead"; id: string; date: string } | { kind: "bd"; enquiryId: string; taskId: string; date: string }

/** The date a completed follow-up is scheduled for next. A Business Development outcome that closes the enquiry queues none without an action. */
function nextDateOf(target: Target, form: FormData): string | null {
  const next = String(form.get("nextDate") ?? "") || null
  if (!next || target.kind === "lead" || String(form.get("nextAction") ?? "").trim()) return next
  const status = statusAfterFollowUp(String(form.get("outcome")) as FollowUpOutcome, 1)
  return status === "Not Interested" || status === "Closed - No Response" ? null : next
}

/**
 * The popup behind "Complete" (complete-follow-up-button.tsx) on one row of the Follow-ups list. The row leaves the list and every count changes at once (follow-ups-live.tsx); the
 * refreshed page, which is asked for until it arrives, confirms them.
 */
export function CompleteFollowUp({
  target,
  name,
  today,
  open,
  setOpen,
}: {
  target: Target
  name: string
  today: string
  open: boolean
  setOpen: (open: boolean) => void
}) {
  const redraw = useRedrawAfterSave()
  // The date and outcome pickers open inside the dialog; in a Base UI dialog a pick counted as a press outside it.
  const [dialogEl, setDialogEl] = useState<HTMLElement | null>(null)
  useOnePressClose(open, dialogEl, () => setOpen(false))
  const completed = useFollowUpCompleted()
  const recordsChanged = useRecordsChanged()
  const restore = useFollowUpRestore()

  /**
   * A recruitment follow-up leaves the screen as soon as it is sent. A Business Development one waits for the server, which may still
   * ask for something in the form (a next action).
   */
  async function complete(form: FormData) {
    const key = target.kind === "lead" ? leadFollowUpKey(target.id, target.date) : bdFollowUpKey(target.taskId)
    const next = nextDateOf(target, form)
    const show = () => {
      setOpen(false)
      completed({ key, kind: target.kind === "lead" ? "leads" : "bd", date: target.date, next })
      toast.success("Follow-up completed.", { id: "follow-up-complete" })
    }
    const badge = followUpSaving(dueChange(target.date, next, today))
    if (target.kind === "bd") {
      let r: { error?: string } = {}
      try {
        r = await completeBdFollowUpAction(form)
      } catch (error) {
        badge(false)
        throw error
      }
      badge(!r.error)
      if (r.error) return r
      show()
    } else {
      show()
      const r = await answerOf(async () => {
        const answer = await completeLeadFollowUpAction(form)
        return { ok: !answer.error, error: answer.error ?? "" }
      })
      badge(r.ok)
      if (!r.ok) {
        restore(key)
        toast.error(`${name}, follow-up: ${r.error}`, { id: "follow-up-complete", duration: 10_000 })
        return
      }
    }
    recordsChanged()
    redraw()
  }
  return (
    <SdkDialog open={open} onOpenChange={setOpen}>
      <SdkDialogBackdrop className={BACKDROP} />
      <SdkDialogContent
        ref={setDialogEl}
        className={cn(DIALOG, "flex flex-col p-0 sm:max-h-[min(820px,calc(100dvh-2rem))] sm:w-[480px]")}
      >
        <div className="px-4 pt-5 pb-3 sm:px-6">
          <SdkDialogTitle className="text-section-title">Complete follow-up</SdkDialogTitle>
          <SdkDialogDescription className="mt-0.5 text-body-sm break-words text-muted-foreground">
            {name}. Add a next date only if another follow-up is needed.
          </SdkDialogDescription>
        </div>
        <PortalContainerContext.Provider value={dialogEl}>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:px-6">
            <ValidatedForm
              errorTitle="Follow-up not completed"
              className="grid grid-cols-[minmax(0,1fr)] gap-4"
              action={(form) => (target.kind === "bd" ? complete(form) : (void complete(form), Promise.resolve(undefined)))}
            >
              <FormDropToFill
                compact
                section="follow_up"
                read={async ({ text }) => {
                  const { values, check = [] } = await readFollowUp(text, today)
                  return {
                    values: {
                      nextDate: values.date,
                      ...(target.kind === "bd" && { outcome: values.outcome, nextAction: values.nextAction }),
                    },
                    check: check.map((x) => (x === "date" ? "nextDate" : x)),
                    note: values.date || target.kind === "bd" ? undefined : "No date was found. Please choose it.",
                  }
                }}
              />
              {target.kind === "lead" ? (
                <>
                  <input type="hidden" name="id" value={target.id} />
                  <input type="hidden" name="date" value={target.date} />
                </>
              ) : (
                <>
                  <input type="hidden" name="enquiryId" value={target.enquiryId} />
                  <input type="hidden" name="taskId" value={target.taskId} />
                  <SelectField
                    name="outcome"
                    label="Outcome"
                    required
                    options={FOLLOW_UP_OUTCOMES.map((value) => ({ value, label: value }))}
                  />
                  <TextField
                    name="nextAction"
                    label="Next action"
                    maxLength={500}
                    hint="Needed when the client asked for a call back."
                  />
                </>
              )}
              <DateField name="nextDate" label="Next follow-up date" min={today} />
              <div className="flex flex-wrap justify-end gap-2">
                <SdkDialogClose render={<Button type="button" variant="outline" size="lg" data-one-press-close />}>Cancel</SdkDialogClose>
                <SubmitButton>Complete follow-up</SubmitButton>
              </div>
            </ValidatedForm>
          </div>
        </PortalContainerContext.Provider>
      </SdkDialogContent>
    </SdkDialog>
  )
}
