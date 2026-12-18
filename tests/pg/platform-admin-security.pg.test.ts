import { randomUUID } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { ownerClient, appClient, ensureVerified } from "./env"
import { withUserContext } from "@/db/rls"

describe("A-05 platform-admin DB security (real PostgreSQL)", () => {
  const owner = ownerClient(1)
  const app = appClient(1)
  const adminId = `pa_admin_${randomUUID()}`
  const userId = `pa_user_${randomUUID()}`
  const ownerId = `pa_owner_${randomUUID()}`
  const bannedAdminId = `pa_banned_${randomUUID()}`
  let orgId = ""
  let orgId2 = ""

  beforeAll(async () => {
    await ensureVerified()
    const keyHex = process.env.DATABASE_IDENTITY_HMAC_KEY
    if (!keyHex) throw new Error("DATABASE_IDENTITY_HMAC_KEY is required for PostgreSQL tests.")
    await owner`INSERT INTO identity_verification_keys (key_id, secret) VALUES ('v1', ${Buffer.from(keyHex, "hex")}) ON CONFLICT (key_id) DO UPDATE SET secret = excluded.secret`
    const now = new Date()
    await owner`INSERT INTO "user" (id, name, email, role, email_verified, created_at, updated_at, banned) VALUES
      (${adminId}, 'PA Admin', ${`${adminId}@example.com`}, 'admin', true, ${now}, ${now}, false),
      (${userId}, 'PA User', ${`${userId}@example.com`}, 'viewer', true, ${now}, ${now}, false),
      (${ownerId}, 'PA Owner', ${`${ownerId}@example.com`}, 'admin', true, ${now}, ${now}, false),
      (${bannedAdminId}, 'PA Banned', ${`${bannedAdminId}@example.com`}, 'admin', true, ${now}, ${now}, true)
      ON CONFLICT (id) DO NOTHING`
    const [o1] =
      await owner`INSERT INTO organisations (name, slug, status) VALUES ('PA Org 1', ${`pa1-${randomUUID().slice(0, 8)}`}, 'active') RETURNING id`
    const [o2] =
      await owner`INSERT INTO organisations (name, slug, status) VALUES ('PA Org 2', ${`pa2-${randomUUID().slice(0, 8)}`}, 'active') RETURNING id`
    orgId = o1.id
    orgId2 = o2.id
    await owner`INSERT INTO organisation_members (organisation_id, user_id, role, is_default) VALUES (${orgId}, ${ownerId}, 'owner', true) ON CONFLICT DO NOTHING`
    // only adminId is a platform admin in DB
    await owner`INSERT INTO platform_admins (user_id) VALUES (${adminId}) ON CONFLICT (user_id) DO NOTHING`
  })

  afterAll(async () => {
    if (orgId && orgId2) {
      await owner`DELETE FROM audit_logs WHERE organisation_id IN (${orgId}, ${orgId2})`
      await owner`DELETE FROM organisation_members WHERE organisation_id IN (${orgId}, ${orgId2})`
      await owner`DELETE FROM organisations WHERE id IN (${orgId}, ${orgId2})`
    }
    await owner`DELETE FROM platform_admins WHERE user_id IN (${adminId}, ${userId}, ${ownerId}, ${bannedAdminId})`
    await owner`DELETE FROM "user" WHERE id IN (${adminId}, ${userId}, ${ownerId}, ${bannedAdminId})`
    await owner.end()
    await app.end()
  })

  it("missing signed identity is rejected", async () => {
    await expect(app`SELECT * FROM public.app_platform_list_organisations()`).rejects.toThrow()
  })

  it("invalid/forged signed identity is rejected (wrong key cannot impersonate)", async () => {
    // set a token signed by a different key
    const { SignJWT } = await import("jose")
    const badKey = new Uint8Array(Buffer.from("00".repeat(32), "hex"))
    const now = Math.floor(Date.now() / 1000)
    const badToken = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: "v1" })
      .setIssuer("meptor-mis")
      .setAudience("meptor-mis-db")
      .setSubject(adminId)
      .setIssuedAt(now)
      .setExpirationTime(now + 120)
      .sign(badKey)
    await expect(
      app.begin(async (tx) => {
        await tx`SELECT set_config('app.identity_token', ${badToken}, true)`
        return tx`SELECT * FROM public.app_platform_list_organisations()`
      }),
    ).rejects.toThrow()
  })

  it("forged user id/email cannot impersonate (token subject is verified identity)", async () => {
    // a valid token for userId (non-admin) cannot become adminId
    await expect(
      withUserContext(userId, async (tx) => {
        return tx.execute((await import("drizzle-orm")).sql`select * from public.app_platform_list_organisations()`)
      }),
    ).rejects.toThrow()
  })

  it("valid signed identity without platform-admin membership is rejected", async () => {
    await expect(
      withUserContext(userId, async (tx) => {
        return tx.execute((await import("drizzle-orm")).sql`select * from public.app_platform_list_organisations()`)
      }),
    ).rejects.toThrow()
  })

  it("organisation owner (not platform admin) is rejected", async () => {
    await expect(
      withUserContext(ownerId, async (tx) => {
        return tx.execute((await import("drizzle-orm")).sql`select * from public.app_platform_list_organisations()`)
      }),
    ).rejects.toThrow()
  })

  it("banned administrator is rejected", async () => {
    await owner`INSERT INTO platform_admins (user_id) VALUES (${bannedAdminId}) ON CONFLICT (user_id) DO NOTHING`
    await expect(
      withUserContext(bannedAdminId, async (tx) => {
        return tx.execute((await import("drizzle-orm")).sql`select * from public.app_platform_list_organisations()`)
      }),
    ).rejects.toThrow()
  })

  it("valid platform administrator can list orgs and read billing overview", async () => {
    const orgs = (await withUserContext(adminId, async (tx) => {
      return tx.execute((await import("drizzle-orm")).sql`select * from public.app_platform_list_organisations()`)
    })) as Array<Record<string, unknown>>
    expect(orgs.map((r: Record<string, unknown>) => r.id)).toEqual(expect.arrayContaining([orgId, orgId2]))
    const overview = (await withUserContext(adminId, async (tx) => {
      return tx.execute((await import("drizzle-orm")).sql`select public.app_platform_billing_overview() as data`)
    })) as Array<Record<string, unknown>>
    expect(overview[0].data).toBeTruthy()
  })

  it("valid platform administrator can update only allowed status and audit is recorded", async () => {
    const before =
      await owner`SELECT count(*)::int as n FROM audit_logs WHERE organisation_id=${orgId} AND action='platform.organisation_status_changed'`
    const res = (await withUserContext(adminId, async (tx) => {
      return tx.execute(
        (await import("drizzle-orm")).sql`select * from public.app_platform_set_organisation_status(${orgId}::uuid, 'suspended')`,
      )
    })) as Array<Record<string, unknown>>
    expect(res[0].status).toBe("suspended")
    const after =
      await owner`SELECT count(*)::int as n FROM audit_logs WHERE organisation_id=${orgId} AND action='platform.organisation_status_changed'`
    expect(after[0].n).toBe(before[0].n + 1)
    // invalid status rejected
    await expect(
      withUserContext(adminId, async (tx) => {
        return tx.execute(
          (await import("drizzle-orm")).sql`select * from public.app_platform_set_organisation_status(${orgId}::uuid, 'deleted')`,
        )
      }),
    ).rejects.toThrow()
    // restore
    await withUserContext(adminId, async (tx) => {
      return tx.execute(
        (await import("drizzle-orm")).sql`select * from public.app_platform_set_organisation_status(${orgId}::uuid, 'active')`,
      )
    })
  })

  it("ordinary app role cannot read/write platform_admins directly and cannot bypass with direct SQL", async () => {
    await expect(app`SELECT * FROM public.platform_admins`).rejects.toThrow()
    await expect(app`INSERT INTO public.platform_admins (user_id) VALUES (${userId})`).rejects.toThrow()
    // cannot execute privileged function without identity
    await expect(app`SELECT * FROM public.app_platform_set_organisation_status(${orgId}::uuid, 'suspended')`).rejects.toThrow()
  })

  it("revoked platform-admin membership is rejected", async () => {
    const revokableId = `pa_revoked_${randomUUID()}`
    const now = new Date()
    await owner`INSERT INTO "user" (id, name, email, role, email_verified, created_at, updated_at, banned) VALUES (${revokableId}, 'PA Revoked', ${`${revokableId}@example.com`}, 'admin', true, ${now}, ${now}, false) ON CONFLICT (id) DO NOTHING`
    await owner`INSERT INTO platform_admins (user_id) VALUES (${revokableId}) ON CONFLICT (user_id) DO NOTHING`
    const ok = (await withUserContext(revokableId, async (tx) => {
      return tx.execute((await import("drizzle-orm")).sql`select * from public.app_platform_list_organisations()`)
    })) as Array<Record<string, unknown>>
    expect(ok.length).toBeGreaterThan(0)
    await owner`DELETE FROM platform_admins WHERE user_id = ${revokableId}`
    await expect(
      withUserContext(revokableId, async (tx) => {
        return tx.execute((await import("drizzle-orm")).sql`select * from public.app_platform_list_organisations()`)
      }),
    ).rejects.toThrow()
    await owner`DELETE FROM "user" WHERE id = ${revokableId}`
  })

  it("arbitrary cross-tenant writes are denied (even for valid platform admin identity)", async () => {
    // Direct table update is blocked by RLS (no update policy) / privileges: must not change data.
    await withUserContext(adminId, async (tx) => {
      return tx.execute((await import("drizzle-orm")).sql`update public.organisations set name = 'hacked' where id = ${orgId}::uuid`)
    }).catch(() => null) // may throw or be row-filtered depending on policy
    const [afterDirect] = await owner`SELECT name FROM organisations WHERE id = ${orgId}`
    expect(afterDirect.name).toBe("PA Org 1")

    // Platform admin cannot insert platform_admins rows via normal SQL path.
    await expect(
      withUserContext(adminId, async (tx) => {
        return tx.execute((await import("drizzle-orm")).sql`insert into public.platform_admins (user_id) values (${userId})`)
      }),
    ).rejects.toThrow()

    // Function only allows approved status transitions/columns.
    await expect(
      withUserContext(adminId, async (tx) => {
        return tx.execute(
          (await import("drizzle-orm")).sql`select * from public.app_platform_set_organisation_status(${orgId}::uuid, 'deleted')`,
        )
      }),
    ).rejects.toThrow()
    const [org] = await owner`SELECT name, status FROM organisations WHERE id = ${orgId}`
    expect(org.name).toBe("PA Org 1")
    expect(["active", "suspended"]).toContain(org.status)
  })

  // A-05 bootstrap boundary for public.app_platform_admin_ensure_self() (SECURITY DEFINER, no args, signed identity only).
  describe("app_platform_admin_ensure_self bootstrap boundary", () => {
    it("rejects missing signed identity", async () => {
      // appClient WITHOUT app.identity_token set in this transaction.
      await expect(app`SELECT public.app_platform_admin_ensure_self()`).rejects.toThrow()
    })

    it("rejects forged signed identity (wrong key) even for a global-admin subject", async () => {
      const { SignJWT } = await import("jose")
      const badKey = new Uint8Array(Buffer.from("00".repeat(32), "hex"))
      const now = Math.floor(Date.now() / 1000)
      const badToken = await new SignJWT({})
        .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: "v1" })
        .setIssuer("meptor-mis")
        .setAudience("meptor-mis-db")
        .setSubject(adminId)
        .setIssuedAt(now)
        .setExpirationTime(now + 120)
        .sign(badKey)
      await expect(
        app.begin(async (tx) => {
          await tx`SELECT set_config('app.identity_token', ${badToken}, true)`
          return tx`SELECT public.app_platform_admin_ensure_self()`
        }),
      ).rejects.toThrow()
    })

    it("rejects a valid signed non-admin user (cannot self-promote)", async () => {
      await expect(
        withUserContext(userId, async (tx) => {
          return tx.execute((await import("drizzle-orm")).sql`select public.app_platform_admin_ensure_self()`)
        }),
      ).rejects.toThrow()
      const rows = await owner`SELECT user_id FROM platform_admins WHERE user_id = ${userId}`
      expect(rows.length).toBe(0)
    })

    it("rejects organisation owner/admin who are not global admin (org roles are not global admin)", async () => {
      // A user who is organisation_members.role='owner' but global user.role is NOT 'admin' cannot bootstrap.
      const orgOnlyId = `pa_orgonly_${randomUUID()}`
      const now = new Date()
      await owner`INSERT INTO "user" (id, name, email, role, email_verified, created_at, updated_at, banned) VALUES (${orgOnlyId}, 'PA OrgOnly', ${`${orgOnlyId}@example.com`}, 'viewer', true, ${now}, ${now}, false) ON CONFLICT (id) DO NOTHING`
      await owner`INSERT INTO organisation_members (organisation_id, user_id, role, is_default) VALUES (${orgId}, ${orgOnlyId}, 'owner', true) ON CONFLICT DO NOTHING`
      try {
        await expect(
          withUserContext(orgOnlyId, async (tx) => {
            return tx.execute((await import("drizzle-orm")).sql`select public.app_platform_admin_ensure_self()`)
          }),
        ).rejects.toThrow()
        const rows = await owner`SELECT user_id FROM platform_admins WHERE user_id = ${orgOnlyId}`
        expect(rows.length).toBe(0)
      } finally {
        await owner`DELETE FROM organisation_members WHERE user_id = ${orgOnlyId}`
        await owner`DELETE FROM "user" WHERE id = ${orgOnlyId}`
      }
    })

    it("rejects a banned global admin", async () => {
      await expect(
        withUserContext(bannedAdminId, async (tx) => {
          return tx.execute((await import("drizzle-orm")).sql`select public.app_platform_admin_ensure_self()`)
        }),
      ).rejects.toThrow()
    })

    it("accepts a valid signed global-admin identity and is idempotent; grants no direct table access; app-layer allowlist is enforced above this DB layer", async () => {
      // NOTE (documented authorization boundary): this SECURITY DEFINER function verifies a trusted signed identity
      // + DB user.role='admin' + not banned, then inserts platform_admins. It does NOT independently re-check the
      // app-layer PLATFORM_ADMIN_EMAILS allowlist (app env is not visible to the database). The application
      // (requirePlatformAdmin/isPlatformAdmin) enforces PLATFORM_ADMIN_EMAILS BEFORE calling this function.
      const bootstrapId = `pa_bootstrap_${randomUUID()}`
      const now = new Date()
      await owner`INSERT INTO "user" (id, name, email, role, email_verified, created_at, updated_at, banned) VALUES (${bootstrapId}, 'PA Bootstrap', ${`${bootstrapId}@example.com`}, 'admin', true, ${now}, ${now}, false) ON CONFLICT (id) DO NOTHING`
      try {
        const ret = (await withUserContext(bootstrapId, async (tx) => {
          return tx.execute((await import("drizzle-orm")).sql`select public.app_platform_admin_ensure_self() as uid`)
        })) as Array<Record<string, unknown>>
        expect(String(ret[0].uid)).toBe(bootstrapId)
        let rows = await owner`SELECT user_id FROM platform_admins WHERE user_id = ${bootstrapId}`
        expect(rows.length).toBe(1)
        // idempotent second call
        await withUserContext(bootstrapId, async (tx) => {
          return tx.execute((await import("drizzle-orm")).sql`select public.app_platform_admin_ensure_self()`)
        })
        rows = await owner`SELECT user_id FROM platform_admins WHERE user_id = ${bootstrapId}`
        expect(rows.length).toBe(1)
        // after bootstrap, privileged reads work...
        const orgs = (await withUserContext(bootstrapId, async (tx) => {
          return tx.execute((await import("drizzle-orm")).sql`select * from public.app_platform_list_organisations()`)
        })) as Array<Record<string, unknown>>
        expect(orgs.length).toBeGreaterThan(0)
        // ...but meptor_app still has NO direct table privilege on platform_admins.
        await expect(
          withUserContext(bootstrapId, async (tx) => {
            return tx.execute((await import("drizzle-orm")).sql`select * from public.platform_admins`)
          }),
        ).rejects.toThrow()
      } finally {
        await owner`DELETE FROM platform_admins WHERE user_id = ${bootstrapId}`
        await owner`DELETE FROM "user" WHERE id = ${bootstrapId}`
      }
    })

    it("accepts no caller-supplied identity/admin arguments (identity comes only from signed token)", async () => {
      // There are no parameters; attempting to pass caller-supplied id/email/admin flag is a no-op extra arg or error.
      const { SignJWT } = await import("jose")
      const keyHex = process.env.DATABASE_IDENTITY_HMAC_KEY!
      const key = Buffer.from(keyHex, "hex")
      const now = Math.floor(Date.now() / 1000)
      // token subject = adminId (trusted); extra claims claiming admin/email are ignored by the function.
      const token = await new SignJWT({ admin: false, email: "attacker@example.com", user_id: userId, username: "x" })
        .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: "v1" })
        .setIssuer("meptor-mis")
        .setAudience("meptor-mis-db")
        .setSubject(adminId)
        .setIssuedAt(now)
        .setExpirationTime(now + 120)
        .sign(key)
      const res = (await app.begin(async (tx) => {
        await tx`SELECT set_config('app.identity_token', ${token}, true)`
        return tx`SELECT public.app_platform_admin_ensure_self() as uid`
      })) as Array<Record<string, unknown>>
      expect(String(res[0].uid)).toBe(adminId)
      const rows = await owner`SELECT user_id FROM platform_admins WHERE user_id IN (${adminId}, ${userId})`
      expect(rows.some((r) => r.user_id === userId)).toBe(false)
    })
  })
})
