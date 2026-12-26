import { readFileSync } from "node:fs"
import { expect, it } from "vitest"
import { formOf } from "@/lib/form-input"

it("a request that is not a form counts as an empty one", () => {
  const form = new FormData()
  form.set("name", "Asha")
  expect(formOf(form)).toBe(form)
  for (const odd of [undefined, null, "x", 1, { name: "Asha" }, [form]]) expect([...formOf(odd)]).toEqual([])
})

it("the Business Development form actions read every field through it", () => {
  for (const file of ["actions.ts", "flow-actions.ts"])
    expect(readFileSync(`src/app/(app)/dashboard/business-development/${file}`, "utf8"), file).not.toMatch(/\bform\.(get|getAll|has)\(/)
})
