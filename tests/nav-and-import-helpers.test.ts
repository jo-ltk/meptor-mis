import { describe, expect, it } from "vitest"
import { isInstructionsSheet } from "@/lib/imports/fields"
import { ACCOUNT_NAV, navPathFor } from "@/lib/nav"

describe("isInstructionsSheet", () => {
  it("recognises the template help sheet in its usual spellings", () => {
    for (const name of ["Instructions", "instruction", " INSTRUCTIONS ", "Readme", "Read me", "Help"])
      expect(isInstructionsSheet(name)).toBe(true)
  })
  it("never rejects a data sheet", () => {
    for (const name of ["Candidates", "Employers", "Income", "Targets", "Sheet1", "Help desk leads", "Instructions 2025 leads"])
      expect(isInstructionsSheet(name)).toBe(false)
  })
})

describe("navPathFor", () => {
  it("highlights the list the shared add-lead page adds to", () => {
    expect(navPathFor("/dashboard/leads/new", "hr_service")).toBe("/dashboard/hr-services")
    expect(navPathFor("/dashboard/leads/new", "employer")).toBe("/dashboard/employers")
    expect(navPathFor("/dashboard/leads/new", null)).toBe("/dashboard/employers")
  })
  it("leaves every other path alone", () => {
    expect(navPathFor("/dashboard/candidates", "hr_service")).toBe("/dashboard/candidates")
  })
})

describe("ACCOUNT_NAV", () => {
  it("links every user to their own account security page", () => {
    expect(ACCOUNT_NAV.items.map((i) => i.href)).toEqual(["/dashboard/account/security"])
  })
})
