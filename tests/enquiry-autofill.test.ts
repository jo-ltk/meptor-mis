import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { DEFAULT_LOOKUPS } from "@/lib/config/defaults"
import { findService, readEnquiry, withoutContacts } from "@/lib/enquiry-autofill/parse"
import { askForMissing, groundedAnswer } from "@/lib/enquiry-autofill/service"

const SERVICES = DEFAULT_LOOKUPS.hr_service_type

describe("reading a pasted enquiry without AI", () => {
  it("reads a WhatsApp message", () => {
    expect(
      readEnquiry(
        "Hi, this is Asha Menon from Acme Foods Pvt Ltd, Kochi. We have 45 staff and need help with payroll every month.\nPls call 98470 12345",
        SERVICES,
      ),
    ).toEqual({
      name: "Acme Foods Pvt Ltd",
      contactPerson: "Asha Menon",
      phone: "98470 12345",
      email: null,
      serviceType: "Payroll Management",
      location: "Kochi",
    })
  })

  it("reads an e-mail with a signature", () => {
    const e = readEnquiry(
      "Dear Sir,\n\nWe are looking for support with PF and ESI filing for our unit.\n\nRegards,\nRahul Nair\nHR Manager\nBlue Lotus Hospital\nrahul@bluelotus.example\n+91 94470 55667",
      SERVICES,
    )
    expect(e).toMatchObject({
      name: "Blue Lotus Hospital",
      contactPerson: "Rahul Nair",
      email: "rahul@bluelotus.example",
      phone: "+91 94470 55667",
      serviceType: "HR Compliance",
    })
  })

  it("reads an ad lead form with labels", () => {
    expect(
      readEnquiry(
        "full_name: Divya S\nCompany name: Kerala Spices\nPhone number: +919847011223\nEmail: divya@spices.example\nCity: Thrissur\nService needed: Training & Development",
        SERVICES,
      ),
    ).toEqual({
      name: "Kerala Spices",
      contactPerson: "Divya S",
      phone: "+919847011223",
      email: "divya@spices.example",
      serviceType: "Training & Development",
      location: "Thrissur",
    })
  })

  it("leaves out what is not there instead of guessing", () => {
    expect(readEnquiry("hello, can you help us?", SERVICES)).toEqual({
      name: null,
      contactPerson: null,
      phone: null,
      email: null,
      serviceType: null,
      location: null,
    })
    // A place after "from" is not a company.
    expect(readEnquiry("I am Anil from Kochi", SERVICES)).toMatchObject({ name: null, contactPerson: "Anil", location: "Kochi" })
  })

  it("does not choose between two services that fit equally well", () => {
    expect(findService("we want payroll and onboarding", SERVICES)).toBeNull()
    expect(findService("payroll management please", SERVICES)).toBe("Payroll Management")
  })

  it("is not put off by a longer name somebody typed once", () => {
    const used = [...SERVICES, "Payroll advisory"]
    expect(findService("we need payroll for 60 staff", used)).toBe("Payroll Management")
    expect(findService("we need payroll advisory", used)).toBe("Payroll advisory")
    expect(findService("payroll", ["Payroll audit", "Payroll advisory"])).toBeNull()
  })
})

describe("what the AI may add", () => {
  it("never sees phone numbers or e-mail addresses", () => {
    const sent = withoutContacts("Call +91 98470 12345 or mail asha@acme.example about 45 staff")
    expect(sent).toBe("Call [number] or mail [email] about 45 staff")
  })

  it("only keeps words that are in the message, and services from Settings", () => {
    const text = "We run Green Leaf in Aluva and want someone to handle wages"
    expect(
      groundedAnswer(
        { name: "Green Leaf", contactPerson: "John Smith", serviceType: "payroll management", location: "Aluva", phone: "123" },
        ["name", "contactPerson", "serviceType", "location"],
        text,
        SERVICES,
      ),
    ).toEqual({ name: "Green Leaf", serviceType: "Payroll Management", location: "Aluva" })
    expect(groundedAnswer({ serviceType: "Astrology" }, ["serviceType"], text, SERVICES)).toEqual({})
    expect(groundedAnswer("nonsense", ["name"], text, SERVICES)).toEqual({})
  })

  it("answers nothing, without an error, when no AI is configured", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "")
    expect(await askForMissing("We need help", ["name"], SERVICES)).toEqual({})
    vi.unstubAllEnvs()
  })
})
