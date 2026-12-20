import { describe, expect, it, vi } from "vitest"
import { isTransientDbError, withTransientDbRetry } from "@/lib/db-retry"

const err = (code: string) => Object.assign(new Error(code), { code })

describe("isTransientDbError", () => {
  it("matches pool exhaustion and connection failures, incl. nested cause", () => {
    for (const code of ["XX000", "53300", "08006", "57P01", "40001", "40P01", "55P03", "CONNECTION_CLOSED", "ECONNRESET"])
      expect(isTransientDbError(err(code)), code).toBe(true)
    expect(isTransientDbError(Object.assign(new Error("wrap"), { cause: err("XX000") }))).toBe(true)
  })
  it("never retries constraint/permission/timeout errors", () => {
    for (const code of ["23505", "42501", "23503", "57014", "42P01"]) expect(isTransientDbError(err(code)), code).toBe(false)
    expect(isTransientDbError(new Error("plain"))).toBe(false)
  })
})

describe("withTransientDbRetry", () => {
  it("retries transient failures with backoff then succeeds", async () => {
    const run = vi.fn().mockRejectedValueOnce(err("XX000")).mockRejectedValueOnce(err("53300")).mockResolvedValue("saved")
    await expect(withTransientDbRetry(run, "candidate", [1, 1, 1])).resolves.toBe("saved")
    expect(run).toHaveBeenCalledTimes(3)
  })
  it("gives up after the last attempt and rethrows the busy error", async () => {
    const run = vi.fn().mockRejectedValue(err("XX000"))
    await expect(withTransientDbRetry(run, "candidate", [1, 1])).rejects.toMatchObject({ code: "XX000" })
    expect(run).toHaveBeenCalledTimes(3)
  })
  it("does not retry non-transient errors", async () => {
    const run = vi.fn().mockRejectedValue(err("23505"))
    await expect(withTransientDbRetry(run, "candidate", [1, 1, 1])).rejects.toMatchObject({ code: "23505" })
    expect(run).toHaveBeenCalledTimes(1)
  })
})
