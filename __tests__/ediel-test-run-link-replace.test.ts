// En äldre koppling mellan prov och meddelande tas bort först när den nya är sparad.
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, failInsert: false }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  let act = () => (io.tables[table] ?? []).filter(row => filters.every(f => f(row)))
  let error: Row | null = null
  const result = () => { const data = act(); return { data: error ? null : data, error } }
  const query = {
    select: () => query, order: () => query, limit: () => query, not: () => query, neq: () => query, is: () => query,
    eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query },
    in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return query },
    insert: (row: Row) => {
      if (io.failInsert && table === 'ediel_test_run_messages') error = { code: '57014', message: 'timeout' }
      act = () => { if (error) return []; const saved = { id: `ny-${io.tables[table]?.length ?? 0}`, ...row }; (io.tables[table] ??= []).push(saved); return [saved] }
      return query
    },
    upsert: () => query, update: () => query,
    delete: () => { act = () => { const gone = (io.tables[table] ?? []).filter(row => filters.every(f => f(row))); io.tables[table] = io.tables[table].filter(row => !gone.includes(row)); return gone }; return query },
    maybeSingle: async () => { const r = result(); return { ...r, data: r.data?.[0] ?? null } },
    single: async () => { const r = result(); return { ...r, data: r.data?.[0] ?? null } },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
  }
  return query
} } }))
import { attachEdielMessageToTestRun } from '@/lib/ediel/db'

const A = 'bolag-a', message = { company_id: A, environment: 'test', test_flag: 1, direction: 'inbound', message_family: 'PRODAT', message_code: 'Z04',
  transaction_reference: 'T1', external_reference: 'X1', created_at: '2026-12-02T10:00:00Z' }
const attach = () => attachEdielMessageToTestRun({ companyId: A, testRunId: 'run', edielMessageId: 'ny', stepNo: 1 } as never)
const linked = () => io.tables.ediel_test_run_messages.map(row => row.ediel_message_id)
beforeEach(() => {
  io.failInsert = false
  io.tables = {
    ediel_test_runs: [{ id: 'run', company_id: A, status: 'running', started_at: '2026-12-01T10:00:00Z' }],
    ediel_messages: [{ ...message, id: 'gammal', status: 'draft' }, { ...message, id: 'ny', status: 'sent', created_at: '2026-12-02T11:00:00Z' }],
    ediel_test_run_messages: [{ id: 'k1', company_id: A, test_run_id: 'run', ediel_message_id: 'gammal', step_no: 1 }],
  }
})

it('behåller den gamla kopplingen när den nya inte kan sparas', async () => {
  io.failInsert = true
  await expect(attach()).rejects.toMatchObject({ code: '57014' })
  expect(linked()).toEqual(['gammal'])
})
it('byter till den nya när den är sparad', async () => {
  await attach()
  expect(linked()).toEqual(['ny'])
})
