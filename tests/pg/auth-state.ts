import { USERS } from "./seed"

/** The "verified Better Auth session" for the server-action tests. Only tests/pg/suite.pg.test.ts mocks the session with it. */
export const auth: { user: { id: string; name: string; email: string; role: string } | null } = { user: null }

export function act(who: keyof typeof USERS | null) {
  auth.user = who ? { id: USERS[who].id, name: who, email: `${USERS[who].id}@example.com`, role: USERS[who].role } : null
}
