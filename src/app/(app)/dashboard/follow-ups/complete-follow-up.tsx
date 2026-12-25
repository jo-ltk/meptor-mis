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
import { useFollowUpCompleted } from "./follow-ups-live"
import { useRedrawAfterSave } from "@/lib/page-drawn"

type Target = { kind: "lead"; id: string; date: string } | { kind: "bd"; enquiryId: string; taskId: string; date: string }

/** The date a completed follow-up is scheduled for next. A Business Development outcome that closes the enquiry queues none without an action. */
function nextDateOf(target: Target, form: FormData): string | null {
  const next = String(form.get("nextDate") ?? "") || null
  if (!next || target.kind === "lead" || String(form.get("nextAction") ?? "").trim()) return next
  const status = statusAfterFollowUp(String(form.get("outcome")) as FollowUpOutcome, 1)
  return status === "Not Interested" || status === "Closed - No Response" ? null : next
}

/**
 * "Complete" on one row of the Follow-ups list. The row leaves the list and every count changes at once (follow-ups-live.tsx); the
 * refreshed page, which is asked for until it arrives, confirms them.
 */
export function CompleteFollowUp({ target, name, today }: { target: Target; name: string; today: string }) {
  const redraw = useRedrawAfterSave()
  const [open, setOpen] = useState(false)
  // The date and outcome pickers open inside the dialog; in a Base UI dialog a pick counted as a press outside it.
  const [dialogEl, setDialogEl] = useState<HTMLElement | null>(null)
  useOnePressClose(open, dialogEl, () => setOpen(false))
  const completed = useFollowUpCompleted()
  const recordsChanged = useRecordsChanged()
  return (
    <>
      <Button type="button" size="sm" variant="outline" className="max-sm:min-h-11" aria-label={`Complete follow-up for ${name}`} onClick={() => setOpen(true)}>
        Complete
      </Button>
      <SdkDialog open={open} onOpenChange={setOpen}>
        <SdkDialogBackdrop className="fixed inset-0 z-50 bg-foreground/30 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none" />
        <SdkDialogContent
          ref={setDialogEl}
          className="fixed top-1/2 left-1/2 z-50 m-0 flex max-h-[calc(100dvh-1rem)] w-[min(480px,calc(100vw-1rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-card p-0 text-card-foreground shadow-pop transition-[opacity,scale] duration-200 data-ending-style:scale-96 data-ending-style:opacity-0 data-starting-style:scale-96 data-starting-style:opacity-0 motion-reduce:transition-none sm:max-h-[min(820px,calc(100dvh-2rem))]"
        >
          <div className="border-b border-border px-5 pt-4 pb-3 sm:px-6">
            <SdkDialogTitle className="text-section-title">Complete follow-up</SdkDialogTitle>
            <SdkDialogDescription className="mt-0.5 text-body-sm break-words text-muted-foreground">
              {name}. Add a next date only if another follow-up is needed.
            </SdkDialogDescription>
          </div>
          <PortalContainerContext.Provider value={dialogEl}>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
              <ValidatedForm
                errorTitle="Follow-up not completed"
                className="grid grid-cols-[minmax(0,1fr)] gap-4"
                action={async (form) => {
                  const r = await (target.kind === "lead" ? completeLeadFollowUpAction(form) : completeBdFollowUpAction(form))
                  if (r.error) return r
                  setOpen(false)
                  completed({
                    key: target.kind === "lead" ? leadFollowUpKey(target.id, target.date) : bdFollowUpKey(target.taskId),
                    kind: target.kind === "lead" ? "leads" : "bd",
                    date: target.date,
                    next: nextDateOf(target, form),
                  })
                  recordsChanged()
                  toast.success("Follow-up completed.", { id: "follow-up-complete" })
                  redraw()
                }}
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
    </>
  )
}
