import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { auditProductionEnv } from "@/lib/release/production-env"
import { filterRolesSql, fixSchemaSql, parseCopyCounts, redact, sha256Sums, validateDump } from "@/lib/backup/dump-format"
import { localBackupStatus } from "@/lib/backup/local-backup"

const ready = {
  LOCAL_BACKUP_ENABLED: "1",
  BACKUP_DATABASE_URL: "postgresql://postgres.abc:Secret-Pw-123@aws-0-ap-south-1.pooler.supabase.com:5432/postgres",
  BACKUP_ENCRYPTION_PASSPHRASE: "x".repeat(24),
}

describe("local backup guard", () => {
  it("is enabled only with every setting, on localhost, off Vercel", () => {
    expect(localBackupStatus(ready, "localhost:3002").enabled).toBe(true)
    expect(localBackupStatus(ready, "127.0.0.1:3002").enabled).toBe(true)
    expect(localBackupStatus(ready, "mis.meptor.com").enabled).toBe(false)
    expect(localBackupStatus({ ...ready, VERCEL: "1" }, "localhost:3002").enabled).toBe(false)
    expect(localBackupStatus({ ...ready, LOCAL_BACKUP_ENABLED: "true" }, "localhost").enabled).toBe(false)
    expect(localBackupStatus({ ...ready, BACKUP_ENCRYPTION_PASSPHRASE: "short" }, "localhost").enabled).toBe(false)
    expect(localBackupStatus({ ...ready, BACKUP_DATABASE_URL: "pglite:./.data/pglite" }, "localhost").enabled).toBe(false)
  })

  it("never lists setting values in the setup hints", () => {
    const s = localBackupStatus({ ...ready, LOCAL_BACKUP_ENABLED: undefined, VERCEL: "1" }, "evil.example")
    expect(s.missing.join(" ")).not.toContain("Secret-Pw-123")
    expect(s.missing.length).toBe(3)
  })

  it("is rejected by the production environment audit", () => {
    const names = auditProductionEnv(ready)
      .filter((f) => f.level === "error")
      .map((f) => f.name)
    expect(names).toEqual(expect.arrayContaining(["LOCAL_BACKUP_ENABLED", "BACKUP_DATABASE_URL", "BACKUP_ENCRYPTION_PASSPHRASE"]))
  })
})

describe("dump format", () => {
  it("keeps only application roles and drops GRANTED BY", () => {
    const sql = [
      'CREATE ROLE "postgres";',
      'ALTER ROLE "postgres" WITH SUPERUSER;',
      'CREATE ROLE "anon";',
      'CREATE ROLE "meptor_app";',
      'ALTER ROLE "meptor_app" WITH NOSUPERUSER INHERIT LOGIN;',
      'GRANT "meptor_app" TO "meptor_migrator" WITH INHERIT TRUE GRANTED BY "postgres";',
      'GRANT "authenticated" TO "meptor_app" GRANTED BY "postgres";',
      "SET default_transaction_read_only = off;",
    ].join("\n")
    const out = filterRolesSql(sql)
    expect(out).toContain('CREATE ROLE "meptor_app";')
    expect(out).toContain('GRANT "meptor_app" TO "meptor_migrator" WITH INHERIT TRUE;')
    expect(out).not.toMatch(/"postgres"|"anon"|authenticated|GRANTED BY/)
  })

  it("makes schema creation idempotent", () => {
    expect(fixSchemaSql('CREATE SCHEMA "public";\nCREATE SCHEMA IF NOT EXISTS "x";\nCREATE SCHEMA "drizzle";')).toBe(
      'CREATE SCHEMA IF NOT EXISTS "public";\nCREATE SCHEMA IF NOT EXISTS "x";\nCREATE SCHEMA IF NOT EXISTS "drizzle";',
    )
  })

  const schema =
    'CREATE TABLE "public"."leads" (id int);\nCREATE TABLE "public"."users" (id int);\nCREATE POLICY "p" ON "public"."leads" USING (true);\n'
  const data = 'COPY "public"."leads" ("id") FROM stdin;\n1\n2\n\\.\nCOPY "public"."users" ("id") FROM stdin;\n\\.\n'

  it("counts COPY rows and validates the dump", () => {
    expect(parseCopyCounts(data)).toEqual([
      { table: '"public"."leads"', rows: 2 },
      { table: '"public"."users"', rows: 0 },
    ])
    expect(validateDump({ roles: "--", schema, data }, 2)).toMatchObject({ publicTables: 2, publicPolicies: 1, dataTables: 2, rows: 2 })
    expect(() => validateDump({ roles: "--", schema, data }, 3)).toThrow(/2 public tables/)
    expect(() => validateDump({ roles: "", schema, data }, 1)).toThrow(/roles.sql is empty/)
    expect(() => parseCopyCounts('COPY "public"."leads" ("id") FROM stdin;\n1\n')).toThrow(/unterminated/)
  })

  it("writes sha256sum-compatible SHA256SUMS and redacts passwords", () => {
    expect(sha256Sums({ "b.sql": "b", "a.sql": "a" })).toBe(
      "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb  ./a.sql\n3e23e8160039594a33894f6564e1b1348bbd7a0088d42c4acb73eeaed59c009d  ./b.sql\n",
    )
    const msg = 'connection to "postgresql://postgres.abc:Secret-Pw-123@host:5432/postgres" failed (Secret-Pw-123)'
    expect(redact(msg, ready.BACKUP_DATABASE_URL)).not.toContain("Secret-Pw-123")
  })
})
