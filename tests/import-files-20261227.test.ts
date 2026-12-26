/** The file side of imports: a storage service that is silent or failing, sheets that are too wide, broken dates, changed page addresses. */
import { NextRequest } from "next/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { cellToPlain, FileRejectedError, sheetFromMatrix } from "@/lib/imports/parse"
import { castable } from "@/lib/pagination"
import { getStorage, StorageUnavailableError, UPLOADED_FILE_MS, uploadToken, verifyUploadToken } from "@/lib/storage"
import { proxy } from "@/proxy"

const KEY = "imports/2026/12/00000000-0000-4000-8000-000000000000.csv"

describe("the storage service", () => {
  const service = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
  const shared = globalThis as { __misStorage?: unknown }
  beforeEach(() => {
    service.mockReset()
    shared.__misStorage = undefined
    vi.stubGlobal("fetch", service)
    vi.stubEnv("STORAGE_DRIVER", "supabase")
    vi.stubEnv("SUPABASE_URL", "https://storage.test")
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-only")
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => {
    shared.__misStorage = undefined
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })
  const answers = (...all: (number | Error)[]) => all.forEach((a) => (typeof a === "number" ? service.mockResolvedValueOnce(new Response("{}", { status: a })) : service.mockRejectedValueOnce(a)))
  const timeout = () => Object.assign(new Error("too slow"), { name: "TimeoutError" })

  it("puts an end on every request", async () => {
    service.mockImplementation(async () => new Response(JSON.stringify({ signedURL: "/s?t=1", url: "/u" })))
    const storage = getStorage()
    await storage.write(KEY, new Uint8Array([1]), "text/csv")
    await storage.read(KEY)
    await storage.exists(KEY)
    expect(await storage.createSignedDownload(KEY, "a b.csv")).toBe("https://storage.test/storage/v1/s?t=1&download=a%20b.csv")
    expect(await storage.createSignedUpload(KEY)).toBe("https://storage.test/storage/v1/u")
    expect(service).toHaveBeenCalledTimes(5)
    for (const [, init] of service.mock.calls) expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it("says a file is gone only when the service says so", async () => {
    answers(404, 400)
    expect(await getStorage().exists(KEY)).toBe(false)
    expect(await getStorage().exists(KEY)).toBe(false)
    answers(503, 503)
    await expect(getStorage().exists(KEY)).rejects.toThrow(StorageUnavailableError)
    answers(404)
    await expect(getStorage().read(KEY)).rejects.toThrow("no longer in storage")
  })

  it("asks once more after a dropped connection, not after a time limit, and never sends a file twice", async () => {
    answers(new TypeError("fetch failed"), 200)
    expect(await getStorage().exists(KEY)).toBe(true)
    service.mockClear()
    answers(timeout())
    await expect(getStorage().exists(KEY)).rejects.toThrow(StorageUnavailableError)
    answers(503)
    await expect(getStorage().write(KEY, new Uint8Array([1]), "text/csv")).rejects.toThrow(StorageUnavailableError)
    expect(service).toHaveBeenCalledTimes(2)
  })
})

describe("the import screen", () => {
  it("can still read an upload while its columns are being matched, but nobody can upload with the old link", () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "test-only-secret-for-signing-uploads")
    const now = Date.now()
    const token = uploadToken(KEY, "user-a", now)
    const later = now + 20 * 60_000
    expect(verifyUploadToken(KEY, "user-a", now, token, later)).toBe(false)
    expect(verifyUploadToken(KEY, "user-a", now, token, later, UPLOADED_FILE_MS)).toBe(true)
    expect(verifyUploadToken(KEY, "user-b", now, token, later, UPLOADED_FILE_MS)).toBe(false)
    expect(verifyUploadToken(KEY, "user-a", now, token, now + UPLOADED_FILE_MS, UPLOADED_FILE_MS)).toBe(false)
    vi.unstubAllEnvs()
  })

  it("reads a broken date cell as empty and refuses a sheet with a stray cell far to the right", () => {
    expect(cellToPlain(new Date(NaN))).toBeNull()
    const wide: unknown[] = ["Name", "Phone"]
    wide[16_383] = "x"
    const row = (rowNumber: number, cells: unknown[]) => ({ rowNumber, cells })
    expect(() => sheetFromMatrix("Leads", [row(1, ["Name", "Phone"]), row(2, wide)], 100)).toThrow(FileRejectedError)
    expect(sheetFromMatrix("Leads", [row(1, ["Name", "Phone"]), row(2, ["Asha", "9"])], 100).rows).toHaveLength(1)
  })
})

describe("a changed page address", () => {
  it("never reaches the database casts", () => {
    const id = "00000000-0000-4000-8000-000000000000"
    expect(castable({ k: "2026-12-27", id }, "date")).toBe(true)
    expect(castable({ k: "2026-02-31", id }, "date")).toBe(false)
    expect(castable({ k: "2026-12-27", id: "1 or 1=1" }, "date")).toBe(false)
  })

  it("is refused when it holds a NUL character", () => {
    expect(proxy(new NextRequest("http://localhost/dashboard/candidates?q=a%00b")).status).toBe(400)
    expect(proxy(new NextRequest("http://localhost/dashboard/candidates?q=100%25")).status).not.toBe(400)
  })
})
