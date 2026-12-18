import { SignJWT } from "jose"

// Public, disposable key used only by the PostgreSQL browser profile.
export const PG_BROWSER_IDENTITY_KEY_HEX = "79c6625a68e0230944f4e2d95eed936a7579091d66ee67cb66923e398baf09c1"

export async function testIdentityToken(
  sub: string,
  options: { audience?: string; expiresAt?: number; keyId?: string; orgId?: string } = {},
) {
  const secret = process.env.DATABASE_IDENTITY_HMAC_KEY
  if (!secret) throw new Error("The PostgreSQL test identity key has not been initialized.")
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT(options.orgId ? { org_id: options.orgId } : {})
    .setProtectedHeader({ alg: "HS256", typ: "JWT", kid: options.keyId ?? "pg-test" })
    .setIssuer("meptor-mis")
    .setAudience(options.audience ?? "meptor-mis-db")
    .setSubject(sub)
    .setIssuedAt(now)
    .setExpirationTime(options.expiresAt ?? now + 120)
    .sign(new Uint8Array(Buffer.from(secret, "hex")))
}
