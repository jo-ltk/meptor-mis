/** Sign-in and password e-mails must end with a message when the server never answers or the connection drops. */
import { afterEach, describe, expect, it, vi } from "vitest"

const email = vi.hoisted(() => vi.fn())
const reset = vi.hoisted(() => vi.fn())
vi.mock("@/lib/auth-client", () => ({ authClient: { signIn: { email, social: vi.fn() }, requestPasswordReset: reset } }))

import { authAnswer, signIn } from "@/lib/auth-adapter"

const who = { email: "a@example.com", password: "secret-password", remember: true, next: "/dashboard" }
afterEach(() => vi.useRealTimers())

describe("auth requests without an answer", () => {
  it("stops waiting after 15 seconds", async () => {
    vi.useFakeTimers()
    email.mockReturnValue(new Promise(() => {}))
    const result = signIn(who)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(await result).toEqual({ ok: false, message: "The server could not be reached. Check your connection and try again." })
  })

  it("turns a dropped connection into a message and passes real answers on", async () => {
    email.mockRejectedValue(new TypeError("Failed to fetch"))
    expect((await signIn(who)).message).toContain("could not be reached")
    email.mockResolvedValue({ data: { user: {} }, error: null })
    expect(await signIn(who)).toEqual({ ok: true })
    expect(await authAnswer(Promise.resolve({ data: 1, error: null }))).toEqual({ data: 1, error: null })
  })
})
