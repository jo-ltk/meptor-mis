import "server-only"

/** Ask every model at once: the first valid answer wins and the others are stopped. Fails with the first real reason when none answers. */
export async function raceModels<T>(
  models: string[],
  ask: (model: string, signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  const controllers = models.map(() => new AbortController())
  const stopAll = () => controllers.forEach((c) => c.abort())
  signal?.addEventListener("abort", stopAll, { once: true })
  try {
    return await Promise.any(models.map((model, i) => ask(model, controllers[i].signal)))
  } catch (e) {
    throw (e as { errors?: unknown[] })?.errors?.find((x) => x && !(x instanceof DOMException)) ?? e
  } finally {
    signal?.removeEventListener("abort", stopAll)
    stopAll()
  }
}
