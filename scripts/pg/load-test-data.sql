-- Large, messy DUMMY data for a LOCAL test database. Never for production: it stops unless the server is this computer.
--   add (repeatable):  psql -h 127.0.0.1 -p <port> -U postgres -d <db> -v org=<organisation id> -f scripts/pg/load-test-data.sql
--   take away again:   the same command with  -v clean=1
-- Every row it adds has an id, reference or e-mail that starts with LT- / lt-, and only those rows are ever deleted.
\set ON_ERROR_STOP on
\if :{?clean} \else \set clean 0 \endif
SET client_min_messages = warning;
DO $$ BEGIN
  IF host(coalesce(inet_server_addr(), '127.0.0.1')) NOT IN ('127.0.0.1', '::1') THEN RAISE EXCEPTION 'Local test databases only.'; END IF;
END $$;
BEGIN;
SET LOCAL session_replication_role = replica; -- the archive guards want a signed-in user
DELETE FROM lead_stage_events WHERE lead_id IN (SELECT id FROM leads WHERE external_id LIKE 'LT-%');
DELETE FROM vacancies WHERE title LIKE 'LT-%';
DELETE FROM income_payments WHERE income_entry_id IN (SELECT id FROM income_entries WHERE external_id LIKE 'LT-%');
DELETE FROM income_entries WHERE external_id LIKE 'LT-%';
DELETE FROM leads WHERE external_id LIKE 'LT-%';
DELETE FROM organisation_members WHERE user_id LIKE 'lt-%';
DELETE FROM session WHERE user_id LIKE 'lt-%';
DELETE FROM account WHERE user_id LIKE 'lt-%';
DELETE FROM "user" WHERE id LIKE 'lt-%';
\if :clean
\else
-- One person per role; they share the password of the first account of the database.
INSERT INTO "user" (id, name, email, email_verified, role)
SELECT 'lt-' || r, 'LT ' || initcap(r), 'lt-' || r || '@example.test', true, r FROM unnest(ARRAY['manager','recruiter','employee','viewer']) r;
INSERT INTO account (id, account_id, provider_id, user_id, password)
SELECT u.id, u.id, 'credential', u.id, (SELECT password FROM account WHERE provider_id = 'credential' AND user_id NOT LIKE 'lt-%' ORDER BY created_at LIMIT 1)
FROM "user" u WHERE u.id LIKE 'lt-%';
INSERT INTO organisation_members (organisation_id, user_id, role, is_default) SELECT :'org', id, role, true FROM "user" WHERE id LIKE 'lt-%';

-- 26,000 candidates and 1,000 employers: other scripts, emoji, formulas, control characters, long texts, doubles, gaps, odd dates, archived.
INSERT INTO leads (organisation_id, lead_type, external_id, name, contact_person, phone, email, enquiry_date, source_id, platform, stage_id,
  job_role, location, assigned_to, next_follow_up_date, notes, archived_at, archive_reason, created_at)
SELECT :'org', t.kind, 'LT-' || upper(left(t.kind, 1)) || '-' || g,
  CASE g % 50 WHEN 0 THEN 'അനിൽ കുമാർ ' || g WHEN 1 THEN '=HYPERLINK("http://x.test","' || g || '")' WHEN 2 THEN '🙂 Priya ' || g
    WHEN 3 THEN 'O''Brien "Test" <b>&amp; ' || g WHEN 4 THEN repeat('Very long name ', 11) || g WHEN 5 THEN 'محمد علي ' || g
    WHEN 6 THEN 'Bell' || chr(7) || ' and' || chr(11) || ' tab' || chr(9) || g WHEN 7 THEN '''; DROP TABLE leads;-- ' || g ELSE 'LT Person ' || g END,
  CASE WHEN t.kind = 'employer' THEN 'Contact ' || g END,
  CASE WHEN g % 11 = 0 THEN NULL WHEN g % 97 = 0 THEN '9000000001' ELSE '8' || lpad(g::text, 9, '0') END,
  CASE WHEN g % 7 = 0 THEN NULL ELSE 'lt' || g || '@example.test' END,
  CASE WHEN g % 1000 = 0 THEN date '1995-01-01' WHEN g % 1001 = 0 THEN date '2031-12-31' ELSE current_date - (g % 700) END,
  (SELECT min(id) FROM lead_sources WHERE organisation_id = :'org'), (ARRAY['google','meta','other'])[1 + g % 3],
  (SELECT id FROM stage_definitions WHERE organisation_id = :'org' AND lead_type = t.kind ORDER BY sort_order OFFSET g % 12 LIMIT 1),
  (ARRAY['Nurse','Welder','Accountant','Sales executive'])[1 + g % 4], (ARRAY['Kochi','Thrissur','Dubai','Kozhikode'])[1 + g % 4],
  CASE WHEN g % 3 = 0 THEN 'LT Recruiter' END,
  CASE WHEN g % 5 = 0 THEN current_date + (g % 61) - 30 END,
  CASE WHEN g % 500 = 0 THEN repeat('Long note with ₹ and 🙂. ', 180) WHEN g % 4 = 0 THEN 'Called, wants a job near home' END,
  CASE WHEN g % 40 = 0 THEN now() END, CASE WHEN g % 40 = 0 THEN 'Double entry' END, now() - (g % 700) * interval '1 day'
FROM (VALUES ('candidate', 26000), ('employer', 1000)) t(kind, n), generate_series(1, t.n) g;
INSERT INTO lead_stage_events (organisation_id, lead_id, stage_id, event_source, event_date)
SELECT l.organisation_id, l.id, s.id, CASE WHEN s.rank = 1 THEN 'confirmed' ELSE 'observed' END, l.enquiry_date + (s.rank - 1) * 5
FROM leads l JOIN stage_definitions c ON c.id = l.stage_id JOIN stage_definitions s ON s.organisation_id = l.organisation_id AND s.lead_type = l.lead_type
  AND s.rank <= coalesce(c.rank, 1) WHERE l.external_id LIKE 'LT-%';
INSERT INTO vacancies (organisation_id, employer_lead_id, title, positions, location, status, requirements, opened_date)
SELECT :'org', l.id, 'LT-' || n || ' Staff nurse', 1 + n % 9, 'Kochi', CASE WHEN n % 5 = 0 THEN 'closed' ELSE 'open' END, 'Two years of work', current_date - (n % 300)
FROM (SELECT id, row_number() OVER (ORDER BY external_id)::int n FROM leads WHERE external_id LIKE 'LT-E-%') l, generate_series(1, 3);
-- Zero, negative, very large and very old amounts.
INSERT INTO income_entries (organisation_id, external_id, income_date, income_type, status, amount, currency, invoice_date, notes)
SELECT :'org', 'LT-I-' || g, CASE WHEN g % 9 = 0 THEN date '1996-04-01' ELSE current_date - g END, (ARRAY['candidate','employer','hr_service'])[1 + g % 3],
  (ARRAY['proposed','expected','invoiced','partly_paid','paid','cancelled'])[1 + g % 6],
  CASE g % 10 WHEN 0 THEN 0 WHEN 1 THEN -500.25 WHEN 2 THEN 99999999999.99 ELSE g * 100.5 END, (ARRAY['INR','AED','USD'])[1 + g % 3], current_date - g, '₹ ' || g
FROM generate_series(1, 600) g;
\endif
COMMIT;
ANALYZE;
SELECT (SELECT count(*) FROM leads WHERE lead_type = 'candidate' AND organisation_id = :'org') AS candidates,
  (SELECT count(*) FROM leads WHERE lead_type = 'employer' AND organisation_id = :'org') AS employers,
  (SELECT count(*) FROM vacancies WHERE organisation_id = :'org') AS vacancies, (SELECT count(*) FROM lead_stage_events WHERE organisation_id = :'org') AS stage_events,
  (SELECT count(*) FROM income_entries WHERE organisation_id = :'org') AS income;
