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

Also moved (zero imports anywhere):
- src/components/lead-form-fields.tsx
- src/components/pending-submit.tsx
- src/components/site-ui/ArrowButton.tsx
