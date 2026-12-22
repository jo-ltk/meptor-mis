-- One-time repair of names that were stored twice by an old edit bug: "QA-HARK Candidate 1A-HARK Candidate 1 (Edited)" becomes
-- "QA-HARK Candidate 1 (Edited)". Only QA test names can match: the name must start with "QA-HARK ", be followed by "A-HARK " or
-- "QA-HARK " and then repeat exactly the same text. Either half may end in one bracketed note such as "(Edited)" or "(Edited again)"; the
-- second half is the later one, so its note is kept. Everything else, real names included, is left alone. Running it again changes nothing.
UPDATE "leads"
SET "name" = regexp_replace("name", '^QA-HARK (.+)( \([^()]*\))?Q?A-HARK \1( \([^()]*\))?$', 'QA-HARK \1\3'), "updated_at" = now()
WHERE "name" ~ '^QA-HARK (.+)( \([^()]*\))?Q?A-HARK \1( \([^()]*\))?$';
