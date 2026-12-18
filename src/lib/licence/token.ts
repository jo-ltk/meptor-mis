/**
 * Signed licence tokens (Ed25519). The vendor signs with a PRIVATE key that never ships with the application; the application holds only
 * the PUBLIC key (LICENCE_PUBLIC_KEY) and verifies offline, so a customer-owned deployment needs no connection to a central service.
 * Format: MEPLIC1.<base64url(JSON payload)>.<base64url(signature)>. The token is a bearer secret: it is hashed for storage, never logged.
 */
import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto"
import { z } from "zod"
import { EDITIONS, FEATURES, type Feature, type LicenceTerms } from "./model"

export const TOKEN_PREFIX = "MEPLIC1"

const payloadSchema = z
  .object({
    v: z.literal(1),
    /** Unique licence reference (also the replay key). */
    ref: z.string().regex(/^MEP-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/),
    /** The organisation this licence is bound to: a stable organisation id, never an address or host. */
    org: z.string().uuid(),
    customer: z.string().min(2).max(120),
    edition: z.enum(EDITIONS),
    features: z.array(z.enum(FEATURES as unknown as [Feature, ...Feature[]])).nullable(),
    maxUsers: z.number().int().min(1).max(100_000).nullable(),
    issuedAt: z.number().int().positive(),
    /** Epoch seconds; null = permanent (one-time purchase). */
    expiresAt: z.number().int().positive().nullable(),
  })
  .strict()
export type TokenPayload = z.infer<typeof payloadSchema>

const b64 = (b: Buffer) => b.toString("base64url")

export function signLicenceToken(payload: TokenPayload, privateKeyPem: string): string {
  const body = b64(Buffer.from(JSON.stringify(payloadSchema.parse(payload))))
  const sig = sign(null, Buffer.from(`${TOKEN_PREFIX}.${body}`), createPrivateKey(privateKeyPem))
  return `${TOKEN_PREFIX}.${body}.${b64(sig)}`
}

export type VerifyResult = { ok: true; payload: TokenPayload } | { ok: false; reason: "malformed" | "signature" | "payload" | "no_key" }

/** Verifies the signature first, then the payload shape. Any problem is a generic failure: callers must not echo details to the user. */
export function verifyLicenceToken(token: string, publicKeyPem: string | undefined): VerifyResult {
  if (!publicKeyPem) return { ok: false, reason: "no_key" }
  const parts = token.trim().split(".")
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX || !parts[1] || !parts[2]) return { ok: false, reason: "malformed" }
  try {
    const valid = verify(
      null,
      Buffer.from(`${TOKEN_PREFIX}.${parts[1]}`),
      createPublicKey(publicKeyPem),
      Buffer.from(parts[2], "base64url"),
    )
    if (!valid) return { ok: false, reason: "signature" }
    const parsed = payloadSchema.safeParse(JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")))
    return parsed.success ? { ok: true, payload: parsed.data } : { ok: false, reason: "payload" }
  } catch {
    return { ok: false, reason: "malformed" }
  }
}

/** Only this hash is stored, so a database copy cannot be turned back into a usable token. */
export const hashLicenceToken = (token: string) => createHash("sha256").update(token.trim()).digest("hex")

export function termsFromPayload(p: TokenPayload): LicenceTerms {
  return {
    customerName: p.customer,
    edition: p.edition,
    features: p.features,
    maxUsers: p.maxUsers,
    expiresAt: p.expiresAt ? new Date(p.expiresAt * 1000) : null,
  }
}
