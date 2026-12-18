/** Evidence helpers: JSON results + read-only DB checks (owner role on the disposable database; never production). */
import fs from "node:fs"
import path from "node:path"
import { ensureVerified, ownerClient } from "../../tests/pg/env"

export const OUT = path.resolve("test-results/qa50")
export const SCREENS = path.join(OUT, "screens")
fs.mkdirSync(SCREENS, { recursive: true })
fs.mkdirSync(path.join(OUT, "results"), { recursive: true })

export function record(file: string, key: string, value: unknown) {
  const p = path.join(OUT, "results", file)
  const cur = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : {}
  cur[key] = value
  fs.writeFileSync(p, JSON.stringify(cur, null, 2))
}

let db: ReturnType<typeof ownerClient> | null = null
/** Owner connection to meptor_mis_test, only after the disposable-database guard (marker, roles) has passed. */
export async function readDb() {
  await ensureVerified()
  db ??= ownerClient(4)
  return db
}
export async function closeReadDb() {
  await db?.end()
  db = null
}
