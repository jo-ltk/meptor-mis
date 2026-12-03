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

function getEncryptionKey(): Buffer {
  const raw =
    process.env.INTEGRATIONS_ENCRYPTION_KEY ||
    process.env.BETTER_AUTH_SECRET ||
    "dev-only-integrations-key-not-for-production"
  return createHash("sha256").update(raw).digest()
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`
}

export function decryptSecret(payload: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(":")
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error("Invalid encrypted secret format.")
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    getEncryptionKey(),
    Buffer.from(ivHex, "hex"),
  )
  decipher.setAuthTag(Buffer.from(tagHex, "hex"))
  return Buffer.concat([
    decipher.update(Buffer.from(dataHex, "hex")),
    decipher.final(),
  ]).toString("utf8")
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
