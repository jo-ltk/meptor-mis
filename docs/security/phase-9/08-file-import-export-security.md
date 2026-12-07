# Phase 9.8 — File Upload, Import & Export Security (Excel/CSV)

**Only harmless disposable files. No malware. No harmful archives. No production.** 
**Components:** `PUT /api/storage/upload`, `GET /api/storage/local`, `GET /api/imports/[id]/file`, `GET /api/imports/[id]/rejected`, imports server actions (`app/(app)/imports/actions.ts`,`leads-actions`,`candidate-actions`), `src/lib/imports/*`, `src/lib/storage.ts`, `src/lib/export.ts`, `src/lib/reporting/exports.ts`, `GET /api/exports/[report]`, invoice PDF, `GET /api/template`. 
**Storage:** local + Supabase Storage; org-prefixed keys; `verifyUploadToken`; signed; private bucket; server-only `SUPABASE_SERVICE_ROLE_KEY`. 

## Upload security (`/api/storage/upload`, `imports/parse`, `checkDeclaredMime`, `detectKind`)
- **Auth:** `requirePermission('imports:manage')` + `withActiveOrganisationContext`. **Signed `verifyUploadToken(key,user.id,expiresAt,token)`.** 
- **MIME validation:** `checkDeclaredMime` per-extension allowlist (xlsx/csv; `application/octet-stream`,`application/zip`,`''` for xlsx; csv `text/csv`,`text/plain`,`application/csv`,`application/vnd.ms-excel`,`application/octet-stream`,`''`); **415** reject. `detectKind`. 
- **Extension validation:** only `.xlsx`, `.csv`, `.txt`; **reject `.xls`,`.xlsm`,`.xlsb`,`.xltm`** (macros/legacy); reject PK-ZIP renamed `.csv`; reject NUL/binary `.csv`; reject `.xlsx` without `PK` ZIP signature. 
- **File-size restrictions:** `content-length` check + streamed `total>maxBytes`→413 + cancel; `maxUploadMb` from settings (org, `withActiveOrganisationContext`); empty→400. `bodySizeLimit`. 
- **Filename sanitization:** storage key sanitised + org-prefix + no `..`/traversal; `sheetName` sanitise; `fileResponse` `filename.replace(/[^\w.\- ()]/g,'_')`; `safeCell`. 
- **Storage permissions:** private; org-prefixed; local path-join + reject `..`; Supabase signed; `SUPABASE_SERVICE_ROLE_KEY` server-only. 
- **Temporary file cleanup:** server **buffers in memory** (`Uint8Array`), **no temp file written**; `reader.cancel()`; local-backup `fs.mkdtemp`+`finally fs.rm(recursive,force)`; `pack` tmp `finally rm`. Nothing left on success/failure. 
- **Malformed spreadsheet handling:** `parseXlsx` try→`FileRejectedError`; `parseCsv` try→`FileRejectedError`; `res.errors`+no data→reject; `sheetFromMatrix`; skip hidden sheets; `ws.state!=='visible'`. 
- **CSV parser validation:** `Papa` `skipEmptyLines:false`,`dynamicTyping:false`; BOM strip; UTF-8→windows-1252 fallback; `decodeText`; no formula eval. 
- **XLSX parsing:** `exceljs`; `cellToPlain` no formula eval (cached result only; formula error→null); richText/hyperlink safe; no macros; no `.xlsm`. 
- **ZIP archive handling:** XLSX ZIP-signature checked; **no ZIP extraction by app**; no ZIP-slip; `unzipper`/`archiver` (exceljs) not fed user paths; no executable in archive; `exceljs` only reads worksheets; hidden skip. (Glob GHSA-c6wh-w8c3-cv3g deferred, not exploitable here `03`.) 
- **Formula interpretation:** **never evaluated on import.** 
- **Cross-organisation import attempts:** `withActiveOrganisationContext(user.id, membership.organisationId)`; org assigned server-side; `organisation_id=app_current_org_id` `WITH CHECK`; imports rows org-scoped; can't target org B; `ImportError`. 
- **Unauthorized exports:** `reports:export` + member + org-scoped RLS; no other-org; `no-store`. 

## Spreadsheet export safety (`safeCell`, `toCsv`, `toXlsx`, `fileResponse`)
- **Formula-like values in exported CSV neutralized:** `safeCell` prefixes `'` for strings starting `=`,`+`,`-`,`@`,`\t`,`\r`. Applies to titles/notes/header cells + every data cell; CSV + XLSX. **No CSV/Excel formula injection.** 
- `content-type` correct; `attachment`; safe filename; `cache-control: private, no-store`; `x-content-type-options:nosniff`. **No data leakage through exports** (org-scoped, `reports:export`, no secrets). 
- `\uFEFF` BOM for CSV. 

## Tests executed + app suite
`tests/upload-validation`, `tests/validate-parse`, `tests/client-import.integration`, `tests/import.integration`, `tests/local-storage-routes`, `tests/storage-routes`, `e2e` import + viewer-denied + `tests/pg` import RLS; `tests/export`, `safeCell`. (`pnpm test` 379, `pnpm test:pg` 188.) 
**Confirmed:** no upload/import/export vulnerability. **Caveat (dependency, `03`):** `exceljs→glob@7.2.3` GHSA-c6wh-w8c3-cv3g deferred; not exploitable in Meptor usage. **Note:** `P9-DB-001` billing not file. 
## Not tested
No malware/ZIP-bomb payloads (forbidden); no production storage. 
