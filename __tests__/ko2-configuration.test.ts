import { beforeEach, expect, it, vi } from 'vitest'
import { evaluateEdielEnvironmentGate } from '@/lib/ediel/testing/environmentGate'
import { startThroughGate } from '@/lib/ediel/testing/startTestRun'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ db: {} as Record<string, Row[]> }))
vi.mock('@/lib/ediel/db', () => ({}))
vi.mock('@/lib/ediel/productionReadiness', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from(table: string) {
    let rows = io.db[table]
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq(k: string, value: unknown) { rows = rows.filter(row => row[k] === value); return q },
      is(k: string, value: unknown) { return q.eq(k, value) },
      not(k: string, _: string, value: unknown) { rows = rows.filter(row => row[k] !== value); return q },
      range: async (start: number, end: number) => ({ data: rows.slice(start, end + 1), error: null }),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: rows, error: null }),
    }
    return q
  },
} }))
const input = { companyId: 'bolag', actorRole: 'supplier', messageFamily: 'UTILTS', environmentType: 'agt_test', testSuite: 'UTILTS', setupPackage: 'agt_ddq_utilts_s03' }
beforeEach(() => {
  io.db = {
    ediel_agt_readiness: [{ company_id: 'bolag', actor_role: 'supplier', message_family: 'UTILTS', readiness_status: 'portal_ready',
      test_resource_confirmed: true, ediel_portal_login_confirmed: true, application_system_selected: true, edi_system_selected: true }],
    ediel_test_runs: [{ company_id: 'bolag', environment: 'test', actor_role: 'supplier', role_code: 'supplier', environment_type: 'tgt_test',
      message_family: 'UTILTS', status: 'passed', is_stale: false, completed_at: '2026-12-01', failure_reason: null }],
    ediel_active_test_configurations: [{ id: 'a', company_id: 'bolag', actor_role: 'SUPPLIER', status: 'active', environment: 'test',
      environment_type: 'agt_test', test_suite: 'utilts', message_family: 'utilts', setup_package: input.setupPackage,
      actor_profile_id: 'aktör', route_profile_id: 'väg', configuration_snapshot_id: 'underlag' }],
    ediel_actor_settings: [{ id: 'aktör', company_id: 'bolag', environment: 'test', actor_ediel_id: '12001', is_active: true }],
    ediel_route_profiles: [{ id: 'väg', company_id: 'bolag', environment: 'test', sender_ediel_id: '12001', is_active: true, is_enabled: true }],
    ediel_configuration_snapshots: [{ id: 'underlag', company_id: 'bolag' }],
  }
})
it.each([{ status: 'inactive' }, { company_id: 'annat' }, { environment_type: 'tgt_test' }, { environment: 'production' },
  { test_suite: 'PRODAT' }, { actor_role: 'esco' }, { message_family: 'PRODAT' }, { setup_package: 'agt_ddq_utilts_s02' },
  { actor_profile_id: null }, { route_profile_id: null }, { configuration_snapshot_id: 'saknas' }])(
  'PROD-15 kräver rätt aktiv inställning %j', async patch => {
    Object.assign(io.db.ediel_active_test_configurations[0], patch)
    expect((await evaluateEdielEnvironmentGate(input)).ok).toBe(false)
  })
it.each([['ediel_actor_settings', { environment: 'production' }], ['ediel_actor_settings', { is_active: false }],
  ['ediel_route_profiles', { is_enabled: false }], ['ediel_route_profiles', { is_active: false }],
  ['ediel_route_profiles', { sender_ediel_id: '12002' }], ['ediel_configuration_snapshots', { company_id: 'annat' }]] as const)(
  'PROD-15 kontrollerar kopplat underlag %s %j', async (table, patch) => {
    Object.assign(io.db[table][0], patch)
    expect((await evaluateEdielEnvironmentGate(input)).ok).toBe(false)
  })
it('PROD-15 behåller ett giltigt prov när två olika paket är aktiva, men nekar två träffar på samma paket', async () => {
  const configs = io.db.ediel_active_test_configurations
  configs.push({ ...configs[0], id: 'b', setup_package: 'agt_ddq_utilts_s02' })
  expect((await evaluateEdielEnvironmentGate(input)).ok).toBe(true)
  expect((await evaluateEdielEnvironmentGate({ ...input, setupPackage: 'UTILTS' })).ok).toBe(false)
  configs.push({ ...configs[0], id: 'c' })
  expect((await evaluateEdielEnvironmentGate(input)).ok).toBe(false)
  expect(io.db.ediel_test_runs[0].status).toBe('passed')
})
it('PROD-15 startar inte körningen om ett annat paket är aktivt för samma familj', async () => {
  const create = vi.fn()
  io.db.ediel_active_test_configurations[0].setup_package = 'agt_ddq_utilts_s02'
  const gate = { companyId: 'bolag', roleCode: 'supplier', testSuite: 'UTILTS', testCaseCode: 'UL1' } as const
  await expect(startThroughGate(gate, create)).rejects.toThrow('testinställning')
  expect(create).not.toHaveBeenCalled()
})
