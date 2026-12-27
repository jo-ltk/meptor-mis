# Speed test

How to measure the app on your own computer, and the results of 27 December 2026. **These numbers are local. The live site has not been measured**: there the network and the database's distance come on top.

## Run it

1. Use a production build with a local test database, never the live site. `scripts/pg/load-test-data.sql` fills one with made-up records.
2. Start the server through `node scripts/with-env.mjs <profile> …`. Set `MIS_QUERY_LOG=1` to count database calls as well.
3. Close other heavy programs, then run:

```
SPEED_EMAIL=… SPEED_PASSWORD=… node scripts/speed-test.mjs pages   old=3400 new=3401
SPEED_EMAIL=… SPEED_PASSWORD=… node scripts/speed-test.mjs search  old=3400 new=3401
SPEED_EMAIL=… SPEED_PASSWORD=… node scripts/speed-test.mjs exports new=3401
SPEED_CHANGE_DB=postgres://…@127.0.0.1/… SPEED_EMAIL=… SPEED_PASSWORD=… node scripts/speed-test.mjs changed old=3400 new=3401
```

Give two builds to compare them: they take turns, so both see the same computer at the same moment. One build after the other proves nothing, because a warm laptop gets up to twice as slow. `changed` edits one candidate before every visit; it only accepts a database on this computer.

## Test data

One company with 67,000 recruitment records (60,263 candidates) and 227,000 history rows. Windows laptop, PostgreSQL 18, app and database on the same machine.

## Targets

| What                                   | Target       | Result                                   | Met                |
| -------------------------------------- | ------------ | ---------------------------------------- | ------------------ |
| Repeat visit, slowest 5% (p95)         | under 500 ms | 292–739 ms, see below                    | on 6 of 13 pages   |
| Candidate search, database part        | under 300 ms | 184–247 ms                               | yes                |
| Candidate search, whole page (p50)     | –            | 311–413 ms, was 497–615                  | –                  |
| First report after a change (p50)      | not 4–6 s    | 2.3–3.6 s, was 6.3–7.5                   | better, still slow |
| Excel export starts                    | under 1 s    | 0.2–0.3 s                                | yes                |
| Preview of a 10,000-row import         | toward 5 s   | 6.6–8.0 s                                | no                 |
| Dashboard, Lighthouse desktop          | 95+          | 87–96, old build 86–91 in the same turns | not every run      |
| Dashboard accessibility / layout shift | 100 / 0      | 100 / 0                                  | yes                |

The first report after a change was timed on a warm, slow laptop. In a quieter run it was 1.3–2.5 s.

## Pages, repeat visit

Quiet computer, 12 visits each, milliseconds. "Before" is `df64f49`.

| Page       | Before p50 / p95 | After p50 / p95 | Page size | Database calls |
| ---------- | ---------------- | --------------- | --------- | -------------- |
| Dashboard  | 350 / 529        | 351 / 712       | 321 KB    | 10             |
| Candidates | 297 / 526        | 278 / 456       | 571 KB    | 8              |
| Employers  | 251 / 440        | 231 / 375       | 627 KB    | 8              |
| Vacancies  | 310 / 544        | 306 / 496       | 361 KB    | 11             |
| Follow-ups | 500 / 566        | 473 / 620       | 953 KB    | 14             |
| BD home    | 212 / 351        | 205 / 292       | 242 KB    | 8              |
| Enquiries  | 229 / 588        | 241 / 323       | 451 KB    | 9              |
| Invoices   | 230 / 379        | 242 / 570       | 432 KB    | 8              |
| Payments   | 235 / 406        | 233 / 321       | 475 KB    | 11             |
| Income     | 514 / 677        | 447 / 739       | 421 KB    | 13             |
| Weekly     | 568 / 730        | 536 / 682       | 859 KB    | 12             |
| Monthly    | 497 / 735        | 492 / 529       | 349 KB    | 12             |
| Reports    | 340 / 472        | 330 / 515       | 299 KB    | 12             |

With 12 visits p95 is the slowest one, so differences there are mostly noise. Longest browser task on the dashboard: 93–166 ms.

A server that has just started needs 3–8 s for its first report page: it reads the whole history once.

## What is left, and why

- **Report pages** check on every visit that no record has changed. That counts about 300,000 rows and takes about 180 ms. A change counter kept by the database would remove it (needs a migration).
- **Import preview**: about 2.4 s writes the checked rows, 1 s compares them with the existing people, the rest is upload and drawing. No single slow step was found.
- **Search** has no text index on purpose. PostgreSQL does not use one below the company separation rules (RLS), because its text search functions are not marked as safe to run before them.
