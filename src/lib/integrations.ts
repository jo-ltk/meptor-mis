/**
 * Tenant-aware integration credential management.
 *
 * Secrets are encrypted at rest with AES-256-GCM and NEVER returned to the client.
 */
import "server-only"
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto"
import { and, eq } from "drizzle-orm"
import { getDb } from "@/db"
import { organisationIntegrations } from "@/db/schema"
import { audit } from "@/lib/audit"

export const INTEGRATION_PROVIDERS = [
  "resend",
  "openrouter",
  "storage",
  "google_ads",
  "meta_ads",
  "webhook",
] as const
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number]

export function isIntegrationProvider(v: unknown): v is IntegrationProvider {
  return typeof v === "string" && (INTEGRATION_PROVIDERS as readonly string[]).includes(v)
}

const GCM_IV_BYTES = 12 // 96-bit IV (NIST SP 800-38D recommended for AES-GCM)
const GCM_TAG_BYTES = 16 // 128-bit authentication tag; reject truncated tags
const DEV_ONLY_FALLBACK_KEY = "dev-only-integrations-key-not-for-production" // local dev ONLY; never production

function keyMaterial(secret: string): Buffer {
  return createHash("sha256").update(secret).digest()
}

/**
 * Primary encryption key for integration secrets.
 *  - P9-SEC-GCM hardening: dedicated `INTEGRATIONS_ENCRYPTION_KEY`, key-separated from `BETTER_AUTH_SECRET`.
 *  - Production: `INTEGRATIONS_ENCRYPTION_KEY` is REQUIRED; no silent `dev-only` fallback; fail closed.
 *  - Non-production: may fall back to `BETTER_AUTH_SECRET`, then the documented local-dev-only key.
 */
function primaryEncryptionKey(): Buffer {
  const dedicated = process.env.INTEGRATIONS_ENCRYPTION_KEY?.trim()
  if (dedicated) return keyMaterial(dedicated)
  if (process.env.NODE_ENV === "production") {
    throw new Error("INTEGRATIONS_ENCRYPTION_KEY is required in production for integration secret encryption.")
  }
  return keyMaterial(process.env.BETTER_AUTH_SECRET?.trim() || DEV_ONLY_FALLBACK_KEY)
}

/**
 * Keys tried for DECRYPTION, to preserve compatibility with records encrypted under the previous key source.
 * Order: dedicated key first, then legacy `BETTER_AUTH_SECRET`, then (non-production only) dev-only key.
 * Encryption always uses `primaryEncryptionKey()`. Provide both keys during key rotation until re-encryption completes.
 */
function decryptionKeys(): Buffer[] {
  const keys: Buffer[] = []
  const dedicated = process.env.INTEGRATIONS_ENCRYPTION_KEY?.trim()
  if (dedicated) keys.push(keyMaterial(dedicated))
  const legacy = process.env.BETTER_AUTH_SECRET?.trim()
  if (legacy) keys.push(keyMaterial(legacy))
  if (keys.length === 0) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("INTEGRATIONS_ENCRYPTION_KEY is required in production for integration secret decryption.")
    }
    keys.push(keyMaterial(DEV_ONLY_FALLBACK_KEY))
  }
  return keys
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(GCM_IV_BYTES)
  const cipher = createCipheriv("aes-256-gcm", primaryEncryptionKey(), iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag() // 16-byte tag
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`
}

export function decryptSecret(payload: string): string {
  const parts = payload.split(":")
  if (parts.length !== 3) throw new Error("Invalid encrypted secret format.")
  const [ivHex, tagHex, dataHex] = parts
  if (!ivHex || !tagHex || !dataHex) throw new Error("Invalid encrypted secret format.")
  // strict hex + exact lengths; reject truncated / malformed
  if (!/^[0-9a-fA-F]+$/.test(ivHex) || !/^[0-9a-fA-F]+$/.test(tagHex) || !/^[0-9a-fA-F]*$/.test(dataHex)) {
    throw new Error("Invalid encrypted secret format.")
  }
  const iv = Buffer.from(ivHex, "hex")
  const tag = Buffer.from(tagHex, "hex")
  const data = Buffer.from(dataHex, "hex")
  if (iv.length !== GCM_IV_BYTES || tag.length !== GCM_TAG_BYTES) {
    throw new Error("Invalid encrypted secret format.") // P9-SEC-GCM: reject truncated tag / wrong IV length
  }
  let lastErr: unknown
  for (const key of decryptionKeys()) {
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, iv)
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8")
    } catch (e) {
      lastErr = e // try next key (rotation); never reveal which / key material
    }
  }
  // GCM authentication failure on every key; generic error, no secret/key detail
  throw new Error("Could not decrypt integration secret.", { cause: lastErr })
}

export function maskSecret(secret: string): string {
  const trimmed = secret.trim()
  if (trimmed.length <= 4) return "••••"
  return `••••${trimmed.slice(-4)}`
}

export type SafeIntegrationView = {
  id: string
  provider: IntegrationProvider
  status: string
  hasSecret: boolean
  secretHint: string | null
  config: Record<string, string>
  updatedAt: Date
}

export async function listOrganisationIntegrations(
  organisationId: string,
): Promise<SafeIntegrationView[]> {
  const rows = await getDb()
    .select({
      id: organisationIntegrations.id,
      provider: organisationIntegrations.provider,
      status: organisationIntegrations.status,
      encryptedSecret: organisationIntegrations.encryptedSecret,
      secretHint: organisationIntegrations.secretHint,
      configJson: organisationIntegrations.configJson,
      updatedAt: organisationIntegrations.updatedAt,
    })
    .from(organisationIntegrations)
    .where(eq(organisationIntegrations.organisationId, organisationId))

  return rows.map((r) => {
    let config: Record<string, string> = {}
    if (r.configJson) {
      try {
        config = JSON.parse(r.configJson) as Record<string, string>
      } catch {
        config = {}
      }
    }
    return {
      id: r.id,
      provider: r.provider as IntegrationProvider,
      status: r.status,
      hasSecret: Boolean(r.encryptedSecret),
      secretHint: r.secretHint,
      config,
      updatedAt: r.updatedAt,
    }
  })
}

export async function upsertOrganisationIntegration(input: {
  organisationId: string
  userId: string
  userEmail: string
  provider: IntegrationProvider
  secret?: string
  config?: Record<string, string>
  status?: "configured" | "disabled"
}): Promise<SafeIntegrationView> {
  const db = getDb()
  const now = new Date()
  const [existing] = await db
    .select()
    .from(organisationIntegrations)
    .where(
      and(
        eq(organisationIntegrations.organisationId, input.organisationId),
        eq(organisationIntegrations.provider, input.provider),
      ),
    )
    .limit(1)

  const trimmedSecret = input.secret?.trim()
  const encryptedSecret = trimmedSecret
    ? encryptSecret(trimmedSecret)
    : (existing?.encryptedSecret ?? null)
  const secretHint = trimmedSecret
    ? maskSecret(trimmedSecret)
    : (existing?.secretHint ?? null)
  const configJson = input.config ? JSON.stringify(input.config) : (existing?.configJson ?? null)
  const status = input.status ?? existing?.status ?? "configured"

  let savedId = existing?.id ?? ""
  if (existing) {
    await db
      .update(organisationIntegrations)
      .set({
        status,
        encryptedSecret,
        secretHint,
        configJson,
        updatedByUserId: input.userId,
        updatedAt: now,
      })
      .where(eq(organisationIntegrations.id, existing.id))
  } else {
    const [inserted] = await db
      .insert(organisationIntegrations)
      .values({
        organisationId: input.organisationId,
        provider: input.provider,
        status,
        encryptedSecret,
        secretHint,
        configJson,
        updatedByUserId: input.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: organisationIntegrations.id })
    savedId = inserted.id
  }

  await audit({
    userId: input.userId,
    userEmail: input.userEmail,
    organisationId: input.organisationId,
    action: "organisation.integration_updated",
    entity: "organisation_integration",
    entityId: savedId,
    details: { provider: input.provider, status, secretUpdated: Boolean(trimmedSecret) },
  }).catch(() => {})

  return {
    id: savedId,
    provider: input.provider,
    status,
    hasSecret: Boolean(encryptedSecret),
    secretHint,
    config: input.config ?? {},
    updatedAt: now,
  }
}

export async function deleteOrganisationIntegration(input: {
  organisationId: string
  userId: string
  userEmail: string
  provider: IntegrationProvider
}): Promise<boolean> {
  const [deleted] = await getDb()
    .delete(organisationIntegrations)
    .where(
      and(
        eq(organisationIntegrations.organisationId, input.organisationId),
        eq(organisationIntegrations.provider, input.provider),
      ),
    )
    .returning({ id: organisationIntegrations.id })

  if (!deleted) return false

  await audit({
    userId: input.userId,
    userEmail: input.userEmail,
    organisationId: input.organisationId,
    action: "organisation.integration_deleted",
    entity: "organisation_integration",
    entityId: deleted.id,
    details: { provider: input.provider },
  }).catch(() => {})

  return true
}
