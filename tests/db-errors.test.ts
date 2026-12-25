import { describe, expect, it } from "vitest"
import { classifyDbError, errorRef, newRequestId } from "@/lib/db-errors"
import { saveFailureMessage } from "@/lib/entry-rules"
import { entryDbErrorMessage } from "@/lib/entry-validation"
import { isTransientDbError, withTransientDbRetry } from "@/lib/db-retry"

const pg = (code: string) => Object.assign(new Error("db"), { cause: Object.assign(new Error("pg"), { code }) })

describe("db error classification", () => {
  it("maps pool, timeout, constraint and unknown codes", () => {
    expect(classifyDbError(pg("XX000"))).toMatchObject({ code: "DB_POOL_EXHAUSTED", transient: true })
    expect(classifyDbError(pg("53300")).code).toBe("DB_POOL_EXHAUSTED")
    expect(classifyDbError(Object.assign(new Error("x"), { code: "CONNECT_TIMEOUT" })).code).toBe("DB_POOL_EXHAUSTED")
    expect(classifyDbError(pg("57014"))).toMatchObject({ code: "DB_TIMEOUT", transient: false })
    expect(classifyDbError(pg("23505")).code).toBe("UNIQUE_VIOLATION")
    expect(classifyDbError(pg("23503")).code).toBe("FK_VIOLATION")
    expect(classifyDbError(pg("23514")).code).toBe("VALIDATION")
    expect(classifyDbError(new Error("boom"))).toMatchObject({ code: "UNKNOWN", transient: false })
  })

  it("ref suffix reaches the form message", () => {
    const ref = errorRef("DB_POOL_EXHAUSTED", "a1b2c3d4")
    expect(entryDbErrorMessage(pg("XX000"), ref)).toContain("(ref: DB_POOL_EXHAUSTED · a1b2c3d4)")
    expect(saveFailureMessage(new Error("x".repeat(400)), ref)).toContain("a1b2c3d4")
    expect(newRequestId()).toHaveLength(8)
  })

  it("retry only transient failures", async () => {
    let calls = 0
    await expect(
      withTransientDbRetry(async () => {
        calls++
        if (calls < 3) throw pg("XX000")
        return "ok"
      }, "test", [1, 1]),
    ).resolves.toBe("ok")
    expect(calls).toBe(3)
    calls = 0
    await expect(
      withTransientDbRetry(async () => {
        calls++
        throw pg("23505")
      }, "test", [1, 1]),
    ).rejects.toBeTruthy()
    expect(calls).toBe(1)
    expect(isTransientDbError(pg("23505"))).toBe(false)
  })
})
