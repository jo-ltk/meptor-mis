/** Moving to another server: the visitor's address, where uploaded files go, and what is backed up. */
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { visitorIpHeaders } from "@/lib/hosting"
import { clientIp } from "@/lib/rate-limit"
import { backupBucket } from "@/lib/release/storage-backup"
import { isValidKey, newStorageKey } from "@/lib/storage"

const ORG = "33333333-3333-4333-8333-333333333333"
const FILE = "11111111-1111-4111-8111-111111111111.csv"

describe("the visitor's address", () => {
  afterEach(() => void vi.unstubAllEnvs())
  it("is read only from the header the server's own proxy sets, once that is named", () => {
    vi.stubEnv("TRUSTED_IP_HEADER", "X-Real-IP")
    expect(visitorIpHeaders(process.env)).toEqual(["x-real-ip"])
    const sent = { "x-vercel-forwarded-for": "1.1.1.1", "x-forwarded-for": "2.2.2.2" }
    expect(clientIp(new Headers({ ...sent, "x-real-ip": "203.0.113.7" }))).toBe("203.0.113.7")
    expect(clientIp(new Headers(sent))).toBe("unknown")
  })
  it("comes from Vercel's own header when nothing is named", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "2.2.2.2", "x-vercel-forwarded-for": "1.1.1.1" }))).toBe("1.1.1.1")
  })
})

describe("uploaded files", () => {
  it("are kept per organisation, and files from before that still open", () => {
    const key = newStorageKey(ORG, "csv", new Date("2026-12-26T00:00:00Z"))
    expect(key).toMatch(new RegExp(`^imports/${ORG}/2026/12/[0-9a-f-]{36}\\.csv$`))
    expect(isValidKey(key)).toBe(true)
    expect(isValidKey(`imports/2026/11/${FILE}`)).toBe(true)
    for (const bad of [`imports/../2026/11/${FILE}`, `imports/${ORG}/${ORG}/2026/11/${FILE}`, `imports/${ORG}/${FILE}`]) expect(isValidKey(bad)).toBe(false)
  })
  it("are backed up from both places", async () => {
    const keys = [`imports/2026/11/${FILE}`, newStorageKey(ORG, "xlsx")]
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes("/object/list/")) return new Response("x")
      const { prefix } = JSON.parse(String(init!.body)) as { prefix: string }
      const under = keys.filter((k) => !prefix || k.startsWith(prefix + "/")).map((k) => (prefix ? k.slice(prefix.length + 1) : k))
      return Response.json([...new Set(under.map((k) => k.split("/")[0]))].map((name) => ({ name, id: under.includes(name) ? "x" : null })))
    }) as typeof fetch
    const { manifest } = await backupBucket({ url: "https://abc.supabase.co", serviceKey: "k", bucket: "b", fetchImpl }, { write: async () => {} })
    expect(manifest.files.map((f) => f.key).sort()).toEqual([...keys].sort())
  })
})
