import { toast } from "sonner"
import { confirmDialog, confirmWithReason } from "@/components/confirm-dialog"
import type { LeadType } from "@/lib/domain"
import { LEAD_WORDS } from "@/lib/recruitment/lead-view"
import { answerOf } from "@/lib/use-action"
import { archiveLead, deleteArchivedLead } from "../leads-actions"

/** Ask why, then archive. True once the record is archived; the caller takes it off the screen. */
export async function askAndArchive({
  type,
  id,
  name,
  note = "",
  onStart,
}: {
  type: LeadType
  id: string
  name: string
  /** What else archiving does, for the question. */
  note?: string
  /** The reason is given and the save begins. */
  onStart?: () => void
}) {
  const { one } = LEAD_WORDS[type]
  const reason = await confirmWithReason({
    title: `Archive ${name}?`,
    description: `The ${one} leaves all lists, reports and exports${note}. The history is kept, and an administrator can restore the record later.`,
    reason: { label: "Reason (required)", minLength: 3, maxLength: 500 },
    confirmLabel: `Archive ${one}`,
    destructive: true,
  })
  if (!reason) return false
  onStart?.()
  const r = await answerOf(() => archiveLead({ id, reason }))
  if (!r.ok) {
    toast.error(r.error, { id: "lead-saved" })
    return false
  }
  toast.success(`${one[0].toUpperCase()}${one.slice(1)} archived.`, {
    id: "lead-saved",
    description: "An administrator can restore it from Archived records.",
    duration: 8000,
  })
  return true
}

/** Warn, then delete for good. True once the record is gone. */
export async function askAndDelete({ type, id, name }: { type: LeadType; id: string; name: string }) {
  const { one } = LEAD_WORDS[type]
  const sure = await confirmDialog({
    title: `Delete ${name} for good?`,
    description: `The ${one} and its history, stages and shared CVs are removed. This cannot be undone. To be able to bring it back, use Archive instead.`,
    confirmLabel: `Delete ${one}`,
    destructive: true,
  })
  if (!sure) return false
  const r = await answerOf(() => deleteArchivedLead({ id, notArchived: true }))
  if (!r.ok) {
    toast.error(r.error, { id: "lead-saved" })
    return false
  }
  toast.success(`${one[0].toUpperCase()}${one.slice(1)} deleted.`, { id: "lead-saved" })
  return true
}
