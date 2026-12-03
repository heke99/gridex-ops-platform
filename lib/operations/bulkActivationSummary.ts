/**
 * OPS-1711-48: the summary a partially failed bulk activation returns to the
 * ready-to-execute page. Counts only; per-request outcomes are on the run receipt.
 */
export type BulkActivationSummary = {
  runId: string
  completed: number
  failed: number
  followUpFailed: number
  waiting: number
  blocked: number
  unprocessed: number
  paused: boolean
  receiptStored: boolean
}

type Params = Record<string, string | string[] | undefined> | undefined

function count(params: NonNullable<Params>, key: string): number | null {
  const value = params[key]
  if (typeof value !== 'string' || !/^\d{1,6}$/.test(value)) return null
  return Number(value)
}

export function readBulkActivationSummary(params: Params): BulkActivationSummary | null {
  if (!params || typeof params.bulk_run !== 'string' || !/^[0-9a-f-]{36}$/i.test(params.bulk_run)) return null
  const values = ['completed', 'failed', 'followup_failed', 'waiting', 'blocked', 'unprocessed'].map(key => count(params, key))
  if (values.some(value => value === null)) return null
  const [completed, failed, followUpFailed, waiting, blocked, unprocessed] = values as number[]
  return { runId: params.bulk_run, completed, failed, followUpFailed, waiting, blocked, unprocessed,
    paused: params.paused === '1', receiptStored: params.receipt !== '0' }
}

export function bulkActivationSummaryLines(summary: BulkActivationSummary): string[] {
  const lines = [
    `Aktiverade: ${summary.completed}.`,
    `Misslyckades: ${summary.failed}.`,
    `Väntar på startdatum: ${summary.waiting}.`,
    `Saknar behörighet för bolaget: ${summary.blocked}.`,
    `Obehandlade: ${summary.unprocessed}.`,
  ]
  if (summary.followUpFailed > 0) lines.push(`Aktiverade men uppföljningen behöver kontrolleras: ${summary.followUpFailed}.`)
  if (summary.paused) lines.push('Körningen pausades efter ett systemfel. Kontrollera driftläget innan du startar aktiveringen igen.')
  if (!summary.receiptStored) lines.push('Körningens kvitto kunde inte sparas. Notera körningsreferensen.')
  lines.push(`Körningsreferens: ${summary.runId}.`)
  return lines
}
