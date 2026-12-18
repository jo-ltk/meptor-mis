import { beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  user: { id: "upload-admin", name: "Admin", email: "admin@example.test", role: "admin" } as null | {
    id: string
    name: string
    email: string
    role: string
  },
  batchExists: true,
  stored: new Set<string>(),
  writes: [] as { key: string; bytes: number }[],
  content: new Uint8Array([97, 44, 98, 10, 49, 44, 50]),
  maxUploadMb: 1,
  forbidden: false,
}))

vi.mock("@/lib/session", () => {
  class PermissionError extends Error {
    constructor(message = "You do not have permission to do this.") {
      super(message)
      this.name = "PermissionError"
    }
  }
  return {
    PermissionError,
    requirePermission: async () => {
      if (!state.user) throw new Error("Unauthenticated")
      if (state.forbidden) throw new PermissionError()
      return state.user
    },
  }
})
vi.mock("@/db/bootstrap", () => ({ ensureDatabase: async () => {} }))
vi.mock("@/lib/settings", () => ({ getSettings: async () => ({ maxUploadMb: state.maxUploadMb }) }))
vi.mock("@/lib/organisation-context", () => ({
  withActiveOrganisationContext: async (_userId: string, _orgId: string | null | undefined, fn: (tx: unknown) => Promise<unknown>) =>
    fn({}),
}))
vi.mock("@/db/rls", () => ({ withUserContext: async (_userId: string, fn: () => Promise<unknown>) => fn() }))
vi.mock("@/db", () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ where: () => ({ limit: async () => (state.batchExists ? [{ id: "batch-1" }] : []) }) }) }),
  }),
}))
vi.mock("@/lib/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storage")>()
  return {
    ...actual,
    getStorage: () => ({
      write: async (key: string, data: Uint8Array) => {
        if (state.stored.has(key)) throw new Error("File exists")
        state.stored.add(key)
        state.writes.push({ key, bytes: data.byteLength })
      },
    }),
    getLocalStorage: () => ({
      read: async () => state.content,
    }),
  }
})

import { PUT } from "@/app/api/storage/upload/route"
import { GET } from "@/app/api/storage/local/route"
import { signPayload, uploadToken } from "@/lib/storage"

const key = "imports/2026/11/00000000-0000-4000-8000-000000000001.csv"
const exp = () => Math.floor(Date.now() / 1000) + 240
const signedUrl = (verb: "put" | "get", expires = exp(), name = "source.csv", signature?: string) => {
  const payload = verb === "put" ? `put|${key}|${expires}` : `get|${key}|${expires}|${name}`
  const q = new URLSearchParams({ key, exp: String(expires), sig: signature ?? signPayload(payload) })
  if (verb === "get") q.set("name", name)
  return `http://localhost/api/storage/local?${q}`
}
const uploadRequest = (data: Uint8Array = state.content, options: { expiresAt?: number; token?: string; contentType?: string } = {}) => {
  const expiresAt = options.expiresAt ?? Date.now() + 240_000
  const token = options.token ?? uploadToken(key, "upload-admin", expiresAt)
  const q = new URLSearchParams({ key, exp: String(expiresAt) })
  return new Request(`http://localhost/api/storage/upload?${q}`, {
    method: "PUT",
    headers: { "content-type": options.contentType ?? "text/csv", "x-upload-token": token },
    body: Buffer.from(data),
  })
}

beforeEach(() => {
  process.env.STORAGE_DRIVER = "local"
  process.env.BETTER_AUTH_SECRET = "local-storage-route-test-secret"
  state.user = { id: "upload-admin", name: "Admin", email: "admin@example.test", role: "admin" }
  state.batchExists = true
  state.stored.clear()
  state.writes.length = 0
  state.content = new Uint8Array([97, 44, 98, 10, 49, 44, 50])
  state.maxUploadMb = 1
  state.forbidden = false
})

describe("local private storage routes", () => {
  it("requires an authorized session and validates content before storing the file", async () => {
    state.user = null
    const denied = await PUT(uploadRequest())
    expect(denied.status).toBe(401)
    expect(state.writes).toHaveLength(0)

    state.user = { id: "upload-admin", name: "Admin", email: "admin@example.test", role: "admin" }
    const saved = await PUT(uploadRequest())
    expect(saved.status).toBe(200)
    expect(state.writes).toEqual([{ key, bytes: 7 }])
  })

  it("rejects expired, forged, oversized, mismatched and binary payloads before writing", async () => {
    const expiredAt = Date.now() - 1
    const expired = await PUT(uploadRequest(state.content, { expiresAt: expiredAt, token: uploadToken(key, "upload-admin", expiredAt) }))
    expect(expired.status).toBe(403)
    const forged = await PUT(uploadRequest(state.content, { token: "forged" }))
    expect(forged.status).toBe(403)
    const wrongType = await PUT(uploadRequest(state.content, { contentType: "image/png" }))
    expect(wrongType.status).toBe(415)
    state.maxUploadMb = 0.000005
    const oversized = await PUT(uploadRequest())
    expect(oversized.status).toBe(413)
    state.maxUploadMb = 1
    const binary = await PUT(uploadRequest(new Uint8Array([0x4d, 0x5a, 0x00])))
    expect(binary.status).toBe(415)
    expect(state.writes).toHaveLength(0)
  })

  it("rejects a replay after the one-time local object write", async () => {
    const expiresAt = Date.now() + 240_000
    const make = () => uploadRequest(state.content, { expiresAt, token: uploadToken(key, "upload-admin", expiresAt) })
    expect((await PUT(make())).status).toBe(200)
    expect((await PUT(make())).status).toBe(409)
    expect(state.writes).toHaveLength(1)
  })

  it("requires authorization and a database record before returning a signed download", async () => {
    state.user = null
    expect((await GET(new Request(signedUrl("get")))).status).toBe(401)
    state.user = { id: "upload-admin", name: "Admin", email: "admin@example.test", role: "admin" }
    state.batchExists = false
    expect((await GET(new Request(signedUrl("get")))).status).toBe(404)
    expect((await GET(new Request(signedUrl("get", Math.floor(Date.now() / 1000) - 1)))).status).toBe(403)
  })

  it("serves an existing file privately after session and record checks", async () => {
    const res = await GET(new Request(signedUrl("get")))
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("private, no-store")
    expect(res.headers.get("x-content-type-options")).toBe("nosniff")
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(state.content)
  })
})
