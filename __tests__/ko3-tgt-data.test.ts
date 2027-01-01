import { beforeEach, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ current: null as unknown as import('./fixtures/postgrest-memory').MemoryDatabase }))
vi.mock('@/lib/supabase/service', async () => {
  const { memoryDatabase, memoryClient } = await import('./fixtures/postgrest-memory')
  db.current = memoryDatabase()
  return { supabaseService: memoryClient(db.current) }
})
vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/db', () => ({ createEdielTestRun: vi.fn() }))
vi.mock('@/lib/ediel/testing/environmentGate', () => ({ assertEdielEnvironmentGate: vi.fn() }))
import { getEdielTgtDynamicTestDataForCase, listEdielTgtDynamicTestData, readTgtDataForLinkedMessage } from '@/lib/ediel/testing/tgtTestDataStore'
import { startThroughGate } from '@/lib/ediel/testing/startTestRun'

const scope = { test_suite: 'PRODAT', role_code: 'supplier', test_case_code: '1.1.1' } as const
const run = { ...scope, company_id: 'a', id: 'run' }
const read = () => getEdielTgtDynamicTestDataForCase('PRODAT', 'supplier', '1.1.1', run)
const source = { ...scope, id: 'id', company_id: null, is_active: true, parsed_payload: { title: 'Första' }, raw_text: 'Test A', updated_at: '2026-01-01' }
beforeEach(() => {
  db.current.errors = {}
  db.current.tables = {
    ediel_tgt_test_data: [{ ...source, parsed_payload: { title: 'Andra' } }],
    ediel_test_run_data: [
      { ...scope, run_id: 'run', company_id: 'b', source: { ...source, parsed_payload: { title: 'Fel bolag' } } },
      { ...scope, run_id: 'run', company_id: 'a', source },
    ],
    ediel_test_run_messages: [{ company_id: 'a', ediel_message_id: 'message', test_run_id: 'run' }],
  }
})
it('PROD-166 läser rätt bolags ursprungliga version även efter byte av import', async () => {
  expect(await read()).toEqual({ title: 'Första' })
  expect(await listEdielTgtDynamicTestData(run)).toMatchObject([{ rawText: 'Test A', updatedAt: '2026-01-01' }])
  expect(await getEdielTgtDynamicTestDataForCase('PRODAT', 'supplier', '1.1.1')).toEqual({ title: 'Andra' })
  await expect(getEdielTgtDynamicTestDataForCase('PRODAT', 'esco', '1.1.1', run)).rejects.toThrow()
})
it('PROD-166 en körning med inbyggda data tar inte en ny import', async () => {
  db.current.tables.ediel_test_run_data[1].source = null
  expect(await read()).toBeNull()
  expect(await listEdielTgtDynamicTestData(run)).toEqual([])
})
it('PROD-166 återanvänder versionen för meddelanden kopplade till körningen', async () => {
  const message = { id: 'message', company_id: 'a', environment: 'test' } as const
  expect(await readTgtDataForLinkedMessage(message)).toMatchObject({ source: { parsedPayload: { title: 'Första' } } })
  expect(await readTgtDataForLinkedMessage({ ...message, company_id: 'b' })).toBeNull()
  expect(await readTgtDataForLinkedMessage({ ...message, environment: 'production' })).toBeNull()
})
it('PROD-166 väljer aldrig en senare version vid läsfel', async () => {
  db.current.errors.ediel_test_run_data = { code: 'XX000', message: 'läsfel' }
  await expect(read()).rejects.toMatchObject({ code: 'XX000' })
})
it('PROD-166 döljer inaktiva importer för nya körningar men behåller historiken', async () => {
  db.current.tables.ediel_tgt_test_data[0].is_active = false
  expect(await getEdielTgtDynamicTestDataForCase('PRODAT', 'supplier', '1.1.1')).toBeNull()
  expect(await listEdielTgtDynamicTestData()).toEqual([])
  expect(await read()).toEqual({ title: 'Första' })
  await expect(startThroughGate({ companyId: 'a', roleCode: 'supplier', testSuite: 'PRODAT', environmentType: 'tgt_test' },
    async () => { throw new Error('ediel_tgt_data_inactive') })).rejects.toThrow('Testdata är inaktiva')
})
