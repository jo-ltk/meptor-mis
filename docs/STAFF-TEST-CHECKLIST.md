# Staff Test Checklist — Meptor MIS

Use this before go-live and after every big release. Test like a staff member,
on the real deployment (or staging that matches it), with real-shaped data.
Fix every failure before adding new features.

**Done when:** one full week of real staff work runs on the app without
falling back to Excel.

## Login and people

- [ ] Staff login works (email + password)
- [ ] Forgot password: email actually arrives, reset link works
- [ ] Admin/owner has two-step verification (2FA) enabled
- [ ] Invite a new staff member; they can join and login
- [ ] Employee sees only what they should; viewer cannot edit anything
- [ ] Ex-staff account disabled the same day they leave

## Daily recruitment work

- [ ] Add candidate, employer and HR lead; edit each; search finds them
- [ ] Follow-up created, appears on the right day, can be completed
- [ ] Archive a lead; it disappears from active lists but history remains
- [ ] Excel import with a real Meptor file: good rows save, duplicate rows
      are caught, bad rows show a clear error report (nothing silently lost)
- [ ] File upload (resume/logo) saves and downloads back; another
      organisation cannot open it

## Reports (numbers must be right)

- [ ] Weekly MIS totals checked against a manual Excel calculation
- [ ] Monthly MIS totals checked the same way
- [ ] Income and targets: entry saves, totals match
- [ ] Google/Meta ad spend entry shows correctly in reports

## Business Development money flow

- [ ] Enquiry → quotation → work order → invoice (PDF looks correct)
- [ ] Part payment, then full payment; company balance updates correctly
- [ ] GST amounts and rounding checked on one invoice by hand
- [ ] Overdue invoice shows as overdue

## Safety checks

- [ ] Demo/test organisation data never mixes with real company data
- [ ] AI assistant is OFF unless an owner/admin deliberately enabled it in
      Settings → AI assistant (organisation switch; `AI_ASSISTANT_ENABLED=off`
      in the deployment env overrides it as a kill switch)
- [ ] Public demo sign-up state is as intended: ON by default during testing
      (own isolated demo org per sign-up, TEST DEMO banner, no Meptor data);
      after testing, `DEMO_SIGNUP=off` in Vercel env + redeploy closes it
- [ ] Yesterday's backup exists and a restore was tested (see
      OPERATIONS-RHYTHM.md)

## Phones and speed

- [ ] Staff phone: login, dashboard, add lead, follow-ups all usable
- [ ] Report pages load acceptably with current data volume
- [ ] No page shows an error screen during the full checklist

## Record

| Date | Tester | Build/commit | Result | Failures found |
| ---- | ------ | ------------ | ------ | -------------- |
|      |        |              |        |                |
