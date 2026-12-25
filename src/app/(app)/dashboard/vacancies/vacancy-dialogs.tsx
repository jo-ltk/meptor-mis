"use client"

import { HoverLink as Link } from "@/components/hover-link"
import { RecordDialog } from "@/components/records/record-dialog"
import { buttonVariants } from "@/components/ui/button"
import { useLeave } from "../leads/lead-dialogs"
import type { VacancyFormValues } from "./vacancy-form-values"
import { VacancyForm } from "./vacancy-form"
import type { EmployerChoice } from "./vacancy-forms"
import type { VacancySummary } from "./vacancy-live-state"

/** Add a vacancy, or change one (`initial.id`). */
export function VacancyEditor({
  employers,
  moreEmployers,
  initial,
  employerName,
  noEmployer,
  fixedEmployer,
  onClose,
  onSaved,
}: {
  employers: EmployerChoice[]
  moreEmployers?: boolean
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
            moreEmployers={moreEmployers}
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
