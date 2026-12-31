import type { MeterValueBillingGateCommand } from '@/lib/billing/meterValueBillingMatcher'

const START_TOGETHER = 8

/**
 * Evaluates several values at once and hands their decisions over together.
 * Each value waits in `commit` until every value that is still being evaluated
 * has a decision, so one database call can save them all. `send` gets the
 * waiting decisions in the values' own order and answers each one, so a value
 * whose decision was refused can decide again, exactly as when it is alone.
 * After its answer a value goes on alone until it is finished or decides again,
 * because what follows may look for something the value before it has saved.
 * Values start `START_TOGETHER` at a time, and the next ones wait until those have a decision.
 * No new value is started when `timeIsUp`, and the ones already started are saved.
 * The time limit is therefore exceeded by one such start and the saving of the group, never by more.
 * The results are then fewer than the values. All started values are finished before the first failure, in value order, is thrown.
 */
export type GateDecision<Command> = { index: number; command: Command; done: (receipt?: unknown) => void; refused: (reason: unknown) => void }

export async function evaluateGatesTogether<Row, Command, Result>(
  rows: readonly Row[],
  evaluate: (row: Row, commit: (command: Command) => Promise<unknown>, index: number) => Promise<Result>,
  send: (decisions: GateDecision<Command>[]) => Promise<void>,
  timeIsUp: () => boolean = () => false,
): Promise<Result[]> {
  // The values that have been started and the start itself, which must not hand anything over halfway.
  let evaluating = 1
  let waiting: GateDecision<Command>[] = []
  let turn: Promise<void> = Promise.resolve()
  const endTurn: Array<(() => void) | undefined> = []
  const inTurn = (index: number, answer: () => void) => {
    turn = turn.then(() => new Promise<void>(resolve => {
      endTurn[index] = resolve
      answer()
    }))
  }
  let startMore: (() => void) | undefined
  const handOver = () => {
    // Only the start itself is left: every started value has a decision or is finished.
    if (evaluating === 1) startMore?.()
    if (evaluating > 0 || waiting.length === 0) return
    const decisions = waiting.sort((a, b) => a.index - b.index)
    waiting = []
    // The answered values go on on their own. They count as evaluating again
    // before any of them can reach the next decision.
    evaluating = decisions.length
    void send(decisions).then(
      () => decisions.forEach(decision => decision.refused(new Error('e66_gate_decision_unanswered'))),
      reason => decisions.forEach(decision => decision.refused(reason)),
    )
  }
  const start = async (row: Row, index: number) => {
    try {
      return await evaluate(row, command => new Promise<unknown>((resolve, reject) => {
        let answered = false
        const once = (answer: () => void) => {
          if (answered) return
          answered = true
          inTurn(index, answer)
        }
        waiting.push({ index, command, done: receipt => once(() => resolve(receipt)), refused: reason => once(() => reject(reason)) })
        evaluating -= 1
        endTurn[index]?.()
        handOver()
      }), index)
    } finally {
      evaluating -= 1
      endTurn[index]?.()
      handOver()
    }
  }
  const started: Promise<Result>[] = []
  for (const [index, row] of rows.entries()) {
    if (index > 0 && index % START_TOGETHER === 0 && evaluating > 1) await new Promise<void>(resolve => { startMore = resolve })
    startMore = undefined
    if (index > 0 && timeIsUp()) break
    evaluating += 1
    const value = start(row, index)
    // A failure is thrown below, when all started values are finished.
    value.catch(() => undefined)
    started.push(value)
  }
  evaluating -= 1
  handOver()
  const settled = await Promise.allSettled(started)
  return settled.map(outcome => {
    if (outcome.status === 'rejected') throw outcome.reason
    return outcome.value
  })
}

/** Values next to each other in the same supply period. The database locks the sources of one period at a time. */
export function samePeriodRuns(decisions: GateDecision<MeterValueBillingGateCommand>[]) {
  const runs: GateDecision<MeterValueBillingGateCommand>[][] = []
  for (const decision of decisions) {
    const run = runs[runs.length - 1]
    const last = run?.[run.length - 1]
    if (last && last.index + 1 === decision.index && last.command.p_gate.supply_period_id === decision.command.p_gate.supply_period_id &&
        last.command.p_gate.billing_gate_status === decision.command.p_gate.billing_gate_status) run.push(decision)
    else runs.push([decision])
  }
  return runs
}
