"use client"

import { useState } from "react"
import { CheckIcon, CopyIcon, ExternalLinkIcon, TriangleAlertIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

/** One-paste production catch-up for migrations 0052-0056 (vacancies, team functions, indexes, policies). */
export const APPLY_SQL_URL = "https://github.com/jo-ltk/meptor-mis/blob/main/docs/production/APPLY-0052-0055.sql"

const ADMIN_STEPS = [
  "Admin action — apply the pending database update (migrations 0052-0056):",
  "1. Take/confirm a database backup first.",
  `2. Open ${APPLY_SQL_URL} and copy the whole file (docs/production/APPLY-0052-0055.sql).`,
  '3. Supabase dashboard -> SQL Editor -> paste the whole file -> Run. (Or: psql "<migration/owner connection string>" -f docs/production/APPLY-0052-0055.sql)',
  "4. Check the final SELECT: vacancies/candidate_submissions present, both team functions present, journal_rows_0052_0056 = 5.",
  "5. Refresh the Vacancies and Team & permissions pages. The file is idempotent, so re-running it is safe.",
].join("\n")

/**
 * Shown while production is behind migrations 0052-0056: the page stays graceful (no crash, everything else
 * works) and an administrator gets the exact file, steps and a copy button instead of a vague "ask an admin".
 */
export function SetupPendingCard({ what }: { what: string }) {
  const [copied, setCopied] = useState(false)
  const copySteps = async () => {
    try {
      await navigator.clipboard.writeText(ADMIN_STEPS)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      setCopied(false)
    }
  }
  return (
    <Card role="alert">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <TriangleAlertIcon aria-hidden className="size-4 text-warning" />
          Database setup still pending
        </CardTitle>
        <CardDescription>
          {what} Everything else works as normal. An administrator needs to apply one pending database update (migrations 0052–0055), then
          refresh this page.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <ol className="list-decimal space-y-1 pl-5 text-body-sm text-muted-foreground">
          <li>Take/confirm a database backup first.</li>
          <li>
            Open <span className="font-mono text-[13px]">docs/production/APPLY-0052-0055.sql</span> on GitHub and copy the whole file.
          </li>
          <li>Supabase dashboard → SQL Editor → paste the whole file → Run. (Safe to re-run: every statement is idempotent.)</li>
          <li>
            Check the final SELECT shows the vacancies tables and team functions present and{" "}
            <span className="font-mono text-[13px]">journal_rows_0052_0056 = 5</span>, then refresh this page.
          </li>
        </ol>
        <div className="flex flex-wrap gap-2">
          <Button nativeButton={false} size="sm" render={<a href={APPLY_SQL_URL} target="_blank" rel="noreferrer" />}>
            <ExternalLinkIcon aria-hidden />
            Open APPLY-0052-0055.sql on GitHub
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={copySteps} aria-live="polite">
            {copied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
            {copied ? "Steps copied" : "Copy admin steps"}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
