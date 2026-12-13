import { describe, it, expect, vi, beforeEach } from "vitest"

const { MockPermissionError, requirePermissionMock } = vi.hoisted(() => {
  class MockPermissionError extends Error {
    status = 403
    constructor(msg = "You do not have permission.") {
      super(msg)
      this.name = "PermissionError"
    }
  }
  return { MockPermissionError, requirePermissionMock: vi.fn() }
})

vi.mock("@/lib/session", () => ({
  PermissionError: MockPermissionError,
  requirePermission: (...args: unknown[]) => requirePermissionMock(...args),
}))
vi.mock("@/db/bootstrap", () => ({ ensureDatabase: vi.fn() }))
vi.mock("@/db/rls", () => ({ withUserContext: vi.fn((_u, fn) => fn()) }))
vi.mock("@/lib/settings", () => ({ getSettings: vi.fn(async () => ({ maxUploadMb: 10 })) }))
vi.mock("@/lib/storage", () => ({
  getStorage: vi.fn(),
  verifyUploadToken: vi.fn(() => false),
}))

import { PUT } from "@/app/api/storage/upload/route"
import { GET } from "@/app/api/storage/local/route"

describe("Storage routes auth/permission status codes", () => {
  beforeEach(() => {
    requirePermissionMock.mockReset()
  })

  it("PUT /api/storage/upload returns 401 when unauthenticated", async () => {
    requirePermissionMock.mockRejectedValue(new Error("Unauthorized"))
    const res = await PUT(new Request("http://localhost/api/storage/upload", { method: "PUT" }))
    expect(res.status).toBe(401)
  })

  it("PUT /api/storage/upload returns 403 on PermissionError", async () => {
    requirePermissionMock.mockRejectedValue(new MockPermissionError("Forbidden"))
    const res = await PUT(new Request("http://localhost/api/storage/upload", { method: "PUT" }))
    expect(res.status).toBe(403)
  })

  it("GET /api/storage/local returns 403 on PermissionError", async () => {
    requirePermissionMock.mockRejectedValue(new MockPermissionError("Forbidden"))
    const res = await GET(new Request("http://localhost/api/storage/local?key=test"))
    expect(res.status).toBe(403)
  })
})
