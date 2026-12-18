"use client"

import { SubmitButton, TextField, ValidatedForm } from "@/components/form/form-kit"
import { addSettingAction } from "../actions"

export function AddSettingForm({ type, title }: { type: "service" | "source"; title: string }) {
  return (
    <ValidatedForm action={addSettingAction} errorTitle="Setting not added" className="mt-4 grid gap-x-4 gap-y-3 sm:grid-cols-2">
      <input type="hidden" name="type" value={type} />
      <TextField name="name" label={`Add ${title.toLowerCase()}`} required maxLength={120} className="sm:col-span-2" />
      <SubmitButton className="sm:col-span-2">Add</SubmitButton>
    </ValidatedForm>
  )
}
