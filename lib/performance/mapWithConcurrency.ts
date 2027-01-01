// Bounded-concurrency map used by platform-admin overview pages whose per-item
// work fans out into multiple database queries. Protects the connection pool
// from unbounded Promise.all fan-outs while preserving result order.
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T) => R | PromiseLike<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0

  async function worker(): Promise<void> {
    while (nextIndex < items.length) {
      const index = nextIndex
      nextIndex += 1
      results[index] = await mapper(items[index])
    }
  }

  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(6, Math.floor(concurrency) || 1, items.length)) }, () => worker())
  )
  return results
}

/** Keep per-row failures visible without starting every query at once. */
export function mapSettledWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T) => R | PromiseLike<R>,
): Promise<PromiseSettledResult<R>[]> {
  return mapWithConcurrency(items, concurrency, async (item): Promise<PromiseSettledResult<R>> => {
    try {
      return { status: 'fulfilled', value: await mapper(item) }
    } catch (reason) {
      return { status: 'rejected', reason }
    }
  })
}

/** Start each query only after a worker becomes available. Preserve tuple positions. */
export function readInOrder<const Jobs extends readonly (() => PromiseLike<unknown>)[]>(
  jobs: Jobs,
): Promise<{ -readonly [K in keyof Jobs]: Awaited<ReturnType<Jobs[K]>> }> {
  return mapWithConcurrency(jobs, 6, run => run()) as Promise<{
    -readonly [K in keyof Jobs]: Awaited<ReturnType<Jobs[K]>>
  }>
}
