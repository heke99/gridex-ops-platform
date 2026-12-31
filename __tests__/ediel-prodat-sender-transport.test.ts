// masterplan: AT-12, ID-03
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'

const state = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], known: [] as Record<string, unknown>[], error: null as unknown, filters: {} as Record<string, unknown>, reads: 0, writes: [] as unknown[] }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  state.reads++
  const own: Record<string, unknown> = {}
  if (table === 'platform_actor_routes') state.filters = own
  const add = (key: string, value: unknown) => { own[key] = value; return query }
  const query = { select: () => query, eq: add, ilike: add, in: add, limit: () => query,
    then: (done: (value: unknown) => unknown) => Promise.resolve({ data: state.error ? null : table === 'platform_actor_routes'
      ? state.rows.filter(row => (row.is_verified ?? true) === own.is_verified && (row.status ?? 'active') === own.status) : state.known, error: state.error }).then(done) }
  return query
} } }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: () => ({ from: () => {
  const query = { upsert: (row: object) => { state.writes.push(row); return query }, update: (row: object) => { state.writes.push(row); return query }, eq: () => query, in: () => query,
    then: (done: (value: unknown) => unknown) => Promise.resolve({ error: null }).then(done) }
  return query
} }) }))

import { receivedSenderTransportIssues, reviewMissingSenderTransport, senderIssuesToAnswer } from '@/lib/ediel/prodat/receivedSenderTransport'

const raw = (transport: string, legal: string, lines = 1, kind = 'ZZ') => ["UNA:+.? '", `UNB+UNOC:3+${transport}:${kind}+70001:ZZ+261231:1000+REF1++23-DDQ-PRODAT++1'`,
  "UNH+1+PRODAT:D:97A:UN:E2SE6A'", "BGM+Z04+DOK1+9+AB'", "DTM+137:202612311000:203'", `NAD+FR+${legal}:160:SVK'`, "NAD+DO+70001:160:SVK'",
  ...Array.from({ length: lines }, (_, n) => [`LIN+${n + 1}++73599926073100000${n}::9'`, `RFF+LI:LI${n}'`]).flat(), "UNT+9+1'", "UNZ+1+REF1'"].join('')
const message = (transport: string, legal: string, own: Partial<EdielMessageRow> = {}, lines = 1) => ({ id: 'm', company_id: 'c', direction: 'inbound', message_standard: 'edifact',
  message_family: 'PRODAT', message_code: 'Z04', environment: 'production', message_received_at: '2026-12-31T09:00:00Z', created_at: '2026-12-31T09:00:00Z', raw_payload: raw(transport, legal, lines), ...own }) as EdielMessageRow
const route = (own: object = {}) => ({ application_reference: null, registry_market: 'EL', valid_from: null, valid_to: null, ...own })
beforeEach(() => { state.rows = []; state.known = []; state.error = null; state.reads = 0; state.writes = [] })
const UNDECIDED = 'PRODAT_SENDER_TRANSPORT_UNDECIDED', MISSING = 'PRODAT_SENDER_TRANSPORT_MANDATE_MISSING'

describe('ombud i UNB och juridisk avsändare i NAD', () => {
  it('avsändare som inte finns i registret: ERC 40 med A903 110 för varje anläggning', async () => {
    const issues = await receivedSenderTransportIssues(message('88001', '80001', {}, 2))
    expect(issues.map(item => item.prodatDiagnostic)).toMatchObject([
      { kind: 'application', ercCode: '40', applicationCode: '110', occurrence: { objectId: '735999260731000000' } },
      { kind: 'application', ercCode: '40', applicationCode: '110', occurrence: { objectId: '735999260731000001' } }])
    expect(state.filters).toMatchObject({ environment: 'production', party_id: '80001', interchange_party_id: '88001', is_verified: true, status: 'active', message_family: 'PRODAT' })
  })
  it.each([
    ['utan rad för ombudet', []], ['med en rad som väntar på granskning', [route({ is_verified: false, status: 'needs_review' })]], ['med en spärrad rad', [route({ status: 'blocked' })]],
  ])('känd nätägare %s: inget svar, bara ett ärende', async (_, rows) => {
    state.known = [{ id: 'a' }]; state.rows = rows
    const issues = await receivedSenderTransportIssues(message('88001', '80001', {}, 2))
    expect(issues.map(item => [item.code, item.prodatDiagnostic])).toEqual([[UNDECIDED, undefined]])
  })
  it('GLN i UNB jämförs inte med ett Ediel-id: ärende tills ett uppdrag för just det id:t är godkänt', async () => {
    const own = (transport: string) => message(transport, '80001', { raw_payload: raw(transport, '80001', 1, '14') })
    expect((await receivedSenderTransportIssues(own('7350000000011'))).map(item => item.code)).toEqual([UNDECIDED])
    // Fem siffror är ett Ediel-id även när fältet säger 14. Då är det samma part.
    expect(await receivedSenderTransportIssues(own('80001'))).toEqual([])
    state.rows = [route()]
    expect((await receivedSenderTransportIssues(own('7350000000011'))).map(item => item.code)).toEqual([UNDECIDED])
    state.rows = [route({ interchange_id_qualifier: '14' })]
    expect(await receivedSenderTransportIssues(own('7350000000011'))).toEqual([])
  })
  it('juridisk avsändare med ett annat slags id: ärende, inget svar', async () => {
    const own = message('88001', '80001', { raw_payload: raw('88001', '7350000000028').replace('7350000000028:160:SVK', '7350000000028::9') })
    expect((await receivedSenderTransportIssues(own)).map(item => item.code)).toEqual([UNDECIDED])
  })
  it('ärende, godkänt uppdrag, ny behandling: frågan stängs och meddelandet går vidare', async () => {
    state.known = [{ id: 'a' }]; state.rows = [route({ is_verified: false, status: 'needs_review' })]
    const own = message('88001', '80001')
    await reviewMissingSenderTransport(own, await receivedSenderTransportIssues(own))
    expect(state.writes).toMatchObject([{ issue_type: UNDECIDED, status: 'open', title: 'Ombudet är inte godkänt' }])
    state.rows = [route()]
    const again = await receivedSenderTransportIssues(own)
    expect(again).toEqual([])
    await reviewMissingSenderTransport(own, again)
    expect(state.writes[1]).toMatchObject({ status: 'resolved' })
    await reviewMissingSenderTransport(message('80001', '80001'), [])
    expect(state.writes).toHaveLength(2)
  })
  it('ombud med giltig registerpost går vidare', async () => {
    state.rows = [route({ valid_from: '2026-12-31', valid_to: '2026-12-31', application_reference: '23-DDQ-PRODAT' })]
    expect(await receivedSenderTransportIssues(message('88001', '80001'))).toEqual([])
  })
  it.each([['inte börjat', { valid_from: '2027-01-01' }], ['upphört', { valid_to: '2026-12-30' }], ['gäller gas', { registry_market: 'GAS' }], ['annan roll', { application_reference: '23-DGI-PRODAT' }]])('uppdraget %s räcker inte', async (_, own) => {
    state.rows = [route(own)]
    expect((await receivedSenderTransportIssues(message('88001', '80001'))).map(item => item.code)).toEqual([MISSING])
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
})
