/** The central environment config: who may read the environment, what stops a start, and which address links use. */
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { afterEach, describe, expect, it, vi } from "vitest"
import { checkEnv, envProblems, isLiveDeployment } from "@/config/check"
import { SERVER_ENV_NAMES } from "@/config/names"
import { appUrl, serverEnv } from "@/config/server"

const LIVE = {
  VERCEL: "1",
  VERCEL_ENV: "production",
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://meptor_app.ref:pw-one@pool.supabase.test:6543/postgres",
  AUTH_DATABASE_URL: "postgresql://meptor_auth.ref:pw-two@pool.supabase.test:6543/postgres",
  DATABASE_IDENTITY_HMAC_KEY: "ab".repeat(32),
  BETTER_AUTH_SECRET: "a-long-secret-for-this-test-only-0123456789",
  BETTER_AUTH_URL: "https://mis.company.test",
}
const stops = (env: Record<string, string | undefined>) => envProblems(env).stop.map((p) => p.name)

describe("start-up check", () => {
  it("lets a complete live setup start", () => expect(stops(LIVE)).toEqual([]))

  it.each(["DATABASE_URL", "AUTH_DATABASE_URL", "DATABASE_IDENTITY_HMAC_KEY", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL"])("stops the live site without %s", (name) => {
    expect(stops({ ...LIVE, [name]: undefined })).toEqual([name])
    expect(stops({ ...LIVE, [name]: " " })).toContain(name)
  })

  it("stops the live site on localhost, a test database or test switches", () => {
    expect(stops({ ...LIVE, BETTER_AUTH_URL: "https://localhost:3000" })).toEqual(["BETTER_AUTH_URL"])
    expect(stops({ ...LIVE, BETTER_AUTH_URL: "mis.company.test" })).toContain("BETTER_AUTH_URL")
    expect(stops({ ...LIVE, DATABASE_URL: "pglite:./.data/pglite" })).toEqual(["DATABASE_URL"])
    expect(stops({ ...LIVE, MIS_ENVIRONMENT: "e2e", E2E_ALLOW_HTTP_CREATE_USER: "1" })).toEqual(["MIS_ENVIRONMENT", "E2E_ALLOW_HTTP_CREATE_USER"])
  })

  it("stops a test run that would reach a database on the internet", () => {
    const local = { MIS_ENVIRONMENT: "e2e", DATABASE_URL: "pglite:./.data/pglite-e2e" }
    expect(stops(local)).toEqual([])
    expect(stops({ ...local, AUTH_DATABASE_URL: LIVE.AUTH_DATABASE_URL })).toEqual(["AUTH_DATABASE_URL"])
    expect(stops({ ...local, MIS_ENVIRONMENT: "demo", AUTH_DATABASE_URL: LIVE.AUTH_DATABASE_URL })).toEqual(["AUTH_DATABASE_URL"])
    expect(stops({ ...local, MIS_ENVIRONMENT: "pg", DATABASE_URL: "postgresql://meptor_app:x@127.0.0.1:5432/meptor_mis_test" })).toEqual([])
  })

  it("only treats the real site as live", () => {
    expect(isLiveDeployment(LIVE)).toBe(true)
    expect(isLiveDeployment({ ...LIVE, VERCEL_ENV: "preview" })).toBe(false)
    expect(isLiveDeployment({ NODE_ENV: "production", BETTER_AUTH_URL: "http://localhost:3000" })).toBe(false)
    expect(isLiveDeployment({ NODE_ENV: "production", BETTER_AUTH_URL: "https://mis.company.test" })).toBe(true)
  })

  it("names the variable and never shows its value", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const secret = "do-not-print-me"
    let message = ""
    try {
      checkEnv({ ...LIVE, DATABASE_URL: `pglite:${secret}`, BETTER_AUTH_URL: secret, SUPABASE_URL: secret, SUPABASE_SERVICE_ROLE_KEY: secret })
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).toContain("BETTER_AUTH_URL")
    const printed = message + warn.mock.calls.flat().join(" ")
    expect(printed).toContain("SUPABASE_URL")
    expect(printed).not.toContain(secret)
    warn.mockRestore()
  })
})

describe("the app's own address", () => {
  afterEach(() => void vi.unstubAllEnvs())
  it("comes from the settings, without a path or a slash at the end", () => {
    expect(appUrl({ BETTER_AUTH_URL: "https://mis.company.test/" })).toBe("https://mis.company.test")
    expect(appUrl({ NEXT_PUBLIC_APP_URL: "https://mis.company.test/x" })).toBe("https://mis.company.test")
    expect(appUrl({ BETTER_AUTH_URL: "javascript:alert(1)" })).toBe("http://localhost:3000")
  })
  it("is what invitation links use, never the address the request claims to be for", () => {
    for (const f of ["invitations/route.ts", "invitations/[invitationId]/resend/route.ts"]) {
      const source = readFileSync(`src/app/api/organisations/current/${f}`, "utf8")
      expect(source).toContain("${appUrl()}/dashboard/invitations/accept")
      expect(source).not.toMatch(/nextUrl\.origin|get\("host"\)/)
    }
  })
  it("follows a setting that changes while the process runs", () => {
    vi.stubEnv("MAIL_FROM", "one@example.test")
    expect(serverEnv.MAIL_FROM).toBe("one@example.test")
  })
})

describe("who reads the environment", () => {
  it("is src/config, plus the files named in eslint.config.mjs", () => {
    const files = execFileSync("git", ["grep", "-l", "--untracked", "-F", "process.env", "--", "src"], { encoding: "utf8" }).trim().split("\n")
    expect(files.sort()).toEqual([
      "src/config/public.ts",
      "src/config/server.ts",
      "src/instrumentation.ts",
      "src/lib/billing/provider.ts",
      "src/lib/billing/razorpay-adapter.ts",
      "src/lib/billing/razorpay-keys.ts",
    ])
  })
  it("the server half cannot be imported by browser code", () => {
    expect(readFileSync("src/config/server.ts", "utf8")).toMatch(/^import "server-only"/m)
  })
  it("every name is explained in .env.example", () => {
    const example = readFileSync(".env.example", "utf8")
    expect(SERVER_ENV_NAMES.filter((n) => !new RegExp(`^#? ?${n}=`, "m").test(example))).toEqual([])
  })
})
