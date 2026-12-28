import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

const root = path.resolve(__dirname, "..")
const read = (p: string) => readFileSync(path.join(root, p), "utf8")
const workflow = read(".github/workflows/supabase-backup.yml")
const onBlock = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("\npermissions:"))

describe("automated Supabase backup workflow", () => {
  it("runs only on a schedule or manually, never on push or pull requests", () => {
    expect(onBlock).toMatch(/schedule:\s*\n\s*- cron:/)
    expect(onBlock).toContain("workflow_dispatch:")
    expect(onBlock).not.toMatch(/\b(push|pull_request|pull_request_target)\s*:/)
  })

  it("cannot write to the repository (dumps are never committed)", () => {
    expect(workflow).not.toMatch(/contents:\s*write/)
    expect(workflow).not.toMatch(/git (commit|push)|auto-commit/)
    expect(workflow).toMatch(/^permissions:\s*\n\s+contents: read/m)
  })

  it("dumps roles, schema and data separately and uploads only the encrypted output folder", () => {
    const dump = read("scripts/backup/db-dump.sh")
    expect(dump).toContain("--role-only")
    expect(dump).toMatch(/--data-only --use-copy/)
    const uploads = [...workflow.matchAll(/upload-artifact@[0-9a-f]{40} # v4\s*\n\s*with:\s*\n([\s\S]*?)if-no-files-found: error/g)].map((m) => m[1])
    expect(uploads).toHaveLength(2)
    for (const u of uploads) {
      expect(u).toMatch(/path: \$\{\{ steps\.config\.outputs\.out \}\}\//)
      expect(u).toMatch(/retention-days: \$\{\{ steps\.config\.outputs\.retention \}\}/)
    }
  })

  it("encrypts with a passphrase file, never on the command line", () => {
    const pack = read("scripts/backup/pack.sh")
    expect(pack).toMatch(/--symmetric --cipher-algo AES256/)
    expect(pack).toContain("--passphrase-file")
    expect(pack).not.toMatch(/--passphrase[ =]"?\$/)
    expect(workflow).not.toMatch(/echo[^\n]*secrets\./)
  })

  it("runs the restore test on every scheduled run and notifies on failure", () => {
    expect(workflow).toContain("bash scripts/backup/db-restore.sh")
    expect(workflow.match(/if: github\.event_name == 'schedule' \|\| inputs\.restore_test/g)?.length).toBeGreaterThanOrEqual(3)
    expect(workflow).toMatch(/notify-failure:[\s\S]*if: failure\(\)[\s\S]*issues: write/)
  })

  it("restore refuses non-empty, source and unflagged hosted targets", () => {
    const restore = read("scripts/backup/db-restore.sh")
    expect(restore).toContain("refusing to restore over existing data")
    expect(restore).toContain("target is the backup source database")
    expect(restore).toContain("ALLOW_SUPABASE_TARGET")
  })

  it("keeps backup files out of Git", () => {
    const ignore = read(".gitignore")
    for (const pattern of ["*.dump", "*.tar.gz.gpg", "/backups/"]) expect(ignore).toContain(pattern)
  })
})
