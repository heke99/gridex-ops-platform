// krav utanför masterplanens register: AT-12, ID-03
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'

// Uppdragets giltighet (tid, miljö, granskning, slags id) prövas i databasen: ediel-prodat-sender-transport-sql.test.ts.
const state = vi.hoisted(() => ({ relation: 'missing', known: false, error: null as unknown, calls: [] as unknown[], writes: [] as unknown[] }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: object) => {
  state.calls.push([name, args])
  return { data: state.error ? null : { relation: state.relation, known: state.known }, error: state.error }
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
beforeEach(() => { state.relation = 'missing'; state.known = false; state.error = null; state.calls = []; state.writes = [] })
const UNDECIDED = 'PRODAT_SENDER_TRANSPORT_UNDECIDED', MISSING = 'PRODAT_SENDER_TRANSPORT_MANDATE_MISSING'

describe('ombud i UNB och juridisk avsändare i NAD', () => {
  it('avsändare som inte finns i registret: ett enda ERC 40 med A903 110 för hela meddelandet', async () => {
    const issues = await receivedSenderTransportIssues(message('88001', '80001', {}, 2))
    expect(issues.map(item => item.prodatDiagnostic)).toMatchObject([
      { kind: 'application', ercCode: '40', applicationCode: '110', occurrence: { scope: 'header', objectId: null, lineItemReference: null } }])
    expect(state.calls).toEqual([['ediel_received_sender_transport_v1', { p_company_id: 'c', p_message_id: 'm' }]])
  })
  it('känd nätägare utan godkänt ombud: inget svar, bara ett ärende', async () => {
    state.known = true
    const issues = await receivedSenderTransportIssues(message('88001', '80001', {}, 2))
    expect(issues.map(item => [item.code, item.prodatDiagnostic])).toEqual([[UNDECIDED, undefined]])
  })
  it.each(['14', 'ZZ', ''])('samma id med kvalificeraren "%s" är samma aktör: inget uppslag, inget ärende', async kind => {
    for (const id of ['80001', '7350000000011']) expect(await receivedSenderTransportIssues(message(id, id, { raw_payload: raw(id, id, 1, kind) }))).toEqual([])
    expect(state.calls).toEqual([])
    state.known = true
    for (const id of ['88001', '7350000000011']) expect((await receivedSenderTransportIssues(message(id, '80001', { raw_payload: raw(id, '80001', 1, kind) }))).map(item => item.code)).toEqual([UNDECIDED])
  })
  it('GLN i UNB jämförs inte med ett Ediel-id: ärende tills ett uppdrag för just det id:t är godkänt', async () => {
    const own = (transport: string) => message(transport, '80001', { raw_payload: raw(transport, '80001', 1, '14') })
    expect((await receivedSenderTransportIssues(own('7350000000011'))).map(item => item.code)).toEqual([UNDECIDED])
    // Fem siffror är ett Ediel-id även när fältet säger 14. Då är det samma part.
    expect(await receivedSenderTransportIssues(own('80001'))).toEqual([])
    state.relation = 'registered'
    expect(await receivedSenderTransportIssues(own('7350000000011'))).toEqual([])
  })
  it('juridisk avsändare med ett annat slags id: ärende, inget svar', async () => {
    const own = message('88001', '80001', { raw_payload: raw('88001', '7350000000028').replace('7350000000028:160:SVK', '7350000000028::9') })
    expect((await receivedSenderTransportIssues(own)).map(item => item.code)).toEqual([UNDECIDED])
  })
  it('ärende, godkänt uppdrag, ny behandling: frågan stängs och meddelandet går vidare', async () => {
    state.known = true
    const own = message('88001', '80001')
    await reviewMissingSenderTransport(own, await receivedSenderTransportIssues(own))
    expect(state.writes).toMatchObject([{ issue_type: UNDECIDED, status: 'open', title: 'Ombudet är inte godkänt' }])
    state.relation = 'registered'
    const again = await receivedSenderTransportIssues(own)
    expect(again).toEqual([])
    await reviewMissingSenderTransport(own, again)
    expect(state.writes[1]).toMatchObject({ status: 'resolved' })
    await reviewMissingSenderTransport(message('80001', '80001'), [])
    expect(state.writes).toHaveLength(2)
  })
  it.each([['registered', []], ['own', []], ['missing', [MISSING]], ['unreadable', [UNDECIDED]]])('databasens besked %s', async (relation, codes) => {
    state.relation = relation
    expect((await receivedSenderTransportIssues(message('88001', '80001'))).map(item => item.code)).toEqual(codes)
  })
  it('nätägaren som sänder själv behöver ingen post och inget uppslag', async () => {
    expect(await receivedSenderTransportIssues(message('80001', '80001'))).toEqual([])
    expect(state.calls).toEqual([])
  })
  it('testsystemet och testmiljöns lagrade original ändras inte', async () => {
    expect(await receivedSenderTransportIssues(message('91100', '80001'))).toEqual([])
    expect(await receivedSenderTransportIssues(message('88001', '80001', { environment: 'test', validation_report: { inboundEnvironmentGate: { businessEffects: 'suppressed' } } }))).toEqual([])
    expect(state.calls).toEqual([])
  })
  it('registret går inte att läsa: varken svar eller effekt', async () => {
    state.error = { message: 'nere' }
    await expect(receivedSenderTransportIssues(message('88001', '80001'))).rejects.toThrow('prodat_sender_transport_unavailable')
  })
  it('en anläggning med eget fel får inget andra fel, men en okänd avsändare får alltid veta det', async () => {
    const unknown = await receivedSenderTransportIssues(message('88001', '80001', {}, 2)), occurrence = { scope: 'object', lineIndex: 0 }
    const found = [{ blocking: true, severity: 'error', prodatDiagnostic: { kind: 'field', fieldNumber: '209', occurrence } }] as unknown as Parameters<typeof senderIssuesToAnswer>[0]
    expect(senderIssuesToAnswer(found, unknown).map(item => item.code)).toEqual([MISSING])
    const own = (lineIndex: number) => ({ code: `EGET${lineIndex}`, severity: 'error', blocking: true, title: '', description: '', lineIndex }) as Parameters<typeof senderIssuesToAnswer>[1][number]
    expect(senderIssuesToAnswer(found, [own(0), own(1)]).map(item => item.code)).toEqual(['EGET1'])
  })
})
