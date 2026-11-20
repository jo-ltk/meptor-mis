import { describe, expect, it } from "vitest"
import { can } from "@/lib/permissions"

describe("role permissions", () => {
  it("allows managers to manage BD follow-ups and work without administration access", () => {
    expect(can("manager", "bd:assigned:write")).toBe(true)
    expect(can("manager", "users:manage")).toBe(false)
    expect(can("manager", "settings:manage")).toBe(false)
  })

  it("keeps employees out of recruitment reports while preserving assigned BD work", () => {
    expect(can("employee", "reports:view")).toBe(false)
    expect(can("employee", "reports:export")).toBe(false)
    expect(can("employee", "bd:view")).toBe(true)
    expect(can("employee", "bd:assigned:write")).toBe(true)
    expect(can("employee", "bd:finance")).toBe(false)
  })

  it("keeps viewers read-only", () => {
    expect(can("viewer", "bd:view")).toBe(true)
    expect(can("viewer", "bd:assigned:write")).toBe(false)
    expect(can("viewer", "bd:manage")).toBe(false)
    expect(can("viewer", "bd:finance")).toBe(false)
  })
})
