import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  canTransition,
  effectiveStatus,
  EDITION_DEFINITIONS,
  EDITIONS,
  entitlementsOf,
  FEATURES,
  LICENCE_STATUSES,
  licenceTermsSchema,
  newLicenceRef,
  type LicenceStatus,
} from "@/lib/licence/model"
import { hashLicenceToken, signLicenceToken, termsFromPayload, verifyLicenceToken, type TokenPayload } from "@/lib/licence/token"

const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519")
  return {
    pub: publicKey.export({ type: "spki", format: "pem" }).toString(),
    priv: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  }
}
const KEYS = pair()
const payload = (over: Partial<TokenPayload> = {}): TokenPayload => ({
  v: 1,
  ref: "MEP-ABCD-EFGH-JKMN",
  org: "00000000-0000-4000-8000-0000000000aa",
  customer: "Acme Ltd",
  edition: "professional",
  features: null,
  maxUsers: null,
  issuedAt: 1_700_000_000,
  expiresAt: null,
  ...over,
})

describe("signed licence tokens", () => {
  it("verifies a token signed with the matching private key and returns its payload", () => {
    const t = signLicenceToken(payload(), KEYS.priv)
    const r = verifyLicenceToken(t, KEYS.pub)
    expect(r.ok && r.payload).toMatchObject({ ref: "MEP-ABCD-EFGH-JKMN", edition: "professional" })
  })

  it("rejects tampering, a different key, malformed input and a missing public key — all as generic failures", () => {
    const t = signLicenceToken(payload(), KEYS.priv)
    const [h, body, sig] = t.split(".")
    const tampered = `${h}.${Buffer.from(JSON.stringify({ ...payload(), edition: "enterprise" })).toString("base64url")}.${sig}`
    expect(verifyLicenceToken(tampered, KEYS.pub)).toEqual({ ok: false, reason: "signature" })
    expect(verifyLicenceToken(t, pair().pub)).toEqual({ ok: false, reason: "signature" })
    for (const bad of ["", "garbage", `${h}.${body}`, `OTHER.${body}.${sig}`, `${h}..${sig}`])
      expect(verifyLicenceToken(bad, KEYS.pub).ok).toBe(false)
    expect(verifyLicenceToken(t, undefined)).toEqual({ ok: false, reason: "no_key" })
  })

  it("rejects a correctly signed token whose payload is not a valid licence", () => {
    const body = Buffer.from(JSON.stringify({ v: 1, ref: "bad" })).toString("base64url")
    const sig = sign(null, Buffer.from(`MEPLIC1.${body}`), createPrivateKey(KEYS.priv)).toString("base64url")
    expect(verifyLicenceToken(`MEPLIC1.${body}.${sig}`, KEYS.pub)).toEqual({ ok: false, reason: "payload" })
  })

  it("never stores or reveals the token: only a hash, and the hash is stable", () => {
    const t = signLicenceToken(payload(), KEYS.priv)
    expect(hashLicenceToken(t)).toMatch(/^[0-9a-f]{64}$/)
    expect(hashLicenceToken(t)).toBe(hashLicenceToken(`  ${t}\n`))
    expect(hashLicenceToken(t)).not.toContain(t.split(".")[2])
  })

  it("carries the terms, with a null expiry meaning a permanent (one-time purchase) licence", () => {
    expect(termsFromPayload(payload()).expiresAt).toBeNull()
    expect(termsFromPayload(payload({ expiresAt: 1_900_000_000 })).expiresAt?.toISOString()).toBe(new Date(1_900_000_000_000).toISOString())
  })
})

describe("editions and entitlements", () => {
  it("every edition lists only registered features, and Enterprise has them all with no user limit", () => {
    for (const e of EDITIONS) for (const f of EDITION_DEFINITIONS[e].features) expect(FEATURES).toContain(f)
    expect(EDITION_DEFINITIONS.enterprise.features).toEqual([...FEATURES])
    expect(EDITION_DEFINITIONS.enterprise.maxUsers).toBeNull()
    expect(EDITION_DEFINITIONS.starter.features).not.toContain("business-development")
  })

  it("explicit features and limits on a licence override the edition's, otherwise the edition applies", () => {
    expect(entitlementsOf({ edition: "starter", features: null, maxUsers: null })).toEqual({
      features: ["recruitment", "hr-services"],
      maxUsers: 5,
    })
    expect(entitlementsOf({ edition: "starter", features: ["business-development"], maxUsers: 50 })).toEqual({
      features: ["business-development"],
      maxUsers: 50,
    })
  })

  it("validates licence terms: edition, features, limits and duplicates", () => {
    const ok = { customerName: "Acme", edition: "starter", features: null, maxUsers: null, expiresAt: null }
    expect(licenceTermsSchema.safeParse(ok).success).toBe(true)
    for (const bad of [
      { ...ok, edition: "platinum" },
      { ...ok, features: ["nope"] },
      { ...ok, features: ["recruitment", "recruitment"] },
      { ...ok, maxUsers: 0 },
      { ...ok, customerName: "A" },
      { ...ok, extra: 1 },
    ])
      expect(licenceTermsSchema.safeParse(bad).success).toBe(false)
  })

  it("generates readable references", () => {
    const refs = new Set(Array.from({ length: 50 }, () => newLicenceRef()))
    expect(refs.size).toBe(50)
    for (const r of refs) expect(r).toMatch(/^MEP-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/)
  })
})

describe("status transitions", () => {
  const platform = (a: LicenceStatus, b: LicenceStatus) => canTransition(a, b, "platform")
  it("allows exactly the documented transitions for a platform administrator", () => {
    const allowed: [LicenceStatus, LicenceStatus][] = [
      ["pending", "active"],
      ["pending", "revoked"],
      ["active", "suspended"],
      ["active", "deactivated"],
      ["active", "revoked"],
      ["active", "expired"],
      ["suspended", "active"],
      ["suspended", "deactivated"],
      ["suspended", "revoked"],
      ["expired", "active"],
      ["expired", "revoked"],
      ["deactivated", "active"],
      ["deactivated", "revoked"],
      ["revoked", "pending"],
    ]
    for (const a of LICENCE_STATUSES)
      for (const b of LICENCE_STATUSES) expect(platform(a, b), `${a}→${b}`).toBe(allowed.some(([x, y]) => x === a && y === b))
  })

  it("a revoked licence can only go back to pending (an explicit reissue), never straight to active", () => {
    expect(platform("revoked", "active")).toBe(false)
    expect(platform("revoked", "suspended")).toBe(false)
  })

  it("an organisation administrator can only activate a pending/expired/deactivated licence or deactivate its own active one", () => {
    const org = (a: LicenceStatus, b: LicenceStatus) => canTransition(a, b, "organisation")
    expect(org("pending", "active") && org("expired", "active") && org("deactivated", "active") && org("active", "deactivated")).toBe(true)
    for (const [a, b] of [
      ["active", "suspended"],
      ["active", "revoked"],
      ["suspended", "active"],
      ["revoked", "pending"],
      ["revoked", "active"],
    ] as const)
      expect(org(a, b), `${a}→${b}`).toBe(false)
  })

  it("an active licence past its expiry date is expired; an unknown stored status fails safe", () => {
    const past = new Date(Date.now() - 1000)
    const future = new Date(Date.now() + 1e7)
    expect(effectiveStatus({ status: "active", expiresAt: past })).toBe("expired")
    expect(effectiveStatus({ status: "active", expiresAt: future })).toBe("active")
    expect(effectiveStatus({ status: "active", expiresAt: null })).toBe("active")
    expect(effectiveStatus({ status: "suspended", expiresAt: past })).toBe("suspended")
    expect(effectiveStatus({ status: "something-else", expiresAt: null })).toBe("revoked")
  })
})

describe("vendor licence tool", () => {
  it("keygen + issue produce a key the app verifies, bound to the organisation, with no private key in the output", async () => {
    const { execFileSync } = await import("node:child_process")
    const { mkdtempSync, readFileSync } = await import("node:fs")
    const { tmpdir } = await import("node:os")
    const { join } = await import("node:path")
    const dir = mkdtempSync(join(tmpdir(), "meptor-lic-"))
    const tool = join(process.cwd(), "scripts/licence/licence-tool.mjs")
    execFileSync("node", [tool, "keygen", dir], { stdio: "pipe" })
    const org = "11111111-2222-4333-8444-555555555555"
    const out = execFileSync(
      "node",
      [
        tool,
        "issue",
        "--key",
        join(dir, "licence-private.pem"),
        "--org",
        org,
        "--customer",
        "Tool Test Ltd",
        "--edition",
        "starter",
        "--max-users",
        "7",
        "--expires",
        "2099-01-01",
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    )
      .toString()
      .trim()
    const r = verifyLicenceToken(out, readFileSync(join(dir, "licence-public.pem"), "utf8"))
    expect(r.ok && r.payload).toMatchObject({ org, customer: "Tool Test Ltd", edition: "starter", maxUsers: 7 })
    expect(out).not.toContain("PRIVATE KEY")
  })
})
