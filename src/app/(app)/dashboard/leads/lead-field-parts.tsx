"use client"

import { DateField, type Validator } from "@/components/form/form-kit"
import { FormMore } from "@/components/records/form-more"
import { formatDate } from "@/lib/dates"
import type { LeadType } from "@/lib/domain"
import { dateInputName, LEAD_DATE_FIELDS } from "@/lib/lead-milestones"

/** A value that is still what the record holds is never refused: older imports may break today's rules. */
export const unchanged =
  (stored: string | null | undefined, check: Validator): Validator =>
  (v, all) =>
    stored != null && v.trim() === stored.trim() ? null : check(v, all)

/** The dates a record reached its stages on, folded away. */
export function MilestoneDates({
  type,
  values,
  today,
  description,
}: {
  type: LeadType
  values?: { dates: Record<string, string | null> }
  today: string
  description: string
}) {
  const fields = LEAD_DATE_FIELDS[type]
  return (
    <FormMore title="Important dates" description={description} names={fields.map((f) => dateInputName(f.key))}>
      {values && <DateField name="stageDate" label="Stage changed on" hint="Only if you changed the stage. Empty means today." />}
      {fields.map(({ key, label }) => {
        const stored = values?.dates[key]
        return (
          <DateField
            key={key}
            name={dateInputName(key)}
            label={`${label} date`}
            defaultValue={stored ?? ""}
            max={stored && stored > today ? undefined : today}
            validate={unchanged(stored, (v, all) =>
              v > today
                ? `${label} date can't be in the future.`
                : all.enquiryDate && v < all.enquiryDate
                  ? `${label} date can't be before the enquiry date (${formatDate(all.enquiryDate)}).`
                  : null,
            )}
          />
        )
      })}
    </FormMore>
  )
}
