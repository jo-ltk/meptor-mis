/**
 * Runs the reads one after another and returns their results in order: Promise.all for queries that share one transaction.
 *
 * A transaction is one connection. Issuing its queries together does not make them faster, and through the transaction pooler a query
 * sent behind another can lose its reply, which is what crashed the Vacancies page now and then. Never use Promise.all on one DbOrTx.
 */
export async function inTurn<T extends readonly (() => unknown)[]>(...reads: T): Promise<{ -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }> {
  const out: unknown[] = []
  for (const read of reads) out.push(await read())
  return out as { -readonly [K in keyof T]: Awaited<ReturnType<T[K]>> }
}
