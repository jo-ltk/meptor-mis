# Dependency — Deferred Remediations

Tracks production dependency vulnerabilities that are intentionally **not** auto-fixed because no
safe, compatible upgrade exists. Honest status: `pnpm audit --prod` is **not** clean while items
here remain. No claim is made that the audit passed.

---

## GHSA-c6wh-w8c3-cv3g / CVE-2026-144291 — `glob` (moderate)

**Advisory.** https://github.com/advisories/GHSA-c6wh-w8c3-cv3g (GitHub Reviewed; CVSS v4 6.3).
**Package.** `glob` npm. **Affected versions.** `<= 14.0.5`. **Patched.** `>= 14.0.6`.

**Summary.** `glob` composes absolute `ignore` patterns by pasting the resolved `root`/`cwd`
path into a glob string and re-parsing it with `minimatch`; `escape()` is called without
`magicalBraces`, so a root/cwd path containing `{` or `}` (e.g. `/root{7,8}`) is brace-expanded
and an `ignore` rule can be silently dropped, returning files that should be excluded. The trigger
is the *path* (not the ignore pattern) and is reachable when `root`/`cwd` is attacker-influenced.
**Impact.** Moderate; per advisory, confidentiality **low**, integrity/availability none; attack
complexity high, attack requirements present, no privileges, no user interaction. Upstream fix is
one-line in `glob` source (`escape(..., { magicalBraces: true, ... })` + `braceExpandMax`).

**Affected dependency chain in this project.**
- `exceljs@4.4.0` (direct production dependency `^4.4.0`; `4.4.0` is the latest published version;
  no newer `exceljs` release exists to upgrade to).
  - `exceljs → archiver@5.3.2 → archiver-utils@2.1.0 → glob@7.2.3`
  - `exceljs → archiver@5.3.2 → zip-stream@4.1.1 → archiver-utils@3.0.4 → glob@7.2.3`
  - `exceljs → unzipper@0.10.14 → fstream@1.0.12 → rimraf@2.7.1 → glob@7.2.3`
- **Not** vulnerable: `glob@14.0.7` (transitive of `@sentry/nextjs@11.21.0`), which is `>= 14.0.6`.
- `pnpm why glob` confirms exactly two `glob` versions in the tree.

**Is there a safe compatible fix? No (today).**
1. **No upstream patch on the vulnerable instance.** The vulnerable copy is `glob@7.2.3` pulled in by
   `archiver@5.3.2` and `unzipper@0.10.14`. There is no `glob@7.x` release containing the fix; the
   patched line is `glob@14.0.6`, and `glob@14` is a **different major API** (promise-based, removed
   Node-callback `glob(pattern, opts, cb)` that `archiver`/`unzipper` rely on).
2. **`exceljs` cannot be upgraded.** `exceljs@4.4.0` is the latest; no `exceljs` version pins
   `glob@14`.
3. **A forced pnpm `override` of `glob@7.2.3 → >=14.0.6` would be an incompatible major upgrade**
   that risks breaking `archiver`/`unzipper` file matching inside `exceljs`, i.e. xlsx import/export.
   The task explicitly forbids risky overrides / incompatible major upgrades, and no compatible
   combination was found. Existing dependency versions are intentionally kept.

**Reachability in Meptor MIS.** No first-party code imports `glob` or `archiver`. `exceljs` is used to
(a) read uploaded `.xlsx` (input is a `Buffer`, not a filesystem `root`), and (b) write xlsx exports
in-memory (`Workbook.xlsx.write`; no `archiver` fs-glob from a user-named directory). No code passes
an attacker-influenced directory name containing `{`/`}` as `root`/`cwd`, and no `ignore` rule is
fed to `archiver`. In this app the vulnerable path appears **not exploitable**, but the advisory is
still reported by `pnpm audit --prod`.

**Validation.** xlsx import/export behaviour re-verified after review: full PostgreSQL + unit +
**full Playwright E2E** suites pass, including Excel/CSV import, income export, recruitment export,
and `bd-balances` xlsx reconciliation. No dependency versions were changed.

---

## Deferred-remediation recommendation

1. **Track.** Keep this entry; require `pnpm audit --prod` to be re-run in CI and accept the single
   moderate `glob` finding with this justification until upstream ships a compatible patch. Do not
   silently mark the audit clean.
2. **Preferred fix when available.** Upgrade `exceljs` to a release that drops/relocates the
   vulnerable `archiver`/`unzipper` `glob@7` dependency (or that pins `glob@>=14.0.6`), **or**
   upgrade `archiver`/`unzipper` within `exceljs` to versions using `glob@>=14.0.6`, then re-run
   `pnpm audit --prod`, `pnpm test`, `pnpm test:pg`, `pnpm test:e2e`, `pnpm build`.
3. **If upstream never patches `exceljs`:** apply a **vetted local patch** to `glob@7.2.3`
   `src/ignore.ts` mirroring upstream `14.0.6` (`magicalBraces: true` on `escape()` + `braceExpandMax`),
   verified by re-running xlsx import/export tests — **not** a blanket `glob@14` override. A pnpm
   override is acceptable only after proving `archiver`/`unzipper` compatibility.
4. **Reachability hardening (defense in depth, independent of upgrade).** Never pass
   user-controlled directory names containing `{`/`}` as `root`/`cwd`, and never derive `archiver`
   `ignore` patterns from untrusted input. Sandbox any extraction to a server-controlled temp root
   with a brace-free name. (Currently satisfied; no code change required.)
5. **Phase 9.** Independent security assessment should re-check `pnpm audit --prod`, the
   `glob`/`exceljs` reachability, and whether upstream has shipped `glob@>=14.0.6` for this chain.


## Phase 10 re-check
Re-ran pnpm audit --prod + OSV/Trivy review: GHSA-c6wh-w8c3-cv3g glob@7.2.3 moderate exceljs?archiver/unzipper?glob persists; patched glob>=14.0.6 but no safe compatible exceljs pin; **not forcing breaking override**; accepted. No new Critical/High. minimatch dev-only. Razorpay deferred separately.
