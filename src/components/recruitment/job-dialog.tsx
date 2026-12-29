"use client"

import { HoverLink as Link } from "@/components/hover-link"
import { Button } from "@ui-sdk/react/button"
import { CheckIcon, PencilIcon } from "lucide-react"
import { useVacancyStatus, VacancyDeleteButton, VacancyStatusButton } from "@/app/(app)/dashboard/vacancies/vacancy-forms"
import { FilledBar, VacancyStatePill, type VacancyRow } from "@/app/(app)/dashboard/vacancies/vacancy-parts"
import { RecordDialog } from "@/components/records/record-dialog"
import { Facts } from "@/components/records/record-parts"
import { Badge } from "@/components/ui/badge"
import { BusyLabel } from "@/components/ui/busy-label"
import { buttonVariants } from "@/components/ui/button"
import { formatDate } from "@/lib/dates"
import { stepCounts, vacancyState, type VacancyCandidate } from "@/lib/recruitment/vacancy-view"
import { HiringBoard } from "./hiring-board"

const LINK = "rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/45"

/** One vacancy: its hiring board, and what the job is. The same popup on the Vacancies page and inside an employer. */
export function JobDialog({
  row,
  open = true,
  today,
  canEdit,
  canDelete,
  onClose,
  onEdit,
  onSaved,
  onRemoved,
  onStatus,
  onDeleted,
}: {
  /** Null = this vacancy does not exist (any more). */
  row: VacancyRow | null
  /** False while the editor opened from here is on screen; this one comes back after it. */
  open?: boolean
  today: string
  canEdit: boolean
  canDelete: boolean
  onClose: () => void
  onEdit: () => void
  onSaved: (share: VacancyCandidate) => void
  onRemoved?: (shareId: string) => void
  onStatus?: () => void
  onDeleted: () => void
}) {
  if (!row)
    return (
      <RecordDialog open={open} size="sm" title="Vacancy not found" onRequestClose={onClose}>
        <p className="text-muted-foreground">This vacancy could not be found. It may have been deleted.</p>
      </RecordDialog>
    )
  const editable = canEdit && !row.employerArchived
  const isOpen = row.status === "open"
  const counts = stepCounts(row.candidates)
  const state = vacancyState(row, counts)
  return (
    <RecordDialog
      open={open}
      size={isOpen || row.candidates.length ? "xl" : "lg"}
      onRequestClose={onClose}
      title={row.title}
      description={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <VacancyStatePill state={state} />
          {row.employerArchived && <Badge variant="outline">Employer archived</Badge>}
          <span>
            <Link href={`/dashboard/employers?lead=${row.employerLeadId}`} className={LINK}>
              {row.employerName}
            </Link>
            {row.location && ` · ${row.location}`}
          </span>
        </span>
      }
      toolbar={
        editable ? (
          <div className="flex flex-wrap gap-2">
            <Button className={buttonVariants({ size: "sm", variant: "outline" })} onClick={onEdit}>
              <PencilIcon />
              Edit
            </Button>
            {state !== "filled" && <VacancyStatusButton id={row.id} status={row.status} title={row.title} onDone={onStatus} />}
          </div>
        ) : undefined
      }
      scrollKey={row.id}
    >
      <div className="grid gap-6">
        {state === "filled" && <Filled row={row} canEdit={editable} onStatus={onStatus} />}
        {(isOpen || row.candidates.length > 0) && (
          <HiringBoard job={row} candidates={row.candidates} today={today} isOpen={isOpen} canEdit={editable} onSaved={onSaved} onRemoved={onRemoved} />
        )}
        <section aria-label="About this vacancy" className="grid gap-5 border-t border-border pt-5 md:grid-cols-[14rem_minmax(0,1fr)]">
          <FilledBar counts={counts} positions={row.positions} />
          <Facts
            hideEmpty
            items={[
              {
                label: "What they are looking for",
                value: row.requirements || <span className="font-normal text-muted-foreground">Not added</span>,
                wide: true,
              },
              { label: "Opened", value: formatDate(row.openedDate) },
              { label: "Closed", value: row.closedDate && formatDate(row.closedDate) },
            ]}
          />
          {canEdit && row.employerArchived && (
            <p className="text-muted-foreground md:col-span-2">
              This employer is archived, so its vacancies stay closed. Restore the employer from Archived records to reopen them.
            </p>
          )}
          {canDelete && !isOpen && (
            <div className="md:col-span-2">
              <VacancyDeleteButton id={row.id} status={row.status} title={row.title} sharedCvs={row.candidates.length} onDone={onDeleted} />
            </div>
          )}
        </section>
      </div>
    </RecordDialog>
  )
}

function Filled({ row, canEdit, onStatus }: { row: VacancyRow; canEdit: boolean; onStatus?: () => void }) {
  const { pending, change } = useVacancyStatus({ id: row.id, status: row.status, onDone: onStatus })
  return (
    <section aria-label="Next step" className="flex flex-wrap items-center gap-3 rounded-xl bg-success-soft p-4">
      <CheckIcon aria-hidden className="size-5 text-success" />
      <p className="min-w-0 flex-1 basis-40 font-medium">All positions are filled. Well done!</p>
      {canEdit && (
        <Button className={buttonVariants({ size: "sm" })} disabled={pending} onClick={() => void change()}>
          <BusyLabel busy={pending ? "Saving…" : undefined}>Close vacancy</BusyLabel>
        </Button>
      )}
    </section>
  )
}
