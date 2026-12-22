"use client"

import { answerOf } from "@/lib/use-action"
import { useState } from "react"
import { DatabaseIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Spinner } from "@/components/ui/spinner"
import type { LocalBackupResult } from "@/lib/backup/local-backup"
import { runLocalBackupAction } from "./actions"

const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`)

export function BackupNow({ storageAvailable }: { storageAvailable: boolean }) {
  const [busy, setBusy] = useState(false)
  // Off by default: downloading every uploaded file from Supabase Storage must be a deliberate choice.
  const [includeStorage, setIncludeStorage] = useState(false)
  const [result, setResult] = useState<LocalBackupResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function start() {
    setBusy(true)
    setError(null)
    setResult(null)
    const r = await answerOf(() => runLocalBackupAction({ includeStorage }), 15 * 60_000)
    setBusy(false)
    if (r.ok) {
      setResult(r.data)
      toast.success("Backup saved.", { description: "The details are shown on this page." })
    } else {
      setError(r.error)
      toast.error("Backup failed.", { description: "Nothing was saved. The reason is shown on this page." })
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-4">
        <Button onClick={start} disabled={busy}>
          {busy ? <Spinner /> : <DatabaseIcon />}
          {busy ? "Backing up…" : "Back up now"}
        </Button>
        <div className="flex items-center gap-2">
          <Checkbox
            id="include-storage"
            checked={includeStorage}
            disabled={!storageAvailable || busy}
            onCheckedChange={(v) => setIncludeStorage(!!v)}
          />
          <Label htmlFor="include-storage" className={storageAvailable ? "" : "text-muted-foreground"}>
            Include uploaded files{storageAvailable ? "" : " (Supabase Storage not configured)"}
          </Label>
        </div>
      </div>
      {busy && (
        <p className="text-body-sm text-muted-foreground">
          Dumping roles, schema and data, then encrypting. This can take a minute; keep this page open.
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-body-sm text-destructive">
          {error}
        </p>
      )}
      {result && (
        <div className="rounded-lg border px-4 py-3 text-body-sm" role="status">
          <p className="font-medium">Backup saved in {result.seconds} s</p>
          <ul className="mt-1 space-y-0.5 text-muted-foreground">
            <li>
              Database: <span className="font-mono text-foreground">{result.database.archive}</span> ({size(result.database.bytes)}) —{" "}
              {result.database.publicTables} tables, {result.database.rows.toLocaleString("en-IN")} rows, {result.database.publicPolicies}{" "}
              policies
            </li>
            {result.storage && (
              <li>
                Uploaded files: <span className="font-mono text-foreground">{result.storage.archive}</span> ({size(result.storage.bytes)}) —{" "}
                {result.storage.files} file(s)
              </li>
            )}
            <li>
              Folder: <span className="font-mono text-foreground break-all">{result.folder}</span>
            </li>
          </ul>
        </div>
      )}
    </div>
  )
}
