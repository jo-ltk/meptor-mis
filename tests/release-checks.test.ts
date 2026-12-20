import { describe, expect, it, vi } from "vitest"
import { runtimeBootstrapEnabled } from "@/db/bootstrap"
import { auditProductionEnv } from "@/lib/release/production-env"
import { checkSupabaseStorage } from "@/lib/release/storage-check"
import { backupBucket, restoreBucket, sha256Hex, verifyBucket } from "@/lib/release/storage-backup"

const good = {
  DATABASE_URL: "postgresql://meptor_app.abcdefghij:Pw1@aws-0-ap-south-1.pooler.supabase.com:5432/postgres",
  DATABASE_PREPARE: "false",
  DATABASE_POOL_MAX: "5",
  DATABASE_IDENTITY_HMAC_KEY: "a".repeat(64),
  DATABASE_IDENTITY_KEY_ID: "v1",
  INTEGRATIONS_ENCRYPTION_KEY: "i".repeat(32),
  PLATFORM_ADMIN_EMAILS: "admin@meptor.com",
  AUTH_DATABASE_URL: "postgresql://meptor_auth.abcdefghij:Pw2@aws-0-ap-south-1.pooler.supabase.com:5432/postgres",
  BETTER_AUTH_SECRET: "k3Jf9sL0pQwErTyUiOpAsDfGhJkLzXcVbNm1234567=",
  BETTER_AUTH_URL: "https://mis.meptor.com",
  STORAGE_DRIVER: "supabase",
  SUPABASE_URL: "https://abcdefghij.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "service-key-value",
  SUPABASE_STORAGE_BUCKET: "mis-imports",
}
const errors = (env: Record<string, string | undefined>) =>
  auditProductionEnv(env)
    .filter((f) => f.level === "error")
    .map((f) => f.name)

describe("production environment audit", () => {
  it("accepts a correct production configuration", () => expect(errors(good)).toEqual([]))
  it("rejects dangerous or leftover variables", () => {
    expect(errors({ ...good, SETUP_TOKEN: "x" })).toContain("SETUP_TOKEN")
    expect(errors({ ...good, DATABASE_MIGRATION_URL: "postgresql://meptor_migrator:x@h/db" })).toContain("DATABASE_MIGRATION_URL")
    expect(errors({ ...good, AUTO_MIGRATE: "true" })).toContain("AUTO_MIGRATE")
    expect(errors({ ...good, DATABASE_URL: "postgresql://postgres.abc:Pw@h:6543/postgres" })).toContain("DATABASE_URL")
    expect(errors({ ...good, DATABASE_URL: "pglite:./.data/pglite" })).toContain("DATABASE_URL")
    expect(errors({ ...good, DATABASE_IDENTITY_HMAC_KEY: "short" })).toContain("DATABASE_IDENTITY_HMAC_KEY")
    expect(errors({ ...good, AUTH_DATABASE_URL: good.DATABASE_URL })).toContain("AUTH_DATABASE_URL")
    expect(errors({ ...good, AUTH_DATABASE_URL: undefined })).toContain("AUTH_DATABASE_URL")
    expect(
      errors({
        ...good,
        DATABASE_URL: "postgresql://meptor_app.abcdefghij:Pw1@aws-0-ap-south-1.pooler.supabase.com:6543/postgres",
        DATABASE_PREPARE: "false",
      }),
    ).not.toContain("DATABASE_URL")
    expect(
      errors({ ...good, AUTH_DATABASE_URL: "postgresql://meptor_auth.abcdefghij:Pw2@aws-0-ap-south-1.pooler.supabase.com:6543/postgres" }),
    ).not.toContain("AUTH_DATABASE_URL")
    expect(errors({ ...good, BETTER_AUTH_SECRET: "short" })).toContain("BETTER_AUTH_SECRET")
    expect(errors({ ...good, BETTER_AUTH_URL: "http://mis.meptor.com" })).toContain("BETTER_AUTH_URL")
    expect(errors({ ...good, BETTER_AUTH_URL: "https://localhost:3000" })).toContain("BETTER_AUTH_URL")
    expect(errors({ ...good, STORAGE_DRIVER: "local" })).toContain("STORAGE_DRIVER")
    expect(errors({ ...good, SUPABASE_SERVICE_ROLE_KEY: undefined })).toContain("SUPABASE_SERVICE_ROLE_KEY")
    expect(errors({ ...good, NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "x" })).toContain("NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY")
    expect(errors({ ...good, MIS_ENVIRONMENT: "demo", E2E_SETUP_TOKEN: "x" })).toEqual(
      expect.arrayContaining(["MIS_ENVIRONMENT", "E2E_SETUP_TOKEN"]),
    )
  })
  it("flags the client profile switch without failing a valid configuration", () => {
    const names = (env: Record<string, string | undefined>) => auditProductionEnv(env).filter((f) => f.name === "MEPTOR_CLIENT_PROFILE")
    expect(names(good)).toEqual([])
    expect(names({ ...good, MEPTOR_CLIENT_PROFILE: " Recruitment " }).map((f) => f.level)).toEqual(["warn"])
    expect(names({ ...good, MEPTOR_CLIENT_PROFILE: "recruiter" }).map((f) => f.message)[0]).toMatch(/silently runs as the full application/)
    expect(errors({ ...good, MEPTOR_CLIENT_PROFILE: "recruitment" })).toEqual([])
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
      if (u.includes("/object/list/"))
        return new Response("[]", { status: init?.headers && "Authorization" in (init.headers as object) ? 200 : 400 })
      if (u.includes("/object/public/")) return new Response("{}", { status: publicStatus })
      return new Response("{}", { status: 404 })
    }) as typeof fetch
  const opts = { url: "https://abc.supabase.co", serviceKey: "k", bucket: "mis-imports" }
  it("passes for a private bucket with a size limit", async () => {
    const r = await checkSupabaseStorage({ ...opts, fetchImpl: mk({ public: false, file_size_limit: 10485760 }) })
    expect(r.filter((c) => !c.ok)).toEqual([])
  })
  it("fails for a public bucket or when the public URL answers 200", async () => {
    expect(
      (await checkSupabaseStorage({ ...opts, fetchImpl: mk({ public: true, file_size_limit: 1 }) })).find((c) =>
        c.name.startsWith("Bucket is private"),
      )!.ok,
    ).toBe(false)
    expect(
      (await checkSupabaseStorage({ ...opts, fetchImpl: mk({ public: false, file_size_limit: 1 }, 200) })).find((c) =>
        c.name.startsWith("Anonymous public"),
      )!.ok,
    ).toBe(false)
  })
})

describe("storage backup and restore", () => {
  const K1 = "imports/2026/11/11111111-1111-4111-8111-111111111111.csv"
  const K2 = "imports/2026/10/22222222-2222-4222-8222-222222222222.xlsx"
  const K3 = "branding/33333333-3333-4333-8333-333333333333/44444444-4444-4444-8444-444444444444.png"
  // Fake Supabase Storage: folders have id null; files are served from a Map.
  function fake(files: Map<string, string>, bucket = "mis-imports", failSignFor?: string) {
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = String(input)
      const pathname = new URL(u).pathname
      if (u.includes("/object/list/")) {
        if (decodeURIComponent(pathname.split("/object/list/")[1] ?? "") !== bucket) return new Response("{}", { status: 404 })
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
        const [requestedBucket, ...parts] = decodeURIComponent(pathname.split("/object/authenticated/")[1] ?? "").split("/")
        if (requestedBucket !== bucket) return new Response("{}", { status: 404 })
        const key = parts.join("/")
        return files.has(key) ? new Response(files.get(key)) : new Response("{}", { status: 404 })
      }
      if (u.includes("/object/upload/sign/") && init?.method !== "PUT") {
        const suffix = decodeURIComponent(pathname.split("/object/upload/sign/")[1] ?? "")
        const [requestedBucket, ...parts] = suffix.split("/")
        if (requestedBucket !== bucket || parts.join("/") === failSignFor) return new Response("{}", { status: 404 })
        return Response.json({ url: `/object/upload/sign/${requestedBucket}/${parts.join("/")}?token=t` })
      }
      if (init?.method === "PUT") {
        const [, ...parts] = decodeURIComponent(pathname.split("/object/upload/sign/")[1] ?? "").split("/")
        files.set(parts.join("/"), new TextDecoder().decode(init.body as Uint8Array))
        return new Response("{}")
      }
      return new Response("{}", { status: 404 })
    }) as typeof fetch
  }
  const o = { url: "https://abc.supabase.co", serviceKey: "k", bucket: "mis-imports" }
  it("backs up every nested file, then restores only what is missing without overwriting", async () => {
    const source = new Map([
      [K1, "a,b;1,2;"],
      [K2, "xlsx-bytes"],
    ])
    const disk = new Map<string, Uint8Array>()
    const backup = await backupBucket({ ...o, fetchImpl: fake(source) }, { write: async (k, d) => void disk.set(k, d) })
    expect(backup).toMatchObject({ files: 2, bytes: 8 + 10 })
    expect(backup.manifest.files.map((f) => f.key).sort()).toEqual([K2, K1].sort())
    expect(backup.manifest.files.find((f) => f.key === K1)?.sha256).toBe(sha256Hex(new TextEncoder().encode("a,b;1,2;")))
    expect([...disk.keys()].sort()).toEqual([K2, K1].sort())
    const rebuilt = new Map([[K1, "a,b;1,2;"]]) // Existing objects must stay untouched; only K2 is missing.
    const r = await restoreBucket(
      { ...o, fetchImpl: fake(rebuilt) },
      { list: async () => [...disk.keys()], read: async (k) => disk.get(k)! },
    )
    expect(r).toMatchObject({ restored: 1, skipped: 1 })
    expect(rebuilt.get(K1)).toBe("a,b;1,2;")
    expect(rebuilt.get(K2)).toBe("xlsx-bytes")
  })
  it("backs up branding logos alongside import originals (shared bucket)", async () => {
    const source = new Map([
      [K1, "a,b;1,2;"],
      [K3, "png-bytes"],
    ])
    const disk = new Map<string, Uint8Array>()
    const backup = await backupBucket({ ...o, fetchImpl: fake(source) }, { write: async (k, d) => void disk.set(k, d) })
    expect(backup.files).toBe(2)
    expect([...disk.keys()].sort()).toEqual([K1, K3].sort())
    const target = new Map<string, string>()
    const r = await restoreBucket(
      { ...o, fetchImpl: fake(target) },
      { list: async () => [...disk.keys()], read: async (k) => disk.get(k)! },
      backup.manifest,
      "mis-imports",
    )
    expect(r).toEqual({ restored: 2, skipped: 0, verified: 2 })
    expect(target.get(K3)).toBe("png-bytes")
  })
  it("rejects branding keys that are traversal, non-UUID, wrong extension or wrong depth", async () => {
    const org = "33333333-3333-4333-8333-333333333333"
    const id = "44444444-4444-4444-8444-444444444444"
    const bad = [
      `branding/../${id}.png`,
      `branding/${org}/../${id}.png`,
      `branding/${org}/${id}.svg`,
      `branding/${org}/${id}.gif`,
      `branding/${org}/${id}.png.exe`,
      `branding/not-a-uuid/${id}.png`,
      `branding/${org}/logo.png`,
      `branding/${org}/sub/${id}.png`,
      `branding/${id}.png`,
      `other/${org}/${id}.png`,
    ]
    for (const key of bad) {
      await expect(backupBucket({ ...o, fetchImpl: fake(new Map([[key, "x"]])) }, { write: async () => {} })).rejects.toThrow(
        /unsupported object key/,
      )
      await expect(
        restoreBucket(
          { ...o, fetchImpl: fake(new Map()) },
          { list: async () => [key], read: async () => new Uint8Array() },
          { createdAt: "now", bucket: o.bucket, files: [] },
        ),
      ).rejects.toThrow(/unsupported object key/)
    }
    for (const ext of ["png", "jpg", "webp", "ico"]) {
      const key = `branding/${org}/${id}.${ext}`
      const r = await backupBucket({ ...o, fetchImpl: fake(new Map([[key, "x"]])) }, { write: async () => {} })
      expect(r.files).toBe(1)
    }
  })
  it("restores and verifies to the same bucket named by the source manifest", async () => {
    const source = new Map([[K1, "a,b;1,2;"]])
    const disk = new Map<string, Uint8Array>()
    const { manifest } = await backupBucket({ ...o, fetchImpl: fake(source) }, { write: async (k, d) => void disk.set(k, d) })
    const target = new Map<string, string>()
    const r = await restoreBucket(
      { ...o, fetchImpl: fake(target) },
      { list: async () => [...disk.keys()], read: async (k) => disk.get(k)! },
      manifest,
      "mis-imports",
    )
    expect(r).toEqual({ restored: 1, skipped: 0, verified: 1 })
    expect(await verifyBucket({ ...o, fetchImpl: fake(target) }, manifest)).toMatchObject({ ok: true, checked: 1 })
  })
  it("restores to a different explicit destination bucket and verifies there without changing the manifest", async () => {
    const source = new Map([
      [K1, "a,b;1,2;"],
      [K2, "xlsx-bytes"],
    ])
    const disk = new Map<string, Uint8Array>()
    const { manifest } = await backupBucket({ ...o, fetchImpl: fake(source) }, { write: async (k, d) => void disk.set(k, d) })
    const originalManifest = structuredClone(manifest)
    const target = new Map<string, string>()
    const destination = { ...o, bucket: "mis-imports-restore", fetchImpl: fake(target, "mis-imports-restore") }
    const r = await restoreBucket(
      destination,
      { list: async () => [...disk.keys()], read: async (k) => disk.get(k)! },
      manifest,
      "mis-imports",
    )
    expect(r).toEqual({ restored: 2, skipped: 0, verified: 2 })
    expect(manifest).toEqual(originalManifest)
    expect(await verifyBucket(destination, manifest)).toMatchObject({ ok: true, checked: 2 })
    target.set(K2, "tampered")
    expect(await verifyBucket(destination, manifest)).toMatchObject({ ok: false, mismatched: [K2] })
    target.delete(K1)
    expect((await verifyBucket(destination, manifest)).missing).toEqual([K1])
    disk.set(K1, new TextEncoder().encode("corrupted"))
    await expect(
      restoreBucket({ ...o, fetchImpl: fake(new Map()) }, { list: async () => [K1], read: async (k) => disk.get(k)! }, manifest),
    ).rejects.toThrow(/checksum/)
  })
  it("rejects a wrong source bucket before contacting the destination", async () => {
    const manifest = { createdAt: new Date().toISOString(), bucket: "mis-imports", files: [] }
    const fetchImpl = vi.fn(fake(new Map(), "restore-target"))
    await expect(
      restoreBucket(
        { ...o, bucket: "restore-target", fetchImpl },
        { list: async () => [], read: async () => new Uint8Array() },
        manifest,
        "wrong-source",
      ),
    ).rejects.toThrow(/source bucket/)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it("rejects an incorrect destination bucket when verification cannot find the manifest objects", async () => {
    const manifest = {
      createdAt: new Date().toISOString(),
      bucket: "mis-imports",
      files: [{ key: K1, bytes: 1, sha256: sha256Hex(new TextEncoder().encode("x")) }],
    }
    const result = await verifyBucket({ ...o, bucket: "wrong-destination", fetchImpl: fake(new Map(), "wrong-destination") }, manifest)
    expect(result).toMatchObject({ ok: false, missing: [K1] })
    await expect(
      restoreBucket(
        { ...o, bucket: "missing-destination", fetchImpl: fake(new Map(), "actual-bucket") },
        { list: async () => [K1], read: async () => new Uint8Array([120]) },
        manifest,
      ),
    ).rejects.toThrow(/Listing/)
  })
  it("rejects duplicate keys, path traversal, invalid hashes, and invalid or mismatched sizes", async () => {
    const goodEntry = { key: K1, bytes: 1, sha256: sha256Hex(new Uint8Array([120])) }
    const emptyTarget = () => ({ ...o, fetchImpl: fake(new Map()) })
    const io = (keys: string[], data = new Uint8Array([120])) => ({ list: async () => keys, read: async () => data })
    await expect(restoreBucket(emptyTarget(), io([K1, K1]), { createdAt: "now", bucket: o.bucket, files: [goodEntry] })).rejects.toThrow(
      /duplicate/i,
    )
    await expect(restoreBucket(emptyTarget(), io(["../../etc/passwd"]), { createdAt: "now", bucket: o.bucket, files: [] })).rejects.toThrow(
      /unsupported object key/,
    )
    await expect(
      verifyBucket(emptyTarget(), { createdAt: "now", bucket: o.bucket, files: [{ ...goodEntry, sha256: "not-a-hash" }] }),
    ).rejects.toThrow(/invalid file entry/)
    await expect(
      restoreBucket(emptyTarget(), io([K1], new Uint8Array([120])), {
        createdAt: "now",
        bucket: o.bucket,
        files: [{ ...goodEntry, bytes: 2 }],
      }),
    ).rejects.toThrow(/size or checksum/)
    await expect(verifyBucket(emptyTarget(), { createdAt: "now", bucket: o.bucket, files: [{ ...goodEntry, bytes: -1 }] })).rejects.toThrow(
      /invalid file entry/,
    )
  })
  it("does not overwrite existing destination objects and fails verification on mismatched existing bytes", async () => {
    const manifest = { createdAt: "now", bucket: o.bucket, files: [{ key: K1, bytes: 1, sha256: sha256Hex(new Uint8Array([120])) }] }
    const existing = new Map([[K1, "y"]])
    await expect(
      restoreBucket({ ...o, fetchImpl: fake(existing) }, { list: async () => [K1], read: async () => new Uint8Array([120]) }, manifest),
    ).rejects.toThrow(/destination verification failed/i)
    expect(existing.get(K1)).toBe("y")
  })
  it("leaves completed files intact and reports a partial restore failure", async () => {
    const disk = new Map([
      [K1, new Uint8Array([120])],
      [K2, new Uint8Array([121])],
    ])
    const manifest = {
      createdAt: "now",
      bucket: o.bucket,
      files: [
        { key: K1, bytes: 1, sha256: sha256Hex(disk.get(K1)!) },
        { key: K2, bytes: 1, sha256: sha256Hex(disk.get(K2)!) },
      ],
    }
    const target = new Map<string, string>()
    await expect(
      restoreBucket(
        { ...o, fetchImpl: fake(target, o.bucket, K2) },
        { list: async () => [K1, K2], read: async (k) => disk.get(k)! },
        manifest,
      ),
    ).rejects.toThrow(/Could not prepare upload/)
    expect(target.get(K1)).toBe("x")
    expect(target.has(K2)).toBe(false)
  })
  it("rejects unsafe bucket names before remote operations", async () => {
    const fetchImpl = vi.fn(fake(new Map()))
    await expect(
      verifyBucket({ ...o, bucket: "../production", fetchImpl }, { createdAt: "now", bucket: o.bucket, files: [] }),
    ).rejects.toThrow(/bucket name is invalid/i)
    expect(fetchImpl).not.toHaveBeenCalled()
  })
  it("refuses unexpected source buckets and unsafe manifest paths before remote operations", async () => {
    const unsafe = new Map([["../outside.csv", "must not be written"]])
    const write = vi.fn(async () => {})
    await expect(backupBucket({ ...o, fetchImpl: fake(unsafe) }, { write })).rejects.toThrow(/unsupported object key/)
    expect(write).not.toHaveBeenCalled()
    const wrongBucket = { createdAt: new Date().toISOString(), bucket: "another-bucket", files: [] }
    await expect(
      restoreBucket(
        { ...o, fetchImpl: fake(new Map()) },
        { list: async () => [], read: async () => new Uint8Array() },
        wrongBucket,
        o.bucket,
      ),
    ).rejects.toThrow(/expected source bucket/)
    const traversal = {
      createdAt: new Date().toISOString(),
      bucket: o.bucket,
      files: [{ key: "../../outside", bytes: 1, sha256: "0".repeat(64) }],
    }
    await expect(
      restoreBucket({ ...o, fetchImpl: fake(new Map()) }, { list: async () => [], read: async () => new Uint8Array() }, traversal),
    ).rejects.toThrow(/invalid file entry/)
  })
})
