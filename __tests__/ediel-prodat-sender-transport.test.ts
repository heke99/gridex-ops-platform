// masterplan: AT-12, ID-03
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import type { EdielMessageRow } from '@/lib/ediel/types'

const state = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], error: null as unknown, filters: {} as Record<string, unknown>, reads: 0 }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => {
  state.reads++; state.filters = {}
  const query = { select: () => query, eq: (key: string, value: unknown) => { state.filters[key] = value; return query },
    ilike: (key: string, value: unknown) => { state.filters[key] = value; return query },
    then: (done: (value: unknown) => unknown) => Promise.resolve({ data: state.error ? null : state.rows, error: state.error }).then(done) }
  return query
} } }))

import { receivedSenderTransportIssues, senderIssuesToAnswer } from '@/lib/ediel/prodat/receivedSenderTransport'

const raw = (transport: string, legal: string, lines = 1) => ["UNA:+.? '", `UNB+UNOC:3+${transport}:ZZ+70001:ZZ+261231:1000+REF1++23-DDQ-PRODAT++1'`,
  "UNH+1+PRODAT:D:97A:UN:E2SE6A'", "BGM+Z04+DOK1+9+AB'", "DTM+137:202612311000:203'", `NAD+FR+${legal}:160:SVK'`, "NAD+DO+70001:160:SVK'",
  ...Array.from({ length: lines }, (_, n) => [`LIN+${n + 1}++73599926073100000${n}::9'`, `RFF+LI:LI${n}'`]).flat(), "UNT+9+1'", "UNZ+1+REF1'"].join('')
const message = (transport: string, legal: string, own: Partial<EdielMessageRow> = {}, lines = 1) => ({ id: 'm', company_id: 'c', direction: 'inbound', message_standard: 'edifact',
  message_family: 'PRODAT', message_code: 'Z04', environment: 'production', message_received_at: '2026-12-31T09:00:00Z', created_at: '2026-12-31T09:00:00Z', raw_payload: raw(transport, legal, lines), ...own }) as EdielMessageRow
const route = (own: object = {}) => ({ application_reference: null, registry_market: 'EL', valid_from: null, valid_to: null, ...own })
beforeEach(() => { state.rows = []; state.error = null; state.reads = 0 })

describe('ombud i UNB och juridisk avsändare i NAD', () => {
  it('okänt ombud: ERC 40 med A903 110 för varje anläggning', async () => {
    const issues = await receivedSenderTransportIssues(message('88001', '80001', {}, 2))
    expect(issues.map(item => item.prodatDiagnostic)).toMatchObject([
      { kind: 'application', ercCode: '40', applicationCode: '110', occurrence: { objectId: '735999260731000000' } },
      { kind: 'application', ercCode: '40', applicationCode: '110', occurrence: { objectId: '735999260731000001' } }])
    expect(state.filters).toMatchObject({ environment: 'production', party_id: '80001', interchange_party_id: '88001', is_verified: true, status: 'active', message_family: 'PRODAT' })
  })
  it('ombud med giltig registerpost går vidare', async () => {
    state.rows = [route({ valid_from: '2026-12-31', valid_to: '2026-12-31', application_reference: '23-DDQ-PRODAT' })]
    expect(await receivedSenderTransportIssues(message('88001', '80001'))).toEqual([])
  })
  it.each([['inte börjat', { valid_from: '2027-01-01' }], ['upphört', { valid_to: '2026-12-30' }], ['gäller gas', { registry_market: 'GAS' }], ['annan roll', { application_reference: '23-DGI-PRODAT' }]])('uppdraget %s räcker inte', async (_, own) => {
    state.rows = [route(own)]
    expect(await receivedSenderTransportIssues(message('88001', '80001'))).toHaveLength(1)
  })
  it('nätägaren som sänder själv behöver ingen post och inget uppslag', async () => {
    expect(await receivedSenderTransportIssues(message('80001', '80001'))).toEqual([])
    expect(state.reads).toBe(0)
  })
  it('testsystemet och testmiljöns lagrade original ändras inte', async () => {
    expect(await receivedSenderTransportIssues(message('91100', '80001'))).toEqual([])
    expect(await receivedSenderTransportIssues(message('88001', '80001', { environment: 'test', validation_report: { inboundEnvironmentGate: { businessEffects: 'suppressed' } } }))).toEqual([])
    expect(state.reads).toBe(0)
  })
  it('registret går inte att läsa: varken svar eller effekt', async () => {
    state.error = { message: 'nere' }
    await expect(receivedSenderTransportIssues(message('88001', '80001'))).rejects.toThrow('prodat_sender_transport_unavailable')
  })
  it('en anläggning med eget fel får inget andra fel', async () => {
    const issues = await receivedSenderTransportIssues(message('88001', '80001', {}, 2))
    expect(senderIssuesToAnswer([issues[0]], issues)).toHaveLength(1)
  })
  it('databasen spärrar effekten i alla fyra vägarna utan nya rättigheter', () => {
    const sql = readFileSync('supabase/migrations/20270120679360_prodat_sender_transport_mandate.sql', 'utf8')
    for (const name of ['normal_switch_scope_effect_v1', 'normal_switch_scope_effect_read_v1', 'other_supply_scope_effect_v1', 'other_supply_scope_effect_read_v1']) expect(sql).toContain(`gridex_received_sources.${name}(`)
    expect(sql).not.toMatch(/GRANT /)
  })
})
