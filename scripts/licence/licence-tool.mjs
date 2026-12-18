#!/usr/bin/env node
/**
 * Meptor licence tool (vendor side). Never run on a customer server, never commit its output.
 *
 *   node scripts/licence/licence-tool.mjs keygen <out-dir>
 *       Writes licence-private.pem (KEEP SECRET, offline) and licence-public.pem (set as LICENCE_PUBLIC_KEY on deployments).
 *   node scripts/licence/licence-tool.mjs issue --key <private.pem> --org <organisation-uuid> --customer "Name" --edition professional
 *       [--features recruitment,hr-services] [--max-users 25] [--expires 2027-12-31]
 *       Prints a licence key to give the customer. The private key is read from the path you give; it is never stored or logged.
 */
import { createPrivateKey, generateKeyPairSync, randomBytes, sign } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs"
import { join } from "node:path"

const [cmd, ...rest] = process.argv.slice(2)
const flags = Object.fromEntries(rest.filter((a) => a.startsWith("--")).map((a) => [a.slice(2), rest[rest.indexOf(a) + 1]]))
const die = (m) => {
  console.error(m)
  process.exit(1)
}
const b64 = (b) => Buffer.from(b).toString("base64url")
const EDITIONS = ["starter", "professional", "enterprise"]
const FEATURES = ["recruitment", "hr-services", "business-development", "dashboard-customization"]

if (cmd === "keygen") {
  const dir = rest[0]
  if (!dir || dir.startsWith("--")) die("Usage: keygen <out-dir>")
  mkdirSync(dir, { recursive: true })
  const priv = join(dir, "licence-private.pem")
  if (existsSync(priv)) die("licence-private.pem already exists there; refusing to overwrite.")
  const { publicKey, privateKey } = generateKeyPairSync("ed25519")
  writeFileSync(priv, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 })
  writeFileSync(join(dir, "licence-public.pem"), publicKey.export({ type: "spki", format: "pem" }))
  console.log(`Wrote ${priv} (secret) and licence-public.pem (deploy as LICENCE_PUBLIC_KEY).`)
} else if (cmd === "issue") {
  if (!flags.key || !flags.org || !flags.customer || !flags.edition)
    die(
      "Usage: issue --key <private.pem> --org <uuid> --customer <name> --edition <starter|professional|enterprise> [--features a,b] [--max-users n] [--expires YYYY-MM-DD]",
    )
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(flags.org))
    die("--org must be the organisation UUID shown on the customer's Licence page.")
  if (!EDITIONS.includes(flags.edition)) die(`--edition must be one of ${EDITIONS.join(", ")}`)
  const features = flags.features ? flags.features.split(",").map((f) => f.trim()) : null
  if (features?.some((f) => !FEATURES.includes(f))) die(`--features must be from ${FEATURES.join(", ")}`)
  const maxUsers = flags["max-users"] ? Number(flags["max-users"]) : null
  if (maxUsers !== null && (!Number.isInteger(maxUsers) || maxUsers < 1)) die("--max-users must be a positive whole number.")
  let expiresAt = null
  if (flags.expires) {
    const d = new Date(`${flags.expires}T23:59:59Z`)
    if (Number.isNaN(d.getTime())) die("--expires must be YYYY-MM-DD.")
    expiresAt = Math.floor(d.getTime() / 1000)
  }
  const ref =
    "MEP-" +
    Array.from({ length: 3 }, () => Array.from(randomBytes(4), (b) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[b % 31]).join("")).join("-")
  const payload = {
    v: 1,
    ref,
    org: flags.org.toLowerCase(),
    customer: flags.customer,
    edition: flags.edition,
    features,
    maxUsers,
    issuedAt: Math.floor(Date.now() / 1000),
    expiresAt,
  }
  const body = `MEPLIC1.${b64(JSON.stringify(payload))}`
  const sig = sign(null, Buffer.from(body), createPrivateKey(readFileSync(flags.key)))
  console.log(`${body}.${b64(sig)}`)
  console.error(`Issued ${ref} for ${flags.customer} (${flags.edition}).`)
} else die("Commands: keygen <out-dir> | issue --key ... (see the header of this file)")
