"use client"

import Link from "next/link"
import { RecordDialog } from "@/components/records/record-dialog"
import { buttonVariants } from "@/components/ui/button"
import { useLeave } from "../employers/employer-quick-dialogs"
import type { VacancyFormValues } from "./vacancy-form-values"
import { VacancyForm } from "./vacancy-forms"
import type { VacancySummary } from "./vacancy-live-state"

export type EmployerChoice = { id: string; name: string; contactPerson?: string | null; location?: string | null }

/** Add a vacancy, or change one (`initial.id`). */
export function VacancyEditor({
  employers,
  initial,
  employerName,
  noEmployer,
  fixedEmployer,
  onClose,
  onSaved,
}: {
  employers: EmployerChoice[]
  initial: VacancyFormValues
  /** Editing: the vacancy's own employer, also when it is archived. */
  employerName?: string
  /** Why nothing can be added, when there is no employer to choose. */
  noEmployer?: string
  /** Opened inside one employer's record: that employer is not asked for again. */
  fixedEmployer?: boolean
  onClose: () => void
  onSaved: (vacancy: VacancySummary) => void
}) {
  const { typed, leave } = useLeave(onClose)
  const editing = !!initial.id
  return (
    <RecordDialog
      open
      size="md"
      title={editing ? "Edit vacancy" : "Add a vacancy"}
      description={editing ? `${initial.title} at ${employerName}` : "A vacancy is one job an employer wants to fill."}
      onRequestClose={() => void leave()}
    >
      {editing || employers.length ? (
        <div onInput={typed}>
          <VacancyForm
            employers={employers}
            currentEmployerName={employerName}
            fixedEmployer={fixedEmployer}
            initial={initial}
            submitLabel={editing ? "Save changes" : "Add vacancy"}
            onCancel={() => void leave()}
            onSaved={onSaved}
          />
        </div>
      ) : (
        <div className="grid justify-items-start gap-4">
          <p className="text-muted-foreground">{noEmployer}</p>
          <Link href="/dashboard/leads/new?type=employer" className={buttonVariants()}>
            Add employer
          </Link>
        </div>
      )}
    </RecordDialog>
  )
}
