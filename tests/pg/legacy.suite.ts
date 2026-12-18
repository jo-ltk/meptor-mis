import postgres from "postgres"
import { afterAll, describe, expect, it } from "vitest"
import { appClient, ensureVerified, ownerClient } from "./env"
import { testIdentityToken } from "./identity"
import { USERS } from "./seed"

const authUrl = process.env.TEST_DATABASE_AUTH_URL
const AUTH_TABLES = ["user", "session", "account", "verification"]
const LEGACY = ["settings", "stage_definitions", "lead_sources", "import_batches", "leads", "income_entries", "income_payments", "targets"]
const denied = (p: Promise<unknown>) => expect(p).rejects.toMatchObject({ code: "42501" })

/** Auth/runtime role separation (needs TEST_DATABASE_AUTH_URL = meptor_auth; added by add-auth-role.ps1). */
export function legacySuite() {
  describe("auth role vs runtime role on legacy tables (real PostgreSQL)", () => {
    if (!authUrl) {
      it("BLOCKED - TEST_DATABASE_AUTH_URL is not set (run docs/archive/artifacts/release-qa/add-auth-role.ps1)", () => {
        throw new Error("BLOCKED: TEST_DATABASE_AUTH_URL is not set.")
      })
      return
    }
    const app = appClient(2)
    const auth = postgres(authUrl, { max: 2, onnotice: () => {} })
    afterAll(async () => {
      await Promise.allSettled([app.end(), auth.end()])
    })

    it("auth role is a safe role pointing at the test database", async () => {
      await ensureVerified()
      const [r] = await auth`select current_database() db, current_user u, r.rolsuper su, r.rolbypassrls bp,
        (select count(*) from pg_class where relowner = r.oid)::int owned from pg_roles r where r.rolname = current_user`
      expect(r).toMatchObject({ db: "meptor_mis_test", u: "meptor_auth", su: false, bp: false, owned: 0 })
    })
    it("auth role can use the four Better Auth tables", async () => {
      await auth.begin(async (tx) => {
        await tx`insert into "user" (id, name, email, role) values ('pg-auth-u', 'Auth U', 'pg-auth-u@example.com', 'employee')`
        await tx`insert into session (id, user_id, token, expires_at) values ('pg-auth-s', 'pg-auth-u', 'tok-pg-auth', now() + interval '1 day')`
        await tx`insert into account (id, user_id, account_id, provider_id) values ('pg-auth-a', 'pg-auth-u', 'pg-auth-u', 'credential')`
        await tx`insert into verification (id, identifier, value, expires_at) values ('pg-auth-v', 'x', 'y', now() + interval '1 day')`
        for (const t of AUTH_TABLES) expect((await tx.unsafe(`select 1 from "${t}" limit 1`)).length).toBe(1)
        await tx`delete from verification where id = 'pg-auth-v'`
        await tx`delete from account where id = 'pg-auth-a'`
        await tx`delete from session where id = 'pg-auth-s'`
        await tx`delete from "user" where id = 'pg-auth-u'`
      })
    })
    it("auth role cannot touch business tables", async () => {
      for (const t of ["bd_companies", "bd_invoices", "leads", "audit_logs", "income_entries"])
        await denied(auth.unsafe(`select 1 from ${t} limit 1`))
    })
    it("runtime role cannot read sessions, accounts or verifications (no leaked tokens or password hashes)", async () => {
      for (const t of ["session", "account", "verification"]) expect(await app.unsafe(`select 1 from "${t}" limit 1`)).toHaveLength(0)
      await denied(app`insert into session (id, user_id, token, expires_at) values ('x', 'pg-admin', 'forged', now() + interval '1 day')`)
    })
    it("runtime role can use the legacy business tables", async () => {
      // settings are organisation-scoped (migration 0038): the write needs a verified organisation in the token.
      const token = await testIdentityToken(USERS.admin.id, { orgId: "00000000-0000-4000-8000-000000000001" })
      await app.begin(async (tx) => {
        await tx`select set_config('app.identity_token', ${token}, true)`
        for (const t of LEGACY) expect(Array.isArray(await tx.unsafe(`select 1 from ${t} limit 1`))).toBe(true)
        await tx`insert into settings (organisation_id, key, value) values ('00000000-0000-4000-8000-000000000001', 'pg-legacy-probe', '"1"'::jsonb)`
        await tx`delete from settings where key = 'pg-legacy-probe'`
      })
    })
    it("runtime role still cannot rewrite the audit trail", async () => {
      const token = await testIdentityToken(USERS.admin.id)
      const owner = ownerClient(1)
      try {
        await owner`insert into audit_logs (action, entity) values ('pg-legacy-probe', 'probe')`
        // RLS has no UPDATE/DELETE policy: statements succeed but affect zero rows.
        await app.begin(async (tx) => {
          await tx`select set_config('app.identity_token', ${token}, true)`
          expect((await tx`delete from audit_logs where action = 'pg-legacy-probe'`).count).toBe(0)
          expect((await tx`update audit_logs set action = 'tampered' where action = 'pg-legacy-probe'`).count).toBe(0)
        })
        expect(await owner`select 1 from audit_logs where action = 'pg-legacy-probe'`).toHaveLength(1)
        await owner`delete from audit_logs where action = 'pg-legacy-probe'`
      } finally {
        await owner.end()
      }
    })
  })
}
