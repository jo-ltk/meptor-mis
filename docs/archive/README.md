# Archive

Historical reports and QA artifacts, moved here from the repository root
(`MEPTOR-*.md`, `DEMO-REQUEST-SUPABASE-RESEND-REPORT.md`,
`IMPLEMENTATION_STATUS.md`), `artifacts/`, and `outputs/` so the root only
keeps `README.md`, `CLAUDE.md`, and `AGENTS.md`.

Structure is preserved: `docs/archive/artifacts/...` was `artifacts/...`, and
`docs/archive/outputs/...` was `outputs/...`.

Notes:

- These files are history, not current truth. Current docs live in `docs/`.
- Historical documents elsewhere in `docs/` (audits, release manifests) may
  still reference the old root/`artifacts/` paths; they were left as written.
- Two binary files could not be re-uploaded through the GitHub connector used
  for this move, so they are not present at the new path in the pushed branch:
  `artifacts/release-qa/pre-blocker-untracked.zip` and
  `outputs/meptor-candidate-import-example/Meptor_Candidate_Import_Example.xlsx`.
  Both remain recoverable from git history on `main` before this branch. The
  candidate-import example's shape is reproduced in
  `tests/validate-parse.test.ts`.
- A few archived log files were UTF-16 and two reports had a stray legacy
  em-dash byte; they were converted to UTF-8 during the move, content
  unchanged.
- The PostgreSQL test setup SQL used by `tests/pg` lives at
  `docs/archive/artifacts/release-qa/postgres-test-setup.sql`.
