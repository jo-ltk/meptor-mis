import { describe, expect, it } from "vitest"
import { isCrossSiteMutation } from "@/lib/csrf"

const h = (o: Record<string, string>) => ({ get: (n: string) => o[n.toLowerCase()] ?? null })
const hosts = ["mis.example.com"]

describe("CSRF origin guard for API mutations", () => {
  it("blocks cross-site and foreign-origin unsafe requests", () => {
    expect(isCrossSiteMutation("POST", h({ "sec-fetch-site": "cross-site" }), hosts)).toBe(true)
    expect(isCrossSiteMutation("DELETE", h({ origin: "https://evil.example" }), hosts)).toBe(true)
    expect(isCrossSiteMutation("PATCH", h({ origin: "null" }), hosts)).toBe(true)
    expect(isCrossSiteMutation("PUT", h({ origin: "not a url" }), hosts)).toBe(true)
    expect(isCrossSiteMutation("POST", h({ origin: "https://mis.example.com.evil.example" }), hosts)).toBe(true)
  })
  it("allows same-origin browsers, non-browser clients and safe methods", () => {
    expect(isCrossSiteMutation("POST", h({ origin: "https://mis.example.com", "sec-fetch-site": "same-origin" }), hosts)).toBe(false)
    expect(isCrossSiteMutation("POST", h({}), hosts)).toBe(false)
    expect(isCrossSiteMutation("GET", h({ "sec-fetch-site": "cross-site" }), hosts)).toBe(false)
  })
})
