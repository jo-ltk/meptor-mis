"use client"

import { useState } from "react"
import { CheckIcon, CopyIcon, ExternalLinkIcon, TriangleAlertIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"

/** One-paste production catch-up for migrations 0052-0055 only (vacancies, team functions, indexes, policies). BD archive (0056) is separate: docs/production/APPLY-0056.sql. */
export const APPLY_SQL_URL = "https://github.com/jo-ltk/meptor-mis/blob/main/docs/production/APPLY-0052-0055.sql"

const ADMIN_STEPS = [
  "Admin action — apply the pending database update (migrations 0052-0055; 0056 is only for BD archiving and is not needed here):",
  "1. Take/confirm a database backup first.",
  `2. Open ${APPLY_SQL_URL} and copy the whole file (docs/production/APPLY-0052-0055.sql).`,
  '3. Supabase dashboard -> SQL Editor -> paste the whole file -> Run. (Or: psql "<migration/owner connection string>" -f docs/production/APPLY-0052-0055.sql)',
  "4. Check the final SELECT: vacancies/candidate_submissions present, both team functions present, app-role access true, journal_rows_0052_0055 = 4.",
  "5. Refresh the Vacancies and Team & permissions pages. The file is idempotent, so re-running it is safe.",
].join("\n")

const NO_ACCESS_STEPS = [
  "Admin action — the database objects exist, but this app's database role cannot use them (missing runtime grants):",
  "1. Confirm the app's DATABASE_URL points at the same Supabase project/database where the verification SELECT showed the tables/functions present, and that its role is meptor_app.",
  `2. Re-run ${APPLY_SQL_URL} (docs/production/APPLY-0052-0055.sql) in the SQL Editor — it is idempotent and re-applies the meptor_app grants.`,
  "3. Check the final SELECT: app-role access columns are true and journal_rows_0052_0055 = 4 (migration 0056 is not needed for this page).",
  "4. Refresh this page.",
].join("\n")

/**
 * Shown while production is behind migrations 0052-0055 ("missing"), or those migrations are applied
 * but the runtime role lacks grants ("no_access"): the page stays graceful (no crash, everything else
 * works) and an administrator gets the exact file, steps and a copy button instead of a vague "ask an admin".
 * Migration 0056 (BD archive) never gates the Vacancies or Team pages.
 */
export function SetupPendingCard({ what, variant = "missing" }: { what: string; variant?: "missing" | "no_access" }) {
  const noAccess = variant === "no_access"
  const [copied, setCopied] = useState(false)
  const copySteps = async () => {
    try {
      await navigator.clipboard.writeText(noAccess ? NO_ACCESS_STEPS : ADMIN_STEPS)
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
          {noAccess ? "Database access still pending" : "Database setup still pending"}
        </CardTitle>
        <CardDescription>
          {what} Everything else works as normal.{" "}
          {noAccess
            ? "The database update is already applied, but this app's database role cannot use it yet — an administrator needs to fix the runtime grants (or the app's database connection), then refresh this page."
            : "An administrator needs to apply one pending database update (migrations 0052–0055), then refresh this page."}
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
            Check the final SELECT shows the vacancies tables and team functions present, app-role access true and{" "}
            <span className="font-mono text-[13px]">journal_rows_0052_0055 = 4</span>, then refresh this page. (Migration 0056 is only for
            BD archiving — this page does not need it.)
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
