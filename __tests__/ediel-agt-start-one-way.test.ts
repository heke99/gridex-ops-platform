// Alla ingångar som startar ett aktörstest går genom samma spärr, och testfallens rutt läses ur den aktiva inställningen.
import { beforeEach, expect, it, vi } from 'vitest'
const io = vi.hoisted(() => ({ gate: vi.fn(), insert: vi.fn(), settings: vi.fn(), tables: {} as Record<string, Record<string, unknown>[]> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/testing/environmentGate', () => ({ assertEdielEnvironmentGate: io.gate }))
vi.mock('@/lib/ediel/db', () => ({ createEdielTestRun: io.insert, listEdielTestRuns: async () => [] }))
vi.mock('@/lib/ediel/systemTestSettings', () => ({ getEdielSystemTestSettings: io.settings }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  let rows = io.tables[table] ?? []
  const query = {
    select: () => query, order: () => query, in: () => query, is: () => query, gt: () => query,
    eq: (key: string, value: unknown) => { rows = rows.filter((row) => row[key] === value); return query },
    limit: async () => ({ data: rows, error: null }), maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
  }
  return query
} } }))
import { getBoundEdielAgtSupplierRuntime } from '@/lib/ediel/testing/agtBoundRuntime'
import { runActorTestAutomation } from '@/lib/ediel/actorTestingEngine'
import { startEdielTestRun, startThroughGate } from '@/lib/ediel/testing/startTestRun'

const start = { actorUserId: 'handlaggare', companyId: 'A', testSuite: 'PRODAT', roleCode: 'supplier', testCaseCode: 'L1', status: 'running' } as const
beforeEach(() => {
  vi.resetAllMocks()
  io.tables = { companies: [{ id: 'A', name: 'Bolag A' }], ediel_test_run_locks: [{ id: 'lock', company_id: 'A', active_test_run_id: 'run' }] }
  io.insert.mockResolvedValue({ id: 'run', status: 'running' })
})

it('en nekad spärr stoppar start innan något sparas', async () => {
  io.gate.mockRejectedValue(new Error('Testresurs är inte bekräftad.'))
  await expect(startEdielTestRun(start)).rejects.toThrow('Testresurs')
  await expect(runActorTestAutomation({ actorUserId: 'handlaggare', companyId: 'A', testKey: 'L1' })).rejects.toThrow('Testresurs')
  expect(io.insert).not.toHaveBeenCalled()
  expect(io.gate).toHaveBeenCalledWith({ companyId: 'A', actorRole: 'supplier', messageFamily: 'PRODAT', environmentType: 'agt_test', setupPackage: 'PRODAT', testSuite: 'PRODAT' })
})
it('samma spärr gäller när körningen skapas av testmotorn', async () => {
  const create = vi.fn(async () => ({ id: 'run', status: 'running' }) as never)
  io.gate.mockRejectedValueOnce(new Error('Testresurs är inte bekräftad.'))
  await expect(startThroughGate({ companyId: 'A', roleCode: 'supplier', testSuite: 'PRODAT' }, create)).rejects.toThrow('Testresurs')
  expect(create).not.toHaveBeenCalled()
  await expect(startThroughGate({ companyId: 'A', roleCode: 'supplier', testSuite: 'PRODAT' }, create)).resolves.toMatchObject({ id: 'run' })
})
it('en öppen spärr släpper fram körningen', async () => {
  await expect(startEdielTestRun(start)).resolves.toMatchObject({ id: 'run' })
})
it('systemtest behöver inte aktörstestets spärr eller lås', async () => {
  io.tables.ediel_test_run_locks = []
  await startEdielTestRun({ ...start, testCaseCode: '1.2.1', environmentType: 'tgt_test' })
  expect(io.gate).not.toHaveBeenCalled()
})

const setting = (family: string, route: string | null) => ({ routeProfileId: route, messageFamily: family, testPortalEmail: 'portal@portal.test', testPortalEdielId: '91100', defaultReceiverSubaddress: 'PRODAT' })
const profile = (id: string, route: string) => ({ id, company_id: 'A', communication_route_id: route, is_enabled: true, environment: 'test', default_test_flag: 1, sender_ediel_id: '11001', receiver_ediel_id: '91100' })
const route = (id: string, name: string) => ({ id, company_id: 'A', route_name: name, is_active: true, target_email: 'portal@portal.test' })
const codes = async () => (await getBoundEdielAgtSupplierRuntime('A')).issues.map((issue) => issue.code)
it('säger till när testinställningen använder en annan rutt än den som kontrolleras', async () => {
  io.tables.communication_routes = [route('named', 'AGT 2026A PRODAT Edielportalen'), route('bound', 'Vald rutt')]
  io.tables.ediel_route_profiles = [profile('p-named', 'named'), profile('p-bound', 'bound')]
  io.settings.mockImplementation(async (input: { messageFamily: string }) => setting(input.messageFamily, input.messageFamily === 'PRODAT' ? 'p-bound' : null))
  expect(await codes()).toContain('agt_prodat_settings_route_mismatch')
  expect((await getBoundEdielAgtSupplierRuntime('A')).isReady).toBe(false)
  io.settings.mockImplementation(async (input: { messageFamily: string }) => setting(input.messageFamily, input.messageFamily === 'PRODAT' ? 'p-named' : null))
  expect(await codes()).not.toEqual(expect.arrayContaining([expect.stringContaining('mismatch')]))
  expect(await codes()).not.toContain('agt_utilts_settings_missing')
})
it('säger till när mätvärdesfallen saknar egen inställning, utan att stoppa PRODAT', async () => {
  io.settings.mockImplementation(async (input: { messageFamily: string }) => input.messageFamily === 'PRODAT' ? setting('PRODAT', null) : null)
  const runtime = await getBoundEdielAgtSupplierRuntime('A')
  expect(runtime.issues.find((issue) => issue.code === 'agt_utilts_settings_missing')?.severity).toBe('warning')
})
