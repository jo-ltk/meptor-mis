import { describe, expect, it } from "vitest"
import { readVacancy } from "@/lib/recruitment/read-vacancy"

describe("an employer's message fills the vacancy form", () => {
  const cases: [string, ReturnType<typeof readVacancy>][] = [
    ["Need 3 staff nurses in Kochi, 2 years ICU experience, salary 25k", { title: "Staff Nurse", positions: 3, location: "Kochi" }],
    ["Hi, we are looking for a Sales Executive for our Thrissur office. Good communication.", { title: "Sales Executive", location: "Thrissur" }],
    [
      "Position: Accountant (Tally)\nNo of positions: 2\nLocation: Kakkanad, Kochi\nExperience: 3 years",
      { title: "Accountant", positions: 2, location: "Kakkanad, Kochi" },
    ],
    ["Urgently required two electricians near Aluva. Food and stay provided", { title: "Electrician", positions: 2, location: "Aluva" }],
    ["5 nos welder required immediately", { title: "Welder", positions: 5 }],
    ["Hiring HR Manager with 5 years experience", { title: "HR Manager" }],
    ["We need 2 years experience in ICU", {}],
    ["Hello, hope you are fine", {}],
    ["", {}],
  ]
  it.each(cases)("%s", (message, expected) => {
    const got = Object.fromEntries(Object.entries(readVacancy(message)).filter(([, v]) => v !== undefined))
    expect(got).toEqual(expected)
  })

  it("recognises an employer that is already recorded, the longest name first", () => {
    const employers = [
      { id: "a", name: "City Hospital" },
      { id: "b", name: "City Hospital Kochi" },
    ]
    expect(readVacancy("This is City Hospital, Kochi. Need a pharmacist", employers).employerLeadId).toBe("b")
    expect(readVacancy("Need a pharmacist", employers).employerLeadId).toBeUndefined()
  })
})
