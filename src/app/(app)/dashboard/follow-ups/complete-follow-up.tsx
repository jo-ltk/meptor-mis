"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { CheckIcon } from "lucide-react"
import { DateField, SelectField, SubmitButton, TextField, ValidatedForm } from "@/components/form/form-kit"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { FOLLOW_UP_OUTCOMES } from "@/lib/business-development/rules"
import { useRefreshUntilConfirmed } from "@/lib/use-refresh-until-confirmed"
import { completeBdFollowUpAction, completeLeadFollowUpAction } from "./actions"

type Target = { kind: "lead"; id: string; date: string } | { kind: "bd"; enquiryId: string; taskId: string }

/**
 * "Complete" on one row of the Follow-ups list. The row says "Completed" at once; it leaves the list (and the counts change)
 * with the refreshed page, which is asked for until it arrives.
 */
export function CompleteFollowUp({ target, name, today }: { target: Target; name: string; today: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [done, setDone] = useState(false)
  useRefreshUntilConfirmed(router, done)
  if (done)
    return (
      <span role="status" className="inline-flex items-center gap-1 text-body-sm text-muted-foreground">
        <CheckIcon aria-hidden className="size-4" /> Completed
      </span>
    )
  return (
    <>
      <Button type="button" size="sm" variant="outline" aria-label={`Complete follow-up for ${name}`} onClick={() => setOpen(true)}>
        Complete
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Complete follow-up</DialogTitle>
            <DialogDescription>{name}. Add a next date only if another follow-up is needed.</DialogDescription>
          </DialogHeader>
          <ValidatedForm
            errorTitle="Follow-up not completed"
            className="grid gap-4"
            action={async (form) => {
              const r = await (target.kind === "lead" ? completeLeadFollowUpAction(form) : completeBdFollowUpAction(form))
              if (r.error) return r
              setOpen(false)
              setDone(true)
              toast.success("Follow-up completed.", { id: "follow-up-complete" })
              router.refresh()
            }}
          >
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
            <SubmitButton>Complete follow-up</SubmitButton>
          </ValidatedForm>
        </DialogContent>
      </Dialog>
    </>
  )
}
