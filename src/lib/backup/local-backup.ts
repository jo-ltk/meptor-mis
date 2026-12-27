import "server-only"
/**
 * "Back up now" from Administration → Backups: writes an encrypted roles/schema/data backup to a folder on THIS PC.
 * Same archive format as the nightly GitHub backup (tar.gz + GPG AES-256 + SHA256SUMS), so it restores with
 * scripts/backup/unpack.sh and db-restore.sh. Uses pg_dumpall/pg_dump directly (the Supabase CLI wraps the same tools
 * but needs Docker). Only ever enabled on a local machine — see localBackupStatus().
 *
 * Settings (.env.local, never committed):
 *   LOCAL_BACKUP_ENABLED=1            turn the button on (refused on Vercel and for non-localhost requests)
 *   BACKUP_DATABASE_URL               database to back up (Supabase session pooler, port 5432, postgres role)
 *   BACKUP_ENCRYPTION_PASSPHRASE      24+ characters; the same one as the GitHub secret, so all backups open alike
 *   BACKUP_LOCAL_DIR                  output folder (default <home>/meptor-backups); keep it outside the repository
 *   PG_BIN_DIR, BACKUP_GPG_PATH       tool locations when not on PATH; BACKUP_MIN_TABLES (20), BACKUP_ROLE_PREFIX (meptor_)
 * Uploaded files are added when STORAGE_DRIVER=supabase with SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY.
 */
import { childProcessEnv, serverEnv } from "@/config/server"
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { onVercel } from "@/lib/hosting"
import { backupBucket } from "@/lib/release/storage-backup"
import { backupStamp, filterRolesSql, fixSchemaSql, redact, sha256Hex, sha256Sums, summaryFiles, validateDump } from "./dump-format"

type Env = Record<string, string | undefined>

/** Expected failures with messages that are safe to show (no URLs, no passwords). */
export class LocalBackupError extends Error {}

const LOCAL_HOSTS = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i

export type LocalBackupStatus = {
  enabled: boolean
  /** Why the button cannot be used here; listed as setup steps on the page. Never contains values. */
  missing: string[]
  dir: string
  storage: boolean
}

export function localBackupStatus(env: Env = serverEnv, host?: string | null): LocalBackupStatus {
  const missing: string[] = []
  if (onVercel(env)) missing.push("Backups to a local folder are not available on the hosted site.")
  if (host && !LOCAL_HOSTS.test(host)) missing.push("Open the app as http://localhost to use this button.")
  if (env.LOCAL_BACKUP_ENABLED !== "1") missing.push("Set LOCAL_BACKUP_ENABLED=1 in .env.local.")
  if (!env.BACKUP_DATABASE_URL) missing.push("Set BACKUP_DATABASE_URL (Supabase session pooler, port 5432) in .env.local.")
  else if (!/^postgres(ql)?:\/\//.test(env.BACKUP_DATABASE_URL)) missing.push("BACKUP_DATABASE_URL must be a postgresql:// URL.")
  if ((env.BACKUP_ENCRYPTION_PASSPHRASE ?? "").length < 24) missing.push("Set BACKUP_ENCRYPTION_PASSPHRASE (24+ characters) in .env.local.")
  const storage = env.STORAGE_DRIVER === "supabase" && !!env.SUPABASE_URL && !!env.SUPABASE_SERVICE_ROLE_KEY
  return { enabled: missing.length === 0, missing, dir: backupDir(env), storage }
}

export const backupDir = (env: Env = serverEnv) =>
  path.resolve(/*turbopackIgnore: true*/ env.BACKUP_LOCAL_DIR || path.join(os.homedir(), "meptor-backups"))

function tool(name: "pg_dump" | "pg_dumpall", env: Env) {
  const exe = process.platform === "win32" ? `${name}.exe` : name
  const dirs = [env.PG_BIN_DIR, process.platform === "win32" ? "C:\\Program Files\\PostgreSQL\\18\\bin" : undefined].filter(
    Boolean,
  ) as string[]
  for (const d of dirs) if (existsSync(path.join(d, exe))) return path.join(d, exe)
  return name
}
function gpgPath(env: Env) {
  if (env.BACKUP_GPG_PATH) return env.BACKUP_GPG_PATH
  const git = path.join(/*turbopackIgnore: true*/ env.ProgramFiles || "C:\\Program Files", "Git", "usr", "bin", "gpg.exe")
  return process.platform === "win32" && existsSync(git) ? git : "gpg"
}
// Windows' own bsdtar: Git's GNU tar would read "C:\..." as a remote host.
const tarPath = () => (process.platform === "win32" ? path.join(serverEnv.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar")
const posix = (p: string) => p.replace(/\\/g, "/")

/** Connection settings as PG* variables, so the password never appears in a process command line. */
function pgEnv(url: string): Env {
  const u = new URL(url)
  const sslmode = u.searchParams.get("sslmode") ?? (/^(localhost|127\.0\.0\.1)$/.test(u.hostname) ? "disable" : "require")
  return {
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)) || "postgres",
    PGSSLMODE: sslmode,
    PGCONNECT_TIMEOUT: "20",
  }
}

function run(cmd: string, args: string[], opts: { env?: Env; cwd?: string; secretUrl?: string; timeoutMs?: number } = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: childProcessEnv(opts.env), windowsHide: true })
    const out: Buffer[] = []
    let err = ""
    const timer = setTimeout(() => child.kill(), opts.timeoutMs ?? 15 * 60_000)
    child.stdout.on("data", (d: Buffer) => out.push(d))
    child.stderr.on("data", (d: Buffer) => (err += d.toString()))
    child.on("error", (e) => {
      clearTimeout(timer)
      reject(
        new LocalBackupError(
          `${path.basename(cmd)} could not be started (${(e as NodeJS.ErrnoException).code ?? "error"}). Is it installed?`,
        ),
      )
    })
    child.on("close", (code) => {
      clearTimeout(timer)
      if (code === 0) return resolve(Buffer.concat(out))
      const detail = redact(err.trim().split(/\r?\n/).slice(-3).join(" "), opts.secretUrl).slice(0, 400)
      reject(new LocalBackupError(`${path.basename(cmd)} failed${detail ? `: ${detail}` : "."}`))
    })
  })
}

async function pack(src: string, files: Record<string, string | Uint8Array>, outDir: string, name: string, passphrase: string, env: Env) {
  await fs.writeFile(path.join(src, "SHA256SUMS"), sha256Sums(files))
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "meptor-pack-"))
  const passFile = path.join(tmp, "pass")
  try {
    const tarGz = path.join(tmp, `${name}.tar.gz`)
    await run(tarPath(), ["-czf", tarGz, "."], { cwd: src })
    await fs.writeFile(passFile, passphrase, { mode: 0o600 })
    const archive = path.join(outDir, `${name}.tar.gz.gpg`)
    const gpg = gpgPath(env)
    const common = ["--batch", "--yes", "--quiet", "--pinentry-mode", "loopback", "--passphrase-file", posix(passFile)]
    await run(gpg, [
      ...common,
      "--symmetric",
      "--cipher-algo",
      "AES256",
      "--s2k-digest-algo",
      "SHA512",
      "--s2k-mode",
      "3",
      "--s2k-count",
      "65011712",
      "--compress-algo",
      "none",
      "--output",
      posix(archive),
      posix(tarGz),
    ])
    // Prove the archive opens with the passphrase and is byte-identical before calling the backup good.
    const check = path.join(tmp, "check.tar.gz")
    await run(gpg, [...common, "--decrypt", "--output", posix(check), posix(archive)])
    const [a, b] = await Promise.all([fs.readFile(tarGz), fs.readFile(check)])
    if (sha256Hex(a) !== sha256Hex(b)) throw new LocalBackupError("The encrypted archive did not decrypt to the same content.")
    const encrypted = await fs.readFile(archive)
    const sha256 = sha256Hex(encrypted)
    await fs.writeFile(`${archive}.sha256`, `${sha256}  ${name}.tar.gz.gpg\n`)
    return { archive: `${name}.tar.gz.gpg`, bytes: encrypted.byteLength, sha256 }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
}

export type LocalBackupResult = {
  name: string
  folder: string
  database: {
    archive: string
    bytes: number
    sha256: string
    publicTables: number
    publicPolicies: number
    dataTables: number
    rows: number
  }
  storage: { archive: string; bytes: number; files: number } | null
  seconds: number
}

const g = globalThis as { __misLocalBackupRunning?: boolean }

export async function runLocalBackup(opts: { includeStorage: boolean; host?: string | null; env?: Env }): Promise<LocalBackupResult> {
  const env = opts.env ?? serverEnv
  const status = localBackupStatus(env, opts.host)
  if (!status.enabled) throw new LocalBackupError(status.missing[0] ?? "Local backups are not enabled.")
  if (g.__misLocalBackupRunning) throw new LocalBackupError("A backup is already running. Wait for it to finish.")
  g.__misLocalBackupRunning = true
  const started = Date.now()
  const url = env.BACKUP_DATABASE_URL!
  const passphrase = env.BACKUP_ENCRYPTION_PASSPHRASE!
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "meptor-backup-"))
  try {
    const outDir = status.dir
    await fs.mkdir(outDir, { recursive: true })
    const stamp = backupStamp()
    const pg = { env: pgEnv(url), secretUrl: url }
    const prefix = env.BACKUP_ROLE_PREFIX || "meptor_"
    const schemas = ["--schema", "public", "--schema", "drizzle"]

    const roles = filterRolesSql(
      (await run(tool("pg_dumpall", env), ["--roles-only", "--no-role-passwords", "--quote-all-identifiers"], pg)).toString("utf8"),
      prefix,
    )
    const schema = fixSchemaSql(
      (
        await run(tool("pg_dump", env), ["--schema-only", "--no-owner", "--no-privileges", "--quote-all-identifiers", ...schemas], pg)
      ).toString("utf8"),
    )
    const data = (
      await run(tool("pg_dump", env), ["--data-only", "--no-owner", "--no-privileges", "--quote-all-identifiers", ...schemas], pg)
    ).toString("utf8")

    const summary = validateDump({ roles, schema, data }, Number(env.BACKUP_MIN_TABLES) || 20)
    const dbFiles: Record<string, string> = { "roles.sql": roles, "schema.sql": schema, "data.sql": data, ...summaryFiles(summary) }
    const dbDir = path.join(work, "db")
    await fs.mkdir(dbDir)
    for (const [n, text] of Object.entries(dbFiles)) await fs.writeFile(path.join(dbDir, n), text)
    const dbName = `meptor-db-${stamp}`
    const db = await pack(dbDir, dbFiles, outDir, dbName, passphrase, env)
    await fs.writeFile(
      path.join(outDir, `${dbName}.manifest.json`),
      JSON.stringify(
        {
          kind: "database",
          source: "local button",
          format: "pg_dump roles/schema/data, tar.gz, gpg AES256",
          createdAt: new Date().toISOString(),
          archive: db.archive,
          sha256: db.sha256,
          bytes: db.bytes,
          publicTables: summary.publicTables,
          publicPolicies: summary.publicPolicies,
          dataTables: summary.dataTables,
          rows: summary.rows,
        },
        null,
        2,
      ),
    )

    let storage: LocalBackupResult["storage"] = null
    if (opts.includeStorage && status.storage) {
      const filesDir = path.join(work, "files")
      const r = await backupBucket(
        { url: env.SUPABASE_URL!, serviceKey: env.SUPABASE_SERVICE_ROLE_KEY!, bucket: env.SUPABASE_STORAGE_BUCKET || "mis-imports" },
        {
          write: async (key, bytes) => {
            const f = path.join(filesDir, key)
            await fs.mkdir(path.dirname(f), { recursive: true })
            await fs.writeFile(f, bytes)
          },
        },
      )
      const manifest = JSON.stringify(r.manifest, null, 2)
      await fs.mkdir(filesDir, { recursive: true })
      await fs.writeFile(path.join(filesDir, "manifest.json"), manifest)
      const all: Record<string, string | Uint8Array> = { "manifest.json": manifest }
      for (const f of r.manifest.files) all[f.key] = new Uint8Array(await fs.readFile(path.join(filesDir, f.key)))
      const packed = await pack(filesDir, all, outDir, `meptor-storage-${stamp}`, passphrase, env)
      storage = { archive: packed.archive, bytes: packed.bytes, files: r.files }
    }

    return {
      name: dbName,
      folder: outDir,
      database: {
        ...db,
        publicTables: summary.publicTables,
        publicPolicies: summary.publicPolicies,
        dataTables: summary.dataTables,
        rows: summary.rows,
      },
      storage,
      seconds: Math.round((Date.now() - started) / 1000),
    }
  } catch (e) {
    if (e instanceof LocalBackupError) throw e
    throw new LocalBackupError(redact(e instanceof Error ? e.message : "The backup failed.", url).slice(0, 400))
  } finally {
    g.__misLocalBackupRunning = false
    await fs.rm(work, { recursive: true, force: true })
  }
}

export type LocalBackupFile = { name: string; bytes: number; modified: string; kind: "database" | "files" }

/** Encrypted archives already in the backup folder, newest first. */
export async function listLocalBackups(dir: string): Promise<LocalBackupFile[]> {
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch {
    return []
  }
  const out: LocalBackupFile[] = []
  for (const name of names.filter((n) => /^meptor-(db|storage)-.+\.tar\.gz\.gpg$/.test(n))) {
    const st = await fs.stat(path.join(dir, name))
    out.push({ name, bytes: st.size, modified: st.mtime.toISOString(), kind: name.startsWith("meptor-db-") ? "database" : "files" })
  }
  return out.sort((a, b) => b.modified.localeCompare(a.modified))
}
