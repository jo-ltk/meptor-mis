import { Suspense } from "react"
import type { Metadata } from "next"
import { headers } from "next/headers"
import { notFound } from "next/navigation"
import { localBackupsOffered } from "@/lib/feature-availability"
import { PageContainer } from "@/components/page-header"
import { HeroChip, PageHero } from "@/components/page-hero"
import { PageSkeleton } from "@/components/page-skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { listLocalBackups, localBackupStatus } from "@/lib/backup/local-backup"
import { requirePage } from "@/lib/session"
import { BackupNow } from "./backup-client"

export const metadata: Metadata = { title: "Backups" }

export default function BackupsPage() {
  return (
    <Suspense fallback={<PageSkeleton variant="table" />}>
      <Content />
    </Suspense>
  )
}

const size = (n: number) => (n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`)
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })

async function Content() {
  await requirePage("settings:manage")
  if (!localBackupsOffered()) notFound()
  const status = localBackupStatus(process.env, (await headers()).get("host"))
  const files = status.enabled ? await listLocalBackups(status.dir) : []
  const latest = files.find((f) => f.kind === "database")

  return (
    <PageContainer>
      <PageHero
        eyebrow="Administration"
        title="Backups"
        chips={
          <>
            <HeroChip label="Backups on this PC" value={String(files.length)} />
            <HeroChip label="Latest" value={latest ? when(latest.modified) : "None yet"} />
          </>
        }
      />
      <p className="-mb-2 max-w-4xl text-body-sm text-muted-foreground">
        Save an encrypted copy of the whole MIS database (roles, structure and all data) to a folder on this computer. It uses the same
        format as the nightly GitHub backup and restores the same way (docs/AUTOMATED_BACKUPS.md).
      </p>

      <div className="rounded-xl border bg-card p-5 shadow-card">
        <h2 className="mb-3 text-body font-medium">Back up now</h2>
        {status.enabled ? (
          <>
            <BackupNow storageAvailable={status.storage} />
            <p className="mt-4 text-body-sm text-muted-foreground">
              Saved to <span className="font-mono break-all">{status.dir}</span>. Files are encrypted with your backup passphrase; without
              it they cannot be opened.
            </p>
          </>
        ) : (
          <div className="text-body-sm">
            <p className="mb-2 text-muted-foreground">Not set up on this computer yet:</p>
            <ul className="list-disc space-y-1 pl-5">
              {status.missing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
            <p className="mt-3 text-muted-foreground">After changing .env.local, restart the app.</p>
          </div>
        )}
      </div>

      {status.enabled && (
        <div className="min-w-0 rounded-xl border bg-card p-5 shadow-card">
          <h2 className="mb-3 text-body font-medium">Backups on this PC</h2>
          {files.length ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>File</TableHead>
                    <TableHead>Contents</TableHead>
                    <TableHead>Size</TableHead>
                    <TableHead>Created</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {files.map((f) => (
                    <TableRow key={f.name}>
                      <TableCell className="font-mono text-body-sm">{f.name}</TableCell>
                      <TableCell>{f.kind === "database" ? "Database" : "Uploaded files"}</TableCell>
                      <TableCell>{size(f.bytes)}</TableCell>
                      <TableCell>{when(f.modified)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p className="text-body-sm text-muted-foreground">No backups in this folder yet.</p>
          )}
        </div>
      )}

      <div className="rounded-xl border bg-card p-5 shadow-card text-body-sm">
        <h2 className="mb-2 text-body font-medium">Nightly backups</h2>
        <p className="text-muted-foreground">
          Once the GitHub workflow is set up, a backup also runs every night at 01:47 IST, is test-restored into a throw-away database, and
          is kept on GitHub for 30 days (Actions → Supabase backup).
        </p>
      </div>
    </PageContainer>
  )
}
