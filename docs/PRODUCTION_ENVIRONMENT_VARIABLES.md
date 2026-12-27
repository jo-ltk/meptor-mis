# Environment variables on Vercel

A checklist for the owner. Names only: a real value never goes in this file, in chat or in a screenshot.
Vercel > Project > Settings > Environment Variables. A change works only after a new deployment.

- **Server** = only our server sees it. **Public** = every visitor can read it.
- **Prod / Preview** = where to tick it. Preview must use its own test database, never the live one.
- The build stops when a line marked **stops the build** is missing or wrong for Production. The running site stays up.
- `pnpm env:check <file>` checks a file before you copy it to Vercel. It prints names, not values.

## Needed

| Name | Kind | Where | Without it |
| --- | --- | --- | --- |
| `DATABASE_URL` | Server | Prod, Preview | No data. **Stops the build.** Role `meptor_app`, port 6543 |
| `AUTH_DATABASE_URL` | Server | Prod, Preview | Nobody can sign in. **Stops the build.** Role `meptor_auth`, port 6543 |
| `DATABASE_IDENTITY_HMAC_KEY` | Server | Prod, Preview | Every list is empty. **Stops the build.** Never change it alone: the database has the same key |
| `BETTER_AUTH_SECRET` | Server | Prod, Preview | Nobody can sign in. **Stops the build.** Changing it signs everyone out |
| `BETTER_AUTH_URL` | Server | Prod, Preview | Sign-in, reset links and invitation links. **Stops the build**, also when it is localhost |
| `STORAGE_DRIVER` | Server | Prod, Preview | Must be `supabase`. Uploaded files are lost otherwise |
| `SUPABASE_URL` | Server | Prod, Preview | Uploads and file downloads fail |
| `SUPABASE_SERVICE_ROLE_KEY` | Server | Prod, Preview | Uploads and file downloads fail. Opens all files, so keep it secret |
| `INTEGRATIONS_ENCRYPTION_KEY` | Server | Prod, Preview | Integration keys cannot be saved or read |
| `PLATFORM_ADMIN_EMAILS` | Server | Prod | Nobody can open the platform pages |
| `RESEND_API_KEY` | Server | Prod | No e-mail: password resets and invitations do not arrive |
| `MAIL_FROM` | Server | Prod | Same. Must be an address on the domain verified in Resend |

## Optional

| Name | Kind | Where | Without it |
| --- | --- | --- | --- |
| `DATABASE_IDENTITY_KEY_ID` | Server | Prod, Preview | `v1` is used |
| `NEXT_PUBLIC_APP_URL` | Public | Prod, Preview | `BETTER_AUTH_URL` is used. When set, give it the same address |
| `WEBHOOK_DATABASE_URL` | Server | Prod | Incoming provider messages are refused |
| `SUPABASE_STORAGE_BUCKET` | Server | Prod, Preview | The default bucket name is used |
| `DEMO_REQUEST_TO_EMAIL`, `DEMO_REQUEST_FROM_EMAIL` | Server | Prod | Demo and contact requests are saved but not e-mailed |
| `DEMO_SIGNUP` | Server | Prod | Public sign-up is **open**. Set `off` to close it |
| `OPENROUTER_API_KEY` | Server | Prod | The assistant answers from our own data only |
| `OPENROUTER_MODEL`, `OPENROUTER_FALLBACK_MODELS`, `OPENROUTER_IMPORT_MODEL`, `OPENROUTER_VISION_MODEL`, `OPENROUTER_CV_MODEL` | Server | Prod | The models named in the code are used |
| `GROQ_API_KEY` | Server | Prod | Voice typing uses OpenRouter when that has a key, otherwise it is off |
| `AI_ASSISTANT_ENABLED` | Server | Prod | Each organisation decides. `off` turns it off for all |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Server | Prod | No Google sign-in; passwords still work |
| `NEXT_PUBLIC_GOOGLE_SIGNIN` | Public | Prod | The Google button is hidden |
| `NEXT_PUBLIC_SENTRY_DSN` | Public | Prod, Preview | Errors go to the default Meptor project. Empty = no error reports |
| `LICENCE_PUBLIC_KEY`, `LICENCE_SUPPORT_EMAIL`, `LICENCE_ENFORCEMENT` | Server | Prod | Licence keys cannot be checked, no support address, no limits |
| `TWO_FACTOR_LOGIN_CHALLENGE`, `ORG_ADMIN_2FA_ENFORCEMENT` | Server | Prod | No authenticator code is asked |
| `MEPTOR_ENV` | Server | Prod, Preview | Treated as not staging |
| `MEPTOR_CLIENT_PROFILE` | Server | Only the recruitment client's own project | The full application |

Pool sizes, time limits and the other tuning names are in `.env.example`. Leave them out unless there is a reason.

## Must not be on Vercel

- `DATABASE_MIGRATION_URL`, `AUTO_MIGRATE`, `SETUP_TOKEN`
- `MIS_ENVIRONMENT` and `E2E_ALLOW_HTTP_CREATE_USER` (these **stop the build**), `AUTH_SIGNIN_RATE_LIMIT_MAX`, `MIS_ALLOW_UNSAFE_DB_ROLE`
- Anything that starts with `TEST_`, `DEMO_DATABASE`, `E2E_`, `BACKUP_` or `LOCAL_BACKUP`
- A name that starts with `NEXT_PUBLIC_` and holds a secret

Payment names are not in this list. They are in `docs/PAYMENTS.md`.
