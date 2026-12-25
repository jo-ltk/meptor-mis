# Dead code archive

Nothing is deleted in this repo (Joel's rule, 2026-12-19). Unused code is moved here, keeping its original path.

## Moved 2026-12-19 (branch fix/quality-security-100)

These shadcn/ui components had zero imports anywhere in src/tests/e2e/scripts.
UI direction: @ui-sdk / src/components/sdk is kept; shadcn is being phased out gradually.

- src/components/ui/alert-dialog.tsx
- src/components/ui/breadcrumb.tsx
- src/components/ui/button-group.tsx
- src/components/ui/combobox.tsx
- src/components/ui/drawer.tsx
- src/components/ui/empty.tsx
- src/components/ui/pagination.tsx
- src/components/ui/progress.tsx

To restore one: move it back to its original path and import it.

### Status 2026-12-20 (re-checked against main)

Archive copies of the 8 files above live in
`docs/archive/dead-code/src/components/ui/`; on 2026-12-20 the stale
`alert-dialog.tsx` and `combobox.tsx` copies were refreshed so all 8 are
byte-identical to the originals in `src/components/ui/`.
The originals are still in `src/components/ui/` because the snapshot push
cannot delete files — **Joel: delete those 8 originals** when convenient.
Re-verified 2026-12-20: still zero imports in src/tests/e2e/scripts, so
deleting them changes nothing at runtime. Note `combobox.tsx` is the only
file importing the whole `@base-ui/react` barrel; it is unreferenced, so it
is not bundled today, but deleting it removes that footgun.

Also listed (zero imports anywhere, copies not yet archived):
- src/components/lead-form-fields.tsx
- src/components/site-ui/ArrowButton.tsx

Correction: `src/components/pending-submit.tsx` is **live** again
(`usePendingStall` is imported by
`src/components/business-development/form-controls.tsx`) — do not delete it.

## Moved 2026-12-26 (speed pass)

The originals of everything listed above are now out of `src/` (`alert-dialog.tsx` stays: `confirm-dialog.tsx` uses it).
`pending-submit.tsx` had no importer left. Also moved, zero imports: `blocking-overlay`, `sdk/owner-chip`, `sdk/source-badge`,
`ui/radio-group`, `lib/assistant/race.ts`; and the Base UI `ui/select` and `ui/collapsible`, replaced by `ui/app-dropdown` and `@ui-sdk/react/collapsible`.
