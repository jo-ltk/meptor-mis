"use client"

import { useFormFill, useFormValues } from "@/components/form/form-kit"
import { DropToFill, type DropToFillProps } from "./drop-to-fill"

/** Drop-to-Fill for a form made with form-kit. Must sit inside <ValidatedForm>. */
export function FormDropToFill(props: Omit<DropToFillProps, "current" | "onFill">) {
  const fill = useFormFill()
  const values = useFormValues()
  return <DropToFill {...props} current={values} onFill={fill} />
}
