// PROD-152, PROD-153: vad ett kundbeslut stoppar, och att ett avbrutet beslut kan slutföras utan dubbletter.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from './helpers/poaMailFakeDb'

const io = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof import('./helpers/poaMailFakeDb').createFakeDb>, rpc: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => io.db.client.from(table), rpc: (...args: unknown[]) => io.rpc(...args) } }))

import { applyCustomerCaseOperationalStops, customerCaseStopMessage } from '@/lib/customer-cases/engine'
import type { CustomerCaseRow } from '@/lib/customer-cases/types'

const C = 'bolag', K = 'kund', A = 'anl-1', B = 'anl-2', M1 = 'mp-1', M2 = 'mp-2'
const REGISTERS = { customer_info_requests: 'draft', metering_permissions: 'draft', outbound_requests: 'queued', partner_exports: 'queued', billing_underlays: 'pending' }
const row = (extra: Partial<CustomerCaseRow>) => ({ id: 'arende', company_id: C, customer_id: K, title: 'Avbruten', case_type: 'onboarding_aborted',
  customer_contract_id: null, site_id: A, metering_point_id: M1, created_at: '2026-12-31T10:00:00Z', ...extra }) as CustomerCaseRow
const stoppedIds = (table: string) => io.db.tables[table].filter(item => item.status === 'cancelled' || item.readiness_status === 'blocked').map(item => item.id)

beforeEach(() => {
  io.rpc.mockReset().mockResolvedValue({ data: {}, error: null })
  const rows = (status: string) => [['m1', A, M1], ['m2', A, M2], ['utan', A, null], ['annan', B, 'mp-3'], ['annan-utan', B, null]]
    .map(([id, site, point]) => ({ id, company_id: C, customer_id: K, site_id: site, customer_site_id: site, metering_point_id: point, status }))
  io.db = createFakeDb({ ...Object.fromEntries(Object.entries(REGISTERS).map(([table, status]) => [table, rows(status)])),
    supplier_switch_requests: rows('queued').map(item => ({ ...item, request_type: 'switch' })), customer_lifecycle_decisions: [], customer_case_events: [] })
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
  it('ånger på en anläggning stoppar registren för hela kunden', async () => {
    await applyCustomerCaseOperationalStops(row({ case_type: 'withdrawal', metadata: { scopeType: 'site' } }), 'u')
    for (const table of Object.keys(REGISTERS)) expect(stoppedIds(table), table).toHaveLength(5)
  })
  it('säger när det inte fanns något att stoppa', async () => {
    for (const table of Object.keys(REGISTERS)) io.db.tables[table] = []
    io.db.tables.supplier_switch_requests = []
    expect(customerCaseStopMessage(await applyCustomerCaseOperationalStops(row({ metadata: { scopeType: 'site' } }), 'u'))).toContain('Det fanns inget att stoppa för hela den valda anläggningen.')
  })
})
