import type { tenantDb } from '@/lib/supabase/tenantDb'
import type { listEdielMessagesByIds } from '../db'
import type { EdielMessageRow, EdielTestRunMessageRow, EdielTestRunRow } from '../types'
import type { EdielTgtRunEvaluation } from './tgtRegistry.part-1'
import { evaluateEdielTgtRun } from './tgtRegistry.part-4'

type Link = Pick<EdielTestRunMessageRow, 'company_id' | 'test_run_id' | 'ediel_message_id'>
type LinkQuery = {
  in(column: 'test_run_id', ids: string[]): {
    order(column: 'id'): {
      range(start: number, end: number): PromiseLike<{ data: Link[] | null; error: unknown }>
    }
  }
}

// Keep the overview, filters and progress counters on the same per-run evidence.
// Fetch older linked rows in bounded batches instead of one query per card.
export async function evaluateRunOverview(
  companyId: string | null, runs: EdielTestRunRow[], recent: EdielMessageRow[],
  readers: { tenantDb: typeof tenantDb; listEdielMessagesByIds: typeof listEdielMessagesByIds },
): Promise<Map<string, EdielTgtRunEvaluation>> {
  const overview = new Map<string, EdielTgtRunEvaluation>()
  if (!companyId?.trim()) return overview
  const active = runs.filter(run => run.company_id === companyId && run.status !== 'cancelled')
  const ids = active.filter(run => run.test_suite === 'PRODAT' || run.test_suite === 'UTILTS').map(run => run.id)
  const links = new Map<string, Set<string>>()
  const byId = new Map(recent.filter(row => row.company_id === companyId).map(row => [row.id, row]))
  const missing = new Set<string>()
  for (let offset = 0; offset < ids.length; offset += 50) {
    const batch = ids.slice(offset, offset + 50)
    for (let start = 0; ; start += 200) {
      const query = readers.tenantDb(companyId).from('ediel_test_run_messages')
        .select('company_id,test_run_id,ediel_message_id') as LinkQuery
      const { data, error } = await query.in('test_run_id', batch).order('id').range(start, start + 199)
      if (error) throw error
      for (const link of data ?? []) {
        if (link.company_id !== companyId || !batch.includes(link.test_run_id)) continue
        const linked = links.get(link.test_run_id) ?? new Set<string>()
        linked.add(link.ediel_message_id)
        links.set(link.test_run_id, linked)
        if (!byId.has(link.ediel_message_id)) missing.add(link.ediel_message_id)
      }
      if (!data || data.length < 200) break
    }
  }
  const older = Array.from(missing)
  for (let offset = 0; offset < older.length; offset += 50) {
    const rows = await readers.listEdielMessagesByIds(older.slice(offset, offset + 50), { companyId })
    for (const row of rows) if (row.company_id === companyId) byId.set(row.id, row)
  }
  for (const run of active) {
    if (run.test_suite !== 'PRODAT' && run.test_suite !== 'UTILTS') {
      overview.set(run.id, evaluateEdielTgtRun(run, recent))
      continue
    }
    const explicitMessageIds = Array.from(links.get(run.id) ?? [])
    const messages = new Map(recent.map(row => [row.id, row]))
    for (const id of explicitMessageIds) {
      const row = byId.get(id)
      if (row) messages.set(id, row)
    }
    overview.set(run.id, evaluateEdielTgtRun(run, Array.from(messages.values()), { explicitMessageIds }))
  }
  return overview
}

export function hasVerifiedPass(run: EdielTestRunRow, overview?: ReadonlyMap<string, EdielTgtRunEvaluation>) {
  const evaluation = overview?.get(run.id)
  return run.status !== 'failed' && run.status !== 'cancelled' &&
    evaluation?.testRun.company_id === run.company_id &&
    evaluation?.computedStatus === 'passed' && !evaluation.hasMismatch && !evaluation.definitionChanged
}
