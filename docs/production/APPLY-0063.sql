-- =====================================================================================================
-- Meptor MIS - APPLY migration 0063 only (repair the doubled QA-HARK test names)
-- =====================================================================================================
-- WHY: an old edit bug stored some QA names twice, e.g. "QA-HARK Candidate 1A-HARK Candidate 1 (Edited)".
-- HOW: take or confirm a backup, then paste this whole file into Supabase > SQL Editor > Run (as "postgres").
-- SAFE TO RE-RUN: a repaired name no longer matches. Only names that start with "QA-HARK " and then repeat the same text can
-- match, so real records are not touched. It changes "name" and "updated_at" of those leads, nothing else, and adds or drops nothing.
-- It records 0063 in drizzle.__drizzle_migrations, so a later `pnpm db:migrate` does not apply it again. That migrator skips every
-- migration older than the newest recorded one: apply any pending earlier migration (APPLY-0062.sql) first.
-- AFTER RUNNING: the final SELECT must show doubled_names_left = 0 and recorded = 1.
--
-- TO LOOK FIRST (changes nothing), run only this:
--   SELECT id, name, archived_at FROM public.leads WHERE name ~ '^QA-HARK (.+)( \([^()]*\))?Q?A-HARK \1( \([^()]*\))?$' ORDER BY name;
-- =====================================================================================================

BEGIN;

-- One-time repair of names that were stored twice by an old edit bug: "QA-HARK Candidate 1A-HARK Candidate 1 (Edited)" becomes
-- "QA-HARK Candidate 1 (Edited)". Only QA test names can match: the name must start with "QA-HARK ", be followed by "A-HARK " or
-- "QA-HARK " and then repeat exactly the same text. Either half may end in one bracketed note such as "(Edited)" or "(Edited again)"; the
-- second half is the later one, so its note is kept. Everything else, real names included, is left alone. Running it again changes nothing.
UPDATE "leads"
SET "name" = regexp_replace("name", '^QA-HARK (.+)( \([^()]*\))?Q?A-HARK \1( \([^()]*\))?$', 'QA-HARK \1\3'), "updated_at" = now()
WHERE "name" ~ '^QA-HARK (.+)( \([^()]*\))?Q?A-HARK \1( \([^()]*\))?$';

DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    INSERT INTO drizzle.__drizzle_migrations (hash, created_at) SELECT '8c01a33b3636723128be77ece5b62d8f7b9c97bb23f59e06730e6dec6ef16ae7', 1798000000003 WHERE NOT EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE hash = '8c01a33b3636723128be77ece5b62d8f7b9c97bb23f59e06730e6dec6ef16ae7');
  END IF;
END $$;

COMMIT;

SELECT
  (SELECT count(*) FROM public.leads WHERE name ~ '^QA-HARK (.+)( \([^()]*\))?Q?A-HARK \1( \([^()]*\))?$') AS doubled_names_left,
  (SELECT count(*) FROM drizzle.__drizzle_migrations WHERE hash = '8c01a33b3636723128be77ece5b62d8f7b9c97bb23f59e06730e6dec6ef16ae7') AS recorded;
