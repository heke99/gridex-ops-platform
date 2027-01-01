// PROD-152, PROD-153: vad ett kundbeslut stoppar, och att ett avbrutet beslut kan slutföras utan dubbletter.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/poaMailFakeDb'

const io = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import('./helpers/poaMailFakeDb').createFakeDb>, rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => io.db.client.from(table), rpc: (...args: unknown[]) => io.rpc(...args) } }))

import { applyCustomerCaseOperationalStops, customerCaseStopMessage } from '@/lib/customer-cases/engine'
import { createCustomerCase } from '@/lib/customer-cases/db'
import type { CustomerCaseRow } from '@/lib/customer-cases/types'

const C = 'bolag', K = 'kund', [A, B, FOREIGN, M1, M2, M3, FOREIGN_POINT, CONTRACT] = Array.from({ length: 8 }, (_, n) => `00000000-0000-4000-8000-00000000000${n + 1}`)
const REGISTERS = { customer_info_requests: 'draft', metering_permissions: 'draft', outbound_requests: 'queued', partner_exports: 'queued', billing_underlays: 'pending' }
const row = (extra: Partial<CustomerCaseRow>) => ({ id: 'arende', company_id: C, customer_id: K, title: 'Avbruten', case_type: 'onboarding_aborted',
  customer_contract_id: null, site_id: A, metering_point_id: M1, created_at: '2026-12-31T10:00:00Z', ...extra }) as CustomerCaseRow
const stoppedIds = (table: string) => io.db.tables[table].filter(item => item.status === 'cancelled' || item.readiness_status === 'blocked').map(item => item.id)

beforeEach(() => {
  io.rpc.mockReset().mockResolvedValue({ data: {}, error: null })
  const rows = (status: string) => [['m1', A, M1], ['m2', A, M2], ['utan', A, null], ['annan', B, M3], ['annan-utan', B, null]]
    .map(([id, site, point]) => ({ id, company_id: C, customer_id: K, site_id: site, customer_site_id: site, metering_point_id: point, status }))
  io.db = createFakeDb({ ...Object.fromEntries(Object.entries(REGISTERS).map(([table, status]) => [table, rows(status)])),
    supplier_switch_requests: rows('queued').map(item => ({ ...item, request_type: 'switch' })), customer_lifecycle_decisions: [], customer_case_events: [],
    customers: [{ id: K, company_id: C, merged_into_customer_id: null }, { id: 'granne', company_id: C, merged_into_customer_id: null }],
    customer_sites: [[A, K], [B, K], [FOREIGN, 'granne']].map(([id, customer_id]) => ({ id, customer_id, company_id: C })),
    metering_points: [[M1, K, A], [M2, K, A], [M3, K, B], [FOREIGN_POINT, 'granne', FOREIGN]].map(([id, customer_id, site_id]) => ({ id, customer_id, site_id, company_id: C })),
    customer_contracts: [{ id: CONTRACT, company_id: C, customer_id: K, site_id: B, metering_point_id: M3 }] })
})

describe('PROD-152: valt mål', () => {
  it('hel anläggning: alla dess mätpunkter och rader utan mätpunkt, fast ärendet fick mätpunkten från senaste bytet', async () => {
    const stops = await applyCustomerCaseOperationalStops(row({ metadata: { scopeType: 'site' } }), 'u')
    for (const table of Object.keys(REGISTERS)) expect(stoppedIds(table), table).toEqual(['m1', 'm2', 'utan'])
    expect(io.db.tables.customer_lifecycle_decisions).toMatchObject([{ scope_type: 'site', scope_id: A }])
    expect(io.rpc.mock.calls.map(call => call[1].p_request_id)).toEqual(['m1', 'm2', 'utan'])
    expect(customerCaseStopMessage(stops)).toBe('Stoppat för hela den valda anläggningen: förfrågningar till kunden (3), tillgång till mätvärden (3), utskick (3), överföringar till partner (3), fakturaunderlag (3), leverantörsbyten (3).')
  })
  it('vald mätpunkt: den och anläggningens rader utan mätpunkt, inte grannmätpunkten', async () => {
    await applyCustomerCaseOperationalStops(row({ metadata: { scopeType: 'metering_point' } }), 'u')
    for (const table of Object.keys(REGISTERS)) expect(stoppedIds(table), table).toEqual(['m1', 'utan'])
    expect(io.db.tables.customer_lifecycle_decisions).toMatchObject([{ scope_type: 'metering_point', scope_id: M1 }])
  })
  it('hela kunden och ånger: alla anläggningar', async () => {
    await applyCustomerCaseOperationalStops(row({ metadata: { scopeType: 'customer' } }), 'u')
    for (const table of Object.keys(REGISTERS)) expect(stoppedIds(table), table).toHaveLength(5)
    expect(io.db.tables.customer_lifecycle_decisions).toMatchObject([{ scope_type: 'customer', scope_id: null }])
  })
  it.each<[string, string, string, string[]]>([['anläggning', 'site', A, ['m1', 'm2', 'utan']], ['mätpunkt', 'metering_point', M1, ['m1', 'utan']],
    ['annan anläggning än ärendets', 'site', B, ['annan', 'annan-utan']], ['annan mätpunkt än ärendets', 'metering_point', M3, ['annan', 'annan-utan']]])('ånger med vald %s stoppar bara den', async (_, scopeType, scopeId, ids) => {
    await applyCustomerCaseOperationalStops(row({ case_type: 'withdrawal', metadata: { scopeType, scopeId } }), 'u')
    for (const table of Object.keys(REGISTERS)) expect(stoppedIds(table), table).toEqual(ids)
    expect(io.db.tables.customer_lifecycle_decisions).toMatchObject([{ scope_type: scopeType, scope_id: scopeId }])
  })
  it('lämnar andra avtalets köade byte och redan begärda återtag på samma mätpunkt orörda', async () => {
    // Databasen har redan stoppat det valda bytet när ärendet sparades (679299 i stora vågen).
    const base = { company_id: C, customer_id: K, site_id: B, metering_point_id: M3, source_type: 'supplier_switch_request' }
    io.db.tables.outbound_requests = [
      { ...base, id: 'valt', source_id: 'byte-a', request_type: 'supplier_switch', status: 'cancelled' },
      { ...base, id: 'annat', source_id: 'byte-b', request_type: 'supplier_switch', status: 'queued' },
      { ...base, id: 'återtag', source_id: 'byte-b', request_type: 'supplier_switch_cancellation', status: 'prepared' },
      { ...base, id: 'vanligt', source_type: 'manual', request_type: 'customer_masterdata', status: 'queued' },
    ]
    await applyCustomerCaseOperationalStops(row({ case_type: 'withdrawal', metadata: { scopeType: 'contract', scopeId: CONTRACT } }), 'u')
    expect(stoppedIds('outbound_requests')).toEqual(['valt', 'vanligt'])
  })
  it('ånger med valt avtal gäller bara avtalet', async () => {
    await applyCustomerCaseOperationalStops(row({ case_type: 'withdrawal', metadata: { scopeType: 'contract', scopeId: CONTRACT } }), 'u')
    expect(io.db.tables.customer_lifecycle_decisions).toMatchObject([{ scope_type: 'contract', scope_id: CONTRACT }])
    expect(stoppedIds('metering_permissions')).toEqual(['annan'])
  })
  it.each([[{}], [{ scopeType: 'customer' }], [{ scopeType: 'site' }], [{ scopeType: 'metering_point', scopeId: null }], [{ scopeType: 'site', scopeId: 'anl-1' }],
    [{ scopeType: 'site', scopeId: FOREIGN }], [{ scopeType: 'metering_point', scopeId: FOREIGN_POINT }], [{ scopeType: 'site', scopeId: M1 }], [{ scopeType: 'contract', scopeId: FOREIGN }]])('ånger utan ett giltigt val som hör till kunden stoppar hela kunden: %j', async (metadata) => {
    await applyCustomerCaseOperationalStops(row({ case_type: 'withdrawal', metadata }), 'u')
    for (const table of Object.keys(REGISTERS)) expect(stoppedIds(table), table).toHaveLength(5)
    expect(io.db.tables.customer_lifecycle_decisions).toMatchObject([{ scope_type: 'customer', scope_id: null }])
  })
  it('säger när det inte fanns något att stoppa', async () => {
    for (const table of Object.keys(REGISTERS)) io.db.tables[table] = []
    io.db.tables.supplier_switch_requests = []
    expect(customerCaseStopMessage(await applyCustomerCaseOperationalStops(row({ metadata: { scopeType: 'site' } }), 'u'))).toContain('Det fanns inget att stoppa för hela den valda anläggningen.')
  })
})

describe('PROD-153: samma beslut en gång till', () => {
  const base = { companyId: C, customerId: K, siteId: A, caseType: 'onboarding_aborted' as const, title: 'Kundprocess avbruten', metadata: { scopeType: 'site' }, actorUserId: 'u' }
  const decide = (operationKey: string | null = 'nyckel') => createCustomerCase({ ...base, operationKey })
  const events = (type: string) => io.db.tables.customer_case_events.filter(event => event.event_type === type)
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    Object.assign(io.db.tables, { customer_cases: [], customers: [{ id: K, company_id: C, email: null }], audit_logs: [] })
    io.db.hooks.push(({ table, op, next }) => {
      const key = (row: Record<string, unknown>) => (row.metadata as { operation_key?: string } | null)?.operation_key
      return table === 'customer_cases' && op === 'insert' && key(next) && io.db.tables.customer_cases.some(row => row.company_id === next.company_id && key(row) === key(next))
        ? { code: '23505', message: 'customer_cases_operation_key_uidx' } : null
    })
  })
  it('ett stopp som avbryts syns för personalen och görs klart utan ett nytt ärende', async () => {
    let broken = true
    io.db.hooks.push(({ table }) => broken && table === 'partner_exports' ? { code: '57014', message: 'avbrott' } : null)
    await expect(decide()).rejects.toThrow('customer_case_stop_failed:partner_exports')
    expect(events('operational_stop_failed')).toHaveLength(1)
    const calls = vi.mocked(console.error).mock.calls.filter(([tag]) => tag === '[customer-cases] stoppet avbröts')
    expect(calls).toHaveLength(1)
    expect(Object.keys(calls[0][1]).sort()).toEqual(['code', 'customerCaseId'])
    expect(calls[0][1].customerCaseId).toBe(io.db.tables.customer_cases[0].id)
    expect(io.db.tables.customer_cases[0].next_action).toContain('Beslutet avbröts innan allt hade stoppats')
    broken = false
    await decide()
    expect(io.db.tables.customer_cases).toHaveLength(1)
    expect(stoppedIds('partner_exports')).toEqual(['m1', 'm2', 'utan'])
    for (const type of ['created', 'operational_stop_applied', 'registration_completed']) expect(events(type), type).toHaveLength(1)
    expect(io.db.tables.customer_cases[0].next_action).not.toContain('avbröts')
  })
  it('ett klart beslut som skickas igen ändrar ingenting', async () => {
    const first = await decide(), before = io.db.writes.length
    expect((await decide()).id).toBe(first.id)
    expect(io.db.writes.slice(before).filter(write => !write.error)).toEqual([])
  })
  it('ett andra klick under pågående sparande får vänta', async () => {
    io.db.tables.customer_cases.push({ id: 'pågår', company_id: C, customer_id: K, created_at: new Date().toISOString(), metadata: { operation_key: 'nyckel' } })
    await expect(decide()).rejects.toThrow('Beslutet sparas redan')
  })
  it('ett annat beslut får ett eget ärende', async () => {
    await decide(); await decide('annan'); await decide(null)
    expect(io.db.tables.customer_cases).toHaveLength(3)
  })
})
