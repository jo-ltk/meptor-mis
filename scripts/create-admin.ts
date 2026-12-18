/**
 * Create a user from the command line (e.g. the first administrator).
 *   pnpm admin:create --email you@company.com --name "Your Name" [--role admin|manager|viewer]
 * Password: taken from the ADMIN_PASSWORD environment variable, otherwise a strong random password is
 * generated and printed ONCE. Nothing is hard-coded.
 */
import crypto from "node:crypto"
import { closeDb } from "@/db"
import { ensureDatabase } from "@/db/bootstrap"
import { audit } from "@/lib/audit"
import { getAuth } from "@/lib/auth"
import { isRole } from "@/lib/permissions"

function arg(name: string) {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : undefined
}

async function main() {
  const email = arg("email")?.toLowerCase()
  const name = arg("name") ?? email?.split("@")[0]
  const role = arg("role") ?? "admin"
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    throw new Error('Usage: pnpm admin:create --email you@company.com --name "Your Name" [--role admin|manager|viewer]')
  if (!isRole(role)) throw new Error("Role must be admin, manager or viewer.")
  const generated = !process.env.ADMIN_PASSWORD
  const password = process.env.ADMIN_PASSWORD ?? crypto.randomBytes(15).toString("base64url")
  if (password.length < 12) throw new Error("ADMIN_PASSWORD must be at least 12 characters.")
  await ensureDatabase()
  const res = await getAuth().api.createUser({ body: { email, password, name: name!, role } })
  await audit({
    userId: res.user.id,
    userEmail: email,
    action: "user.create_cli",
    entity: "user",
    entityId: res.user.id,
    details: { role },
  })
  console.log(`Created ${role} ${email}.`)
  if (generated) console.log(`Temporary password (shown once – change it after signing in): ${password}`)
  await closeDb()
}

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e)
  await closeDb().catch(() => {})
  process.exit(1)
})
