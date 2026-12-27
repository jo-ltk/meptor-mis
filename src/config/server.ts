/**
 * The only door to the server's environment variables. Other code imports `serverEnv` and never reads process.env itself (ESLint checks it;
 * the few exceptions are named in eslint.config.mjs). "server-only" makes the build fail when browser code imports this file.
 *
 * A new variable: add its name here, then a line in .env.example and docs/PRODUCTION_ENVIRONMENT_VARIABLES.md.
 */
import "server-only"
import type { ServerEnvName } from "./names"

export type ServerEnv = Readonly<Partial<Record<ServerEnvName, string>>>

/** Read when it is used, not copied: tests and an edited .env.local change it while the process runs. A name that is not listed does not compile. */
export const serverEnv = process.env as ServerEnv

/** The whole environment, only for starting another program (pg_dump, tar). */
export const childProcessEnv = (extra: Record<string, string | undefined> = {}) => ({ ...process.env, ...extra })

/**
 * The one public address of this deployment, without a slash at the end: sign-in, reset links and invitation links all use it. Never taken
 * from the request, because a visitor can send any Host header and the link would then lead to their site.
 */
export function appUrl(env: ServerEnv = serverEnv): string {
  for (const value of [env.BETTER_AUTH_URL, env.NEXT_PUBLIC_APP_URL])
    if (value && URL.canParse(value) && /^https?:/.test(value)) return new URL(value).origin
  return "http://localhost:3000"
}
