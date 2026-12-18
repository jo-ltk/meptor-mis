/**
 * Pure helpers that shape pg_dumpall / pg_dump output into the same roles.sql / schema.sql / data.sql layout the
 * nightly GitHub backup produces (scripts/backup/*.sh), so both restore with scripts/backup/unpack.sh + db-restore.sh.
 * No I/O here: everything is unit-tested in tests/local-backup.test.ts.
 */
import { createHash } from "node:crypto"

export const sha256Hex = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex")

/**
 * Keep only the application's own roles (default prefix `meptor_`). A Supabase cluster also lists postgres, anon,
 * authenticated, supabase_* and other platform roles; those already exist on any new project and would make the
 * restore fail with "role already exists". `GRANTED BY` clauses are dropped because the grantor may not exist.
 */
export function filterRolesSql(sql: string, prefix = "meptor_"): string {
  const own = (name: string) => name.replace(/^"|"$/g, "").startsWith(prefix)
  const kept: string[] = []
  for (const line of sql.split(/\r?\n/)) {
    const role = line.match(/^(?:CREATE|ALTER) ROLE ("[^"]+"|\S+?)[ ;]/)
    if (role) {
      if (own(role[1])) kept.push(line)
      continue
    }
    const grant = line.match(/^GRANT ("[^"]+"|\S+) TO ("[^"]+"|\S+?)[ ;]/)
    if (grant) {
      if (own(grant[1]) && own(grant[2])) kept.push(line.replace(/ GRANTED BY \S+?;$/, ";"))
      continue
    }
  }
  return `-- Application roles only (prefix ${prefix}); passwords are never included.\n${kept.join("\n")}\n`
}

/** `CREATE SCHEMA public;` would fail on every new database (public already exists); make schema creation idempotent. */
export function fixSchemaSql(sql: string): string {
  return sql.replace(/^CREATE SCHEMA (?!IF NOT EXISTS )([^;]+);$/gm, "CREATE SCHEMA IF NOT EXISTS $1;")
}

/** Row count per table from the COPY blocks (COPY text format escapes newlines, so one line is one row). */
export function parseCopyCounts(dataSql: string): { table: string; rows: number }[] {
  const out: { table: string; rows: number }[] = []
  let current: { table: string; rows: number } | null = null
  for (const line of dataSql.split(/\r?\n/)) {
    if (current) {
      if (line === "\\.") {
        out.push(current)
        current = null
      } else current.rows++
      continue
    }
    const m = line.match(/^COPY (\S+) .*FROM stdin;$/)
    if (m) current = { table: m[1], rows: 0 }
  }
  if (current) throw new Error(`data.sql has an unterminated COPY block for ${current.table}.`)
  return out
}

export type DumpSummary = {
  publicTables: number
  publicPolicies: number
  dataTables: number
  rows: number
  counts: { table: string; rows: number }[]
}

/** Same checks as scripts/backup/db-validate.sh. Throws with a short, safe message. */
export function validateDump(files: { roles: string; schema: string; data: string }, minTables = 20): DumpSummary {
  for (const [name, text] of Object.entries(files)) if (!text.trim()) throw new Error(`${name}.sql is empty.`)
  if (Object.values(files).some((t) => /^(pg_dump|pg_dumpall): error/m.test(t))) throw new Error("The dump contains pg_dump error output.")
  const publicTables = (files.schema.match(/^CREATE TABLE (IF NOT EXISTS )?"?public"?\./gm) ?? []).length
  if (publicTables < minTables) throw new Error(`schema.sql has ${publicTables} public tables, expected at least ${minTables}.`)
  const publicPolicies = (files.schema.match(/^CREATE POLICY .* ON "?public"?\./gm) ?? []).length
  const counts = parseCopyCounts(files.data)
  if (!counts.length) throw new Error("data.sql contains no COPY blocks.")
  if (!counts.some((c) => /^"?public"?\./.test(c.table))) throw new Error("data.sql contains no public tables.")
  return { publicTables, publicPolicies, dataTables: counts.length, rows: counts.reduce((s, c) => s + c.rows, 0), counts }
}

/** The text files that go into the archive next to the SQL, byte-compatible with db-validate.sh output. */
export function summaryFiles(s: DumpSummary) {
  return {
    "table-counts.tsv": s.counts.map((c) => `${c.table}\t${c.rows}\n`).join(""),
    "validation.env": `PUBLIC_TABLES=${s.publicTables}\nPUBLIC_POLICIES=${s.publicPolicies}\nDATA_TABLES=${s.dataTables}\nDATA_ROWS=${s.rows}\n`,
  }
}

/** SHA256SUMS in `sha256sum` format (`<hash>  ./<name>`), sorted like pack.sh (`find | sort`). */
export function sha256Sums(files: Record<string, string | Uint8Array>): string {
  return Object.keys(files)
    .sort()
    .map((name) => `${sha256Hex(files[name])}  ./${name}\n`)
    .join("")
}

/** Remove the password of a connection URL from any text before it is shown or logged. */
export function redact(text: string, url?: string): string {
  let out = text
  if (url) {
    try {
      const pw = decodeURIComponent(new URL(url).password)
      if (pw) out = out.split(pw).join("***")
    } catch {
      /* not a URL: nothing to redact */
    }
  }
  return out.replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/g, "$1***@")
}

/** UTC stamp used in file names, e.g. 2026-12-02T0815Z (same as the workflow). */
export const backupStamp = (d = new Date()) =>
  d
    .toISOString()
    .replace(/:\d\d\.\d+Z$/, "Z")
    .replace(/:/g, "")
    .replace(/(T\d{4})\d*Z$/, "$1Z")
