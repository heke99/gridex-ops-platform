// r4456: F02, PV.02, PV.03, NY.02
// Bytet och leveransperioden säger aldrig emot varandra när kvittot på Z03 kommer sent.
// De verkliga vägarna körs: brevlådans (canonicalInboundAckStatusUpdater) och handläggarens
// (inboundAckProcessing). Bara databasen och grannmodulerna är ersatta. All data är påhittad.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Row } from './helpers/r4456MemoryDb'

const db = vi.hoisted(() => ({ rows: {} as Record<string, Row[]>, ackResult: {} as Row }))
vi.mock('@/lib/supabase/service', async () => {
  const { memoryTable } = await import('./helpers/r4456MemoryDb')
  return { supabaseService: {
    auth: { getUser: async () => ({ data: { user: null } }) },
    from: memoryTable(db),
    rpc: async (name: string, args: Row) => {
      if (name === 'gridex_read_inbound_ack_source_v1') return { data: { version: 1, sourceMessage: db.rows.ediel_messages.find(row => row.id === SOURCE) }, error: null }
      if (name === 'gridex_apply_inbound_ack_source_v1') return { data: db.ackResult, error: null }
      if (name === 'gridex_transition_supplier_switch_v1') {
        const row = db.rows.supplier_switch_requests.find(own => own.id === args.p_request_id && own.company_id === args.p_company_id)!
        Object.assign(row, args.p_patch); return { data: { request: structuredClone(row) }, error: null }
      }
      throw Error(`Okänt anrop ${name}`)
    },
  } }
})
vi.mock('@/lib/ediel/ack/committedInboundAck', () => ({ readCommittedInboundAck: async () => null }))
vi.mock('@/lib/ediel/ack/sourceCorrelation', async original => ({
  ...await original<typeof import('@/lib/ediel/ack/sourceCorrelation')>(),
  qualifyInboundAckSourceCandidates: ({ candidates }: { candidates: unknown[] }) => ({ status: 'unique', sourceMessage: candidates[0] }),
}))
vi.mock('@/lib/ediel/db', () => ({ createEdielMessageEvent: async () => null, linkEdielMessage: async () => null, updateEdielMessageStatus: async () => null }))
vi.mock('@/lib/ediel/flows/shared', () => ({ getGridOwnerDataRequestById: async () => null, ensureActorUserId: (id: string) => id }))
vi.mock('@/lib/cis/db', () => ({ getOutboundRequestById: async () => null, applyGridOwnerProviderStatus: async () => null, applyEdielOutboundProviderStatus: async () => null }))
vi.mock('@/lib/customer-cases/db', () => ({ syncCustomerCaseCancellationAck: async () => null }))
vi.mock('@/lib/ediel/actorTestingEngine', () => ({ syncActorTestingForMessage: async () => null }))

import { processInboundAckMessage } from '@/lib/ediel/flows/inboundAckProcessing'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { applyCanonicalInboundAckStatusUpdate } from '@/lib/inbound-mail/canonicalInboundAckStatusUpdater'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const OWN = id(1), OTHER = id(2), SWITCH = id(3), OTHER_SWITCH = id(4), CUSTOMER = id(5), SOURCE = id(6), Z04 = id(7), OUTBOUND = id(8), ACK = id(9), ACTOR = id(10)

/** `whole` avvisar hela Z03 (BGM 27), annars svarar kvittot på en anläggning (BGM 34). */
function aperak(outcome: 'positive' | 'negative', whole = false) {
  const body = [`BGM+++${whole ? '27' : '34'}`, 'DTM+137:202610041200:203', 'RFF+ACW:DOC-1', 'NAD+FR+7300000000002:160:SVK', 'NAD+DO+7300000000001:160:SVK',
    ...(outcome === 'positive' ? ['ERC+100', 'FTX+AAO++100::260+OK'] : ['ERC+40::260', 'FTX+AAO++107::260+text']), ...(whole ? [] : ['RFF+Z07:735999000000000001', 'RFF+LI:LI-1'])]
  return parseEdifactPayload(`UNA:+.? 'UNB+UNOC:3+7300000000002:14+7300000000001:14+261004:1200+A-1++23-DDQ-PRODAT'UNH+1+APERAK:D:96A:UN:E2SE6A'${body.join("'")}'UNT+${body.length + 2}+1'UNZ+1+A-1'`)
}
const contrl = parseEdifactPayload("UNA:+.? 'UNB+UNOC:3+7300000000002:14+7300000000001:14+261004:1200+A-2++23-DDQ-PRODAT'UNH+1+CONTRL:2:2:UN:EDIEL2'UCI+ORIG-I+7300000000001:14+7300000000002:14+4'UNT+3+1'UNZ+1+A-2'")
const mail = (parsed: ReturnType<typeof parseEdifactPayload>, inboundEmailMessageId = 'mail-1') => applyCanonicalInboundAckStatusUpdate({
  companyId: OWN, environment: 'production', parsed, inboundEmailMessageId,
  outboundMatch: { status: 'matched', entityType: 'outbound_request', entityId: OUTBOUND, candidates: [{ source_type: 'supplier_switch_request', source_id: SWITCH }] } as never,
  meteringPointMatch: { status: 'unmatched', candidates: [] } as never,
})
function handler(outcome: 'positive' | 'negative') {
  db.ackResult = { version: 1, sourceMessage: structuredClone(db.rows.ediel_messages.find(row => row.id === SOURCE)), outcome, finalAckReached: true,
    wholeSourceRejected: outcome === 'negative', sourceAccepted: outcome === 'positive', failureReason: null }
  return processInboundAckMessage({ actorUserId: ACTOR, message: { id: ACK, company_id: OWN, environment: 'production', direction: 'inbound', message_family: 'APERAK',
    raw_payload: aperak(outcome, outcome === 'negative').rawPayload, parsed_payload: { ackOutcome: outcome }, ack_outcome: outcome, status: 'received' } as unknown as EdielMessageRow })
}
const own = () => db.rows.supplier_switch_requests.find(row => row.id === SWITCH)!
const tasks = () => db.rows.customer_operation_tasks ?? []
const events = () => (db.rows.supplier_switch_events ?? []).filter(row => row.event_type === 'negative_ack_after_z04')
const executed = (status: string) => Object.assign(own(), { status, inbound_z04_message_id: Z04 })

beforeEach(() => {
  db.rows = {
    supplier_switch_requests: [
      { id: SWITCH, company_id: OWN, customer_id: CUSTOMER, site_id: id(11), metering_point_id: id(12), status: 'submitted', rff_li_reference: 'LI-1', inbound_z04_message_id: null, failed_at: null, failure_reason: null },
      { id: OTHER_SWITCH, company_id: OTHER, customer_id: id(13), site_id: id(14), metering_point_id: id(15), status: 'accepted', rff_li_reference: 'LI-1', inbound_z04_message_id: id(16), failed_at: null, failure_reason: null },
    ],
    outbound_requests: [{ id: OUTBOUND, company_id: OWN, status: 'sent', response_payload: null }],
    ediel_messages: [{ id: SOURCE, company_id: OWN, environment: 'production', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z03', status: 'sent', outbound_request_id: OUTBOUND, switch_request_id: SWITCH, ack_outcome: null }],
    customer_supply_periods: [{ id: id(17), company_id: OWN, source_switch_request_id: SWITCH, status: 'confirmed_by_grid_owner' }],
  }
})

describe('negativt kvitto på Z03 efter ett verkställt Z04', () => {
  it.each(['accepted', 'completed'])('brevlådan: bytet förblir %s, perioden rörs inte och handläggaren får ett ärende', async status => {
    executed(status)
    const before = structuredClone({ own: own(), periods: db.rows.customer_supply_periods })
    expect(await mail(aperak('negative'))).toMatchObject({ status: 'manual_review', matchStatus: 'negative_aperak' })
    expect({ own: own(), periods: db.rows.customer_supply_periods }).toEqual(before)
    expect(tasks()).toEqual([expect.objectContaining({ company_id: OWN, customer_id: CUSTOMER, site_id: id(11), task_type: 'ediel_negative_aperak', status: 'open',
      title: 'Negativt APERAK kom efter Z04', description: expect.stringContaining('Kontakta nätföretaget') })])
    expect(tasks()[0].description).not.toContain('omsändning')
    expect(events()).toEqual([expect.objectContaining({ company_id: OWN, switch_request_id: SWITCH, event_status: 'warning', payload: expect.objectContaining({ currentSwitchStatus: status }) })])
  })
  it('handläggarens väg: bytet förblir accepted med ett ärende', async () => {
    executed('accepted')
    const before = structuredClone(own())
    expect(await handler('negative')).toMatchObject({ outcome: 'negative', switchRequestId: SWITCH })
    expect(own()).toEqual(before)
    expect(tasks()).toHaveLength(1); expect(events()).toHaveLength(1)
  })
  it('samma kvitto genom båda vägarna och en gång till ger ett ärende och en händelse', async () => {
    executed('accepted')
    await handler('negative'); await handler('negative')
    expect(tasks()).toHaveLength(1); expect(events()).toHaveLength(1)
    // Handläggaren har stängt ärendet: samma kvitto öppnar det inte igen.
    tasks()[0].status = 'done'
    await handler('negative')
    expect(tasks()).toHaveLength(1); expect(events()).toHaveLength(1)
  })
  it('ett negativt CONTRL följer samma regel', async () => {
    executed('accepted')
    expect(await mail(contrl)).toMatchObject({ matchStatus: 'negative_contrl' })
    expect(own().status).toBe('accepted')
    expect(tasks()).toEqual([expect.objectContaining({ task_type: 'ediel_negative_contrl', title: 'Negativt CONTRL kom efter Z04' })])
  })
  it('ett annat bolags byte med samma LI påverkas inte', async () => {
    executed('accepted')
    const other = structuredClone(db.rows.supplier_switch_requests[1])
    await mail(aperak('negative')); await handler('negative')
    expect(db.rows.supplier_switch_requests[1]).toEqual(other)
    expect([...tasks(), ...events()].every(row => row.company_id === OWN)).toBe(true)
  })
  it('stoppas: ett kvitto kopplat till ett annat bolags byte ändrar inget där', async () => {
    const other = structuredClone(db.rows.supplier_switch_requests[1])
    await applyCanonicalInboundAckStatusUpdate({ companyId: OWN, environment: 'production', parsed: aperak('negative'), inboundEmailMessageId: 'mail-9',
      outboundMatch: { status: 'matched', entityType: 'outbound_request', entityId: OUTBOUND, candidates: [{ source_type: 'supplier_switch_request', source_id: OTHER_SWITCH }] } as never,
      meteringPointMatch: { status: 'unmatched', candidates: [] } as never })
    expect(db.rows.supplier_switch_requests[1]).toEqual(other)
    expect(events()).toEqual([])
  })
})

describe('kvitto innan Z04 är verkställt', () => {
  it('brevlådan: ett negativt APERAK avslutar bytet, så att ett senare Z04 hålls', async () => {
    expect(await mail(aperak('negative'))).toMatchObject({ matchStatus: 'negative_aperak' })
    expect(own()).toMatchObject({ status: 'rejected', inbound_z04_message_id: null })
    expect(events()).toEqual([])
  })
  it('handläggarens väg: ett helt avvisat Z03 ger failed', async () => {
    await handler('negative')
    expect(own()).toMatchObject({ status: 'failed', inbound_z04_message_id: null })
    expect(events()).toEqual([])
  })
})

it('ett sent positivt APERAK efter Z04 låter bytet fortsätta utan ärende', async () => {
  executed('accepted')
  db.rows.outbound_requests[0].status = 'confirmed'
  await mail(aperak('positive')); await handler('positive')
  expect(own().status).toBe('accepted')
  expect(tasks()).toEqual([]); expect(events()).toEqual([])
})
