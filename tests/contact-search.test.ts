import { describe, expect, it } from "vitest"
import { emailKey, phoneKey } from "@/lib/contact-keys"
import { contactSearchKeys, isContactSearch } from "@/lib/contact-search"

describe("lead search: exact phone / e-mail classification", () => {
  it("formatted phone numbers reduce to the stored duplicate key", () => {
    for (const q of ["+91 98111 22233", "98111-22233", "(98111) 22233", "09811122233", "9811122233", " +91.98111/22233 "]) {
      expect(contactSearchKeys(q)).toEqual({ email: null, phone: "9811122233" })
      expect(contactSearchKeys(q).phone).toBe(phoneKey(q))
    }
  })
  it("e-mails are trimmed and case-insensitive, equal to emailKey", () => {
    for (const q of ["  Asha@Example.COM ", "asha@example.com"]) {
      expect(contactSearchKeys(q)).toEqual({ email: "asha@example.com", phone: null })
      expect(contactSearchKeys(q).email).toBe(emailKey(q))
    }
  })
  it("names, short numbers and mixed text are plain text searches", () => {
    for (const q of ["", "  ", "Asha", "12345", "Kochi 682001", "CAND-0042"]) expect(isContactSearch(q)).toBe(false)
    expect(isContactSearch("98111 22233")).toBe(true)
    expect(isContactSearch("a@b.co")).toBe(true)
  })
})
