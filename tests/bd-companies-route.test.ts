import { describe, it, expect, vi, beforeEach } from "vitest"

const createCompanyMock = vi.fn()
vi.mock("@/lib/business-development/service", () => ({
  createCompany: (...args: unknown[]) => createCompanyMock(...args),
}))

import { POST } from "@/app/api/business-development/companies/route"

describe("POST /api/business-development/companies", () => {
  beforeEach(() => {
    createCompanyMock.mockReset()
  })

  it("returns 400 on malformed JSON", async () => {
    const req = new Request("http://localhost/api/business-development/companies", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{bad",
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "Invalid JSON body." })
  })

  it("returns 400 on wrong content-type / non-JSON body", async () => {
    const req = new Request("http://localhost/api/business-development/companies", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "hello",
    })
    const res = await POST(req)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "Invalid JSON body." })
  })

  it("returns 201 on valid JSON body", async () => {
    createCompanyMock.mockResolvedValue({ company: { id: "c1", name: "Acme" }, possibleDuplicate: false })
    const req = new Request("http://localhost/api/business-development/companies", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Acme" }),
    })
    const res = await POST(req)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ company: { id: "c1", name: "Acme" }, possibleDuplicate: false })
  })
})
