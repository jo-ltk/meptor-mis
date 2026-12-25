import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { expect, it } from "vitest"
import { AppDropdown } from "@/components/ui/app-dropdown"

const options = [
  { value: "", label: "Any stage" },
  { value: "1", label: "New" },
]
const render = (value: string) =>
  renderToStaticMarkup(
    createElement(AppDropdown, {
      "aria-label": "Stage",
      value,
      options,
      onChange: () => {},
      placeholder: "Choose",
    }),
  )

it("shows the chosen option's label before it was ever opened, also for the empty value", () => {
  expect(render("1")).toMatch(/role="combobox"[\s\S]*New/)
  expect(render("")).toContain("Any stage")
  expect(render("1")).not.toContain("<select")
})

it("submits its first value with a form, and shows the placeholder when nothing is chosen", () => {
  const field = (defaultValue: string, list = options) =>
    renderToStaticMarkup(
      createElement(AppDropdown, { "aria-label": "Stage", name: "stage", defaultValue, options: list, placeholder: "Choose" }),
    )
  expect(field("1")).toMatch(/name="stage"[^>]*>1</)
  expect(field("1")).toContain("New")
  expect(field("", options.slice(1))).toContain("Choose")
})
