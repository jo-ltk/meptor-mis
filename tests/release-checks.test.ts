import { describe, expect, it } from "vitest"
import { runtimeBootstrapEnabled } from "@/db/bootstrap"
import { auditProductionEnv } from "@/lib/release/production-env"
import { checkSupabaseStorage } from "@/lib/release/storage-check"
import { backupBucket, restoreBucket } from "@/lib/release/storage-backup"

const good = {
  DATABASE_URL: "postgresql://meptor_app.abcdefghij:Pw1@aws-0-ap-south-1.pooler.supabase.com:6543/postgres",
  DATABASE_PREPARE: "false",
  DATABASE_POOL_MAX: "5",
  AUTH_DATABASE_URL: "postgresql://meptor_auth.abcdefghij:Pw2@aws-0-ap-south-1.pooler.supabase.com:6543/postgres",
  BETTER_AUTH_SECRET: "k3Jf9sL0pQwErTyUiOpAsDfGhJkLzXcVbNm1234567=",
  BETTER_AUTH_URL: "https://mis.meptor.com",
  STORAGE_DRIVER: "supabase",
  SUPABASE_URL: "https://abcdefghij.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-key-value",
  SUPABASE_STORAGE_BUCKET: "mis-imports",
}
const errors = (env: Record<string, string | undefined>) => auditProductionEnv(env).filter((f) => f.level === "error").map((f) => f.name)

describe("production environment audit", () => {
  it("accepts a correct production configuration", () => expect(errors(good)).toEqual([]))
  it("rejects dangerous or leftover variables", () => {
    expect(errors({ ...good, SETUP_TOKEN: "x" })).toContain("SETUP_TOKEN")
    expect(errors({ ...good, DATABASE_MIGRATION_URL: "postgresql://meptor_migrator:x@h/db" })).toContain("DATABASE_MIGRATION_URL")
    expect(errors({ ...good, AUTO_MIGRATE: "true" })).toContain("AUTO_MIGRATE")
    expect(errors({ ...good, DATABASE_URL: "postgresql://postgres.abc:Pw@h:6543/postgres" })).toContain("DATABASE_URL")
    expect(errors({ ...good, DATABASE_URL: "pglite:./.data/pglite" })).toContain("DATABASE_URL")
    expect(errors({ ...good, AUTH_DATABASE_URL: good.DATABASE_URL })).toContain("AUTH_DATABASE_URL")
    expect(errors({ ...good, AUTH_DATABASE_URL: undefined })).toContain("AUTH_DATABASE_URL")
    expect(errors({ ...good, DATABASE_PREPARE: undefined })).toContain("DATABASE_PREPARE")
    expect(errors({ ...good, BETTER_AUTH_SECRET: "short" })).toContain("BETTER_AUTH_SECRET")
    expect(errors({ ...good, BETTER_AUTH_URL: "http://mis.meptor.com" })).toContain("BETTER_AUTH_URL")
    expect(errors({ ...good, BETTER_AUTH_URL: "https://localhost:3000" })).toContain("BETTER_AUTH_URL")
    expect(errors({ ...good, STORAGE_DRIVER: "local" })).toContain("STORAGE_DRIVER")
    expect(errors({ ...good, SUPABASE_SERVICE_ROLE_KEY: undefined })).toContain("SUPABASE_SERVICE_ROLE_KEY")
    expect(errors({ ...good, NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "x" })).toContain("NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY")
    expect(errors({ ...good, MIS_ENVIRONMENT: "demo", E2E_SETUP_TOKEN: "x" })).toEqual(expect.arrayContaining(["MIS_ENVIRONMENT", "E2E_SETUP_TOKEN"]))
  })
  it("never echoes secret values", () => {
    const text = JSON.stringify(auditProductionEnv({ ...good, SETUP_TOKEN: "super-secret-token", BETTER_AUTH_SECRET: "short-secret-xyz" }))
    expect(text).not.toMatch(/super-secret-token|short-secret-xyz|Pw1|Pw2|service-key-value/)
  })
})

describe("runtime database bootstrap", () => {
  it("never seeds with the restricted role unless explicitly enabled", () => {
    expect(runtimeBootstrapEnabled("pglite", {})).toBe(true)
    expect(runtimeBootstrapEnabled("postgres", {})).toBe(false)
    expect(runtimeBootstrapEnabled("postgres", { AUTO_MIGRATE: "true" })).toBe(true)
    expect(runtimeBootstrapEnabled("postgres", { DATABASE_MIGRATION_URL: "postgresql://x" })).toBe(true)
  })
})

describe("storage privacy check", () => {
  const mk = (bucket: object, publicStatus = 400) =>
    (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input)
      if (u.includes("/bucket/")) return Response.json(bucket)
      if (u.includes("/object/list/")) return new Response("[]", { status: init?.headers && "Authorization" in (init.headers as object) ? 200 : 400 })
      if (u.includes("/object/public/")) return new Response("{}", { status: publicStatus })
      return new Response("{}", { status: 404 })
    }) as typeof fetch
  const opts = { url: "https://abc.supabase.co", serviceKey: "k", bucket: "mis-imports" }
  it("passes for a private bucket with a size limit", async () => {
    const r = await checkSupabaseStorage({ ...opts, fetchImpl: mk({ public: false, file_size_limit: 10485760 }) })
    expect(r.filter((c) => !c.ok)).toEqual([])
  })
  it("fails for a public bucket or when the public URL answers 200", async () => {
    expect((await checkSupabaseStorage({ ...opts, fetchImpl: mk({ public: true, file_size_limit: 1 }) })).find((c) => c.name.startsWith("Bucket is private"))!.ok).toBe(false)
    expect((await checkSupabaseStorage({ ...opts, fetchImpl: mk({ public: false, file_size_limit: 1 }, 200) })).find((c) => c.name.startsWith("Anonymous public"))!.ok).toBe(false)
  })
})

describe("storage backup and restore", () => {
  const K1 = "imports/2026/11/11111111-1111-4111-8111-111111111111.csv"
  const K2 = "imports/2026/10/22222222-2222-4222-8222-222222222222.xlsx"
  // Fake Supabase Storage: folders have id null; files are served from a Map.
  function fake(files: Map<string, string>) {
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input)
      if (u.includes("/object/list/")) {
        const { prefix } = JSON.parse(String(init!.body)) as { prefix: string }
        const names = new Map<string, boolean>()
        for (const k of files.keys()) {
          if (prefix && !k.startsWith(prefix + "/")) continue
          const rest = prefix ? k.slice(prefix.length + 1) : k
          const [head, ...tail] = rest.split("/")
          names.set(head, names.get(head) || tail.length > 0)
        }
        return Response.json([...names].map(([name, folder]) => ({ name, id: folder ? null : "x" })))
      }
      if (u.includes("/object/authenticated/")) {
        const key = u.split("/object/authenticated/mis-imports/")[1]
        return files.has(key) ? new Response(files.get(key)) : new Response("{}", { status: 404 })
      }
      if (init?.method === "PUT") {
        files.set(u.split("/mis-imports/")[1].split("?")[0], new TextDecoder().decode(init.body as Uint8Array))
        return new Response("{}")
      }
      if (u.includes("/object/upload/sign/")) return Response.json({ url: "/object/upload/sign/mis-imports/" + u.split("/mis-imports/")[1] + "?token=t" })
      if (init?.method === "PUT") {
        files.set(u.split("/mis-imports/")[1].split("?")[0], new TextDecoder().decode(init.body as Uint8Array))
        return new Response("{}")
      }
      return new Response("{}", { status: 404 })
    }) as typeof fetch
  }
  const o = { url: "https://abc.supabase.co", serviceKey: "k", bucket: "mis-imports" }
  it("backs up every nested file, then restores only what is missing without overwriting", async () => {
    const source = new Map([[K1, "a,b;1,2;"], [K2, "xlsx-bytes"]])
    const disk = new Map<string, Uint8Array>()
    expect(await backupBucket({ ...o, fetchImpl: fake(source) }, { write: async (k, d) => void disk.set(k, d) })).toEqual({ files: 2, bytes: 8 + 10 })
    expect([...disk.keys()].sort()).toEqual([K2, K1].sort())
    const rebuilt = new Map([[K1, "NEWER-CONTENT"]]) // K1 exists (must stay untouched), K2 is missing
    const r = await restoreBucket({ ...o, fetchImpl: fake(rebuilt) }, { list: async () => [...disk.keys(), "../../etc/passwd"], read: async (k) => disk.get(k)! })
    expect(r).toEqual({ restored: 1, skipped: 1 })
    expect(rebuilt.get(K1)).toBe("NEWER-CONTENT")
    expect(rebuilt.get(K2)).toBe("xlsx-bytes")
  })
})
