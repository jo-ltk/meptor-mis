/**
 * The database driver, against a stand-in server that drops the connection in the middle of a transaction (patches/postgres@3.4.9.patch).
 * Without the patch the next statement is written to a socket that no longer exists, which ends the whole server instance.
 */
import net from "node:net"
import postgres from "postgres"
import { afterEach, describe, expect, it } from "vitest"

function message(type: string, body: Buffer = Buffer.alloc(0)) {
  const head = Buffer.alloc(5)
  head.write(type)
  head.writeInt32BE(body.length + 4, 1)
  return Buffer.concat([head, body])
}
const ready = (state: "I" | "T") => message("Z", Buffer.from(state))
const complete = (tag: string) =>
  Buffer.concat([message("1"), message("2"), message("n"), message("C", Buffer.from(`${tag}\0`)), ready("T")])

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const cleanUp: (() => unknown)[] = []
afterEach(async () => {
  for (const close of cleanUp.splice(0).reverse()) await close()
})

/** Answers the sign-in and the first statement of a connection; later ones are recorded and left unanswered. */
async function standIn() {
  const sockets: net.Socket[] = []
  const received: string[] = []
  const server = net.createServer((socket) => {
    sockets.push(socket)
    let turn = 0
    socket.on("error", () => {})
    socket.on("data", (data) => {
      received.push(data.toString("latin1"))
      if (turn === 0) socket.write(Buffer.concat([message("R", Buffer.alloc(4)), ready("I")]))
      else if (turn === 1) socket.write(complete("BEGIN"))
      turn++
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const port = (server.address() as net.AddressInfo).port
  const sql = postgres({ host: "127.0.0.1", port, user: "u", database: "d", max: 1, fetch_types: false, prepare: false })
  cleanUp.push(
    () => new Promise((resolve) => server.close(resolve)),
    () => sockets.forEach((s) => s.destroy()),
    () => sql.end({ timeout: 0 }),
  )
  return { sql, received, drop: () => sockets.at(-1)!.destroy() }
}

const outcome = (query: PromiseLike<unknown>) =>
  Promise.race([
    Promise.resolve(query).then(
      () => "ran",
      (e: { code?: string }) => `rejected ${e.code}`,
    ),
    wait(1_000).then(() => "never answered"),
  ])

describe("a connection that closes in the middle of a transaction", () => {
  it("rejects the transaction's next statement instead of crashing", async () => {
    const { sql, drop } = await standIn()
    const late = Promise.withResolvers<string>()
    await expect(
      sql.begin(async (tx) => {
        drop()
        await wait(100)
        late.resolve(await outcome(tx.unsafe("select 'late'")))
      }),
    ).rejects.toMatchObject({ code: "CONNECTION_CLOSED" })
    expect(await late.promise).toBe("rejected CONNECTION_CLOSED")
  })

  it("does not run that statement on the connection that replaced it, outside the transaction", async () => {
    const { sql, received, drop } = await standIn()
    const late = Promise.withResolvers<string>()
    await expect(
      sql.begin(async (tx) => {
        drop()
        await wait(100)
        // Other work opens the connection again before this transaction's code carries on.
        sql.unsafe("select 'other'").then(undefined, () => {})
        await wait(200)
        late.resolve(await outcome(tx.unsafe("select 'late'")))
      }),
    ).rejects.toMatchObject({ code: "CONNECTION_CLOSED" })
    expect(await late.promise).toBe("rejected CONNECTION_CLOSED")
    expect(received.join("")).not.toContain("select 'late'")
  })
})
