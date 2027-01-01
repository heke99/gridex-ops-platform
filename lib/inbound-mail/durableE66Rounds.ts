type Scope = { companyId: string; mailboxId: string }

/** No new round starts after this. The replies of the last round still have to be queued before the run ends at 300 s. */
export const E66_ROUNDS_BUDGET_MS = 200_000
/** The first round may go on this much longer. Nothing starts after that, because a save may take 45 s. */
export const E66_FIRST_ROUND_EXTRA_MS = 20_000

/**
 * Every company with waiting files gets one file per round, and the rounds go
 * on until nothing is left or the time is up. A company that failed or had
 * nothing to do is left to the next run, so it never uses up the others' time.
 * `run` tells whether the company got anything done.
 */
export async function runE66Rounds<S extends Scope>(input: {
  first: S[]
  next: () => Promise<S[]>
  run: (scope: S) => Promise<{ worked: boolean; errors: string[] }>
  queueReplies: () => Promise<void>
  until: number
  concurrency: number
}): Promise<{ rounds: number; errors: string[] }> {
  const errors: string[] = []
  const done = new Set<string>()
  const key = (scope: Scope) => `${scope.companyId}:${scope.mailboxId}`
  let scopes = input.first, rounds = 0
  // Drafts from an earlier run are queued also when no file has any work left.
  if (scopes.length === 0) await input.queueReplies()
  while (scopes.length > 0) {
    const queue = [...scopes]
    await Promise.all(Array.from({ length: Math.min(6, input.concurrency, queue.length) }, async () => {
      for (let scope = queue.shift(); scope; scope = queue.shift()) {
        // The first round may go on a little longer, so that every company gets a turn also after a slow fetch.
        if (Date.now() >= input.until + (rounds === 0 ? E66_FIRST_ROUND_EXTRA_MS : 0)) return
        const outcome = await input.run(scope)
        errors.push(...outcome.errors)
        if (!outcome.worked || outcome.errors.length > 0) done.add(key(scope))
      }
    }))
    rounds += 1
    await input.queueReplies()
    if (Date.now() >= input.until) break
    scopes = (await input.next()).filter(scope => !done.has(key(scope)))
  }
  return { rounds, errors }
}
