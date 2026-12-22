/** Archiving always answers within these limits together: 7.5 s for the archive itself, then a short check of the record. */
export const ARCHIVE_TIMEOUT_MS = 7_500
export const ARCHIVE_VERIFY_MS = 1_500

export type ArchiveOutcome = { ok: true; redirectTo?: string } | { ok: false; error: string }

const after = <T>(ms: number, value: T) => {
  let timer: ReturnType<typeof setTimeout> | undefined
  return { wait: new Promise<T>((r) => (timer = setTimeout(() => r(value), ms))), stop: () => clearTimeout(timer) }
}

/**
 * Runs an archive and never leaves the button waiting. Before any error is shown the record is checked once, because a slow
 * archive has often gone through. The check has its own limit: Next sends server actions one at a time, so behind a stuck
 * archive the check cannot answer either. If the archive answers late it still counts (`onLate`).
 */
export async function attemptArchive(
  archive: () => Promise<{ error?: string; redirectTo?: string }>,
  isArchived: () => Promise<boolean | null>,
  onLate: (redirectTo?: string) => void = () => {},
  limits: { timeoutMs: number; verifyMs: number } = { timeoutMs: ARCHIVE_TIMEOUT_MS, verifyMs: ARCHIVE_VERIFY_MS },
): Promise<ArchiveOutcome> {
  let answered = false
  const work = archive().then(
    (r): ArchiveOutcome => (r.error ? { ok: false, error: r.error } : { ok: true, redirectTo: r.redirectTo }),
    (): ArchiveOutcome => ({ ok: false, error: "Archiving could not be confirmed. Check your connection, then try again." }),
  )
  void work.then((r) => {
    if (answered && r.ok) onLate(r.redirectTo)
  })
  const limit = after(limits.timeoutMs, null)
  const first = await Promise.race([work, limit.wait])
  limit.stop()
  if (first?.ok) return first
  const check = after<ArchiveOutcome | null>(limits.verifyMs, null)
  const verified = isArchived().then(
    (archived): ArchiveOutcome | null => (archived ? { ok: true } : null),
    () => null,
  )
  const second = await Promise.race([
    verified,
    check.wait,
    // The archive itself may still answer while the check runs.
    ...(first ? [] : [work]),
  ])
  check.stop()
  answered = true
  if (second?.ok) return second
  return (
    first ??
    second ?? {
      ok: false,
      error: "Archiving is taking longer than usual, so this screen stopped waiting. Try again: archiving the same record twice is safe.",
    }
  )
}
