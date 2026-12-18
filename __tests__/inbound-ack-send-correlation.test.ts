// masterplan: ACK-01
// Exact send correlation: the matcher keeps the id of the outbound ediel_messages row
// that the ACK reference hit, and the transport guard verifies against that send rather
// than a request-level choice among its sends. Older match paths without such an id keep behaviour.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { postgrestOrTerms } from './fixtures/postgrest-or'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]> }))

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      const filters: Array<(row: Row) => boolean> = []
      const orders: Array<[string, boolean]> = []
      let lim = Infinity
      let single = false
      let inserted = false
      const list = (value: string) => value.replace(/[()"]/g, '').split(',')
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return q },
        in: (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return q },
        not: (key: string, _op: string, value: string) => { filters.push((row) => !list(value).includes(String(row[key]))); return q },
        or: (expr: string) => {
          const clauses = postgrestOrTerms(expr)
          filters.push((row) => clauses.some(([key, op, value]) => op === 'eq' && row[key] === value))
          return q
        },
        order: (key: string, options?: { ascending?: boolean }) => { orders.push([key, options?.ascending !== false]); return q },
        limit: (n: number) => { lim = n; return q },
        maybeSingle: () => { single = true; return q },
        insert: () => { inserted = true; return q },
        then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
          if (inserted) return Promise.resolve({ data: null, error: null }).then(resolve, reject)
          const hits = (db.tables[table] ?? []).filter((row) => filters.every((f) => f(row)))
          for (const [key, ascending] of [...orders].reverse()) {
            hits.sort((a, b) => (String(a[key] ?? '') < String(b[key] ?? '') ? -1 : String(a[key] ?? '') > String(b[key] ?? '') ? 1 : 0) * (ascending ? 1 : -1))
          }
          const rows = hits.slice(0, lim)
          return Promise.resolve({ data: single ? rows[0] ?? null : rows, count: hits.length, error: null }).then(resolve, reject)
        },
      }
      return q
    },
  },
}))

import { matchOutboundRequestForInbound, type InboundEntityMatch } from '@/lib/inbound-mail/inboundMatcher'
import { verifyInboundAckTransportCorrelation } from '@/lib/inbound-mail/inboundAckTransportGuard'
import type { ParsedEdifactEnvelope } from '@/lib/inbound-mail/edielEmailParser'
import type { OutboundRequestStatus } from '@/lib/cis/types'

const parties = { sender_ediel_id: '7300000000001', receiver_ediel_id: '7300000000002', sender_sub_address: null, receiver_sub_address: null }
const send = (id: string, interchange: string, sentAt: string, companyId = 'company') => ({
  id, company_id: companyId, direction: 'outbound', environment: 'test', outbound_request_id: 'request-1', message_family: 'PRODAT', message_code: 'Z03',
  interchange_reference: interchange, message_sent_at: sentAt, created_at: sentAt, ...parties,
})
const contrl = (uci: string) => ({
  messageFamily: 'CONTRL', messageCode: 'CONTRL', references: { UCI: [uci], UCI_ACTION: ['4'] }, interchangeReference: `ACK-${uci}`,
  senderEdielId: '7300000000002', receiverEdielId: '7300000000001', senderSubAddress: null, receiverSubAddress: null,
  bgmReference: null, transactionReference: null, applicationReference: null, rawPayload: "UNH+1+CONTRL:2:2:UN:EDIEL2'", errorCodes: [], freeText: [],
}) as unknown as ParsedEdifactEnvelope

beforeEach(() => {
  db.tables = {
    outbound_requests: [{ id: 'request-1', company_id: 'company', status: 'sent', external_reference: 'EXT-1', dispatch_batch_key: null }],
    ediel_messages: [
      send('send-1', 'I-1', '2026-11-01T10:00:00.000Z'),
      send('send-2', 'I-2', '2026-11-02T10:00:00.000Z'),
      send('foreign', 'I-1', '2026-11-03T10:00:00.000Z', 'other-company'),
    ],
    inbound_ediel_match_attempts: [],
  }
})

describe('exact outbound send correlation for ACKs', () => {
  // Review 2026-12-16, finding E2: sender references are quoted data. A crafted
  // reference cannot add a filter condition and match another send.
  it('a reference with filter punctuation is compared as one literal value', async () => {
    const crafted = await matchOutboundRequestForInbound({ companyId: 'company', environment: 'test', parsed: contrl('X,interchange_reference.eq.I-1') })
    expect(crafted).toMatchObject({ status: 'missing', entityId: null })
    expect(crafted.correlatedOutboundMessageId ?? null).toBeNull()

    db.tables.ediel_messages.push(send('send-3', 'I-3,(odd)."ref"', '2026-11-04T10:00:00.000Z'))
    db.tables.outbound_requests[0].external_reference = 'none'
    const literal = await matchOutboundRequestForInbound({ companyId: 'company', environment: 'test', parsed: contrl('I-3,(odd)."ref"') })
    expect(literal).toMatchObject({ status: 'matched', entityId: 'request-1', correlatedOutboundMessageId: 'send-3' })
  })

  it('the matcher keeps the outbound message the reference hit, scoped to the tenant', async () => {
    const first = await matchOutboundRequestForInbound({ companyId: 'company', environment: 'test', parsed: contrl('I-1') })
    expect(first).toMatchObject({ status: 'matched', entityType: 'outbound_request', entityId: 'request-1', correlatedOutboundMessageId: 'send-1' })
    const latest = await matchOutboundRequestForInbound({ companyId: 'company', environment: 'test', parsed: contrl('I-2') })
    expect(latest).toMatchObject({ entityId: 'request-1', correlatedOutboundMessageId: 'send-2' })
  })

  it('a request matched by its own reference has no correlated send (older path, unchanged)', async () => {
    const match = await matchOutboundRequestForInbound({ companyId: 'company', environment: 'test', parsed: contrl('EXT-1') })
    expect(match).toMatchObject({ status: 'matched', entityType: 'outbound_request', entityId: 'request-1' })
    expect(match.correlatedOutboundMessageId ?? null).toBeNull()
  })

  it('the guard verifies the correlated send, and falls back to the latest send without one', async () => {
    const base: InboundEntityMatch = { status: 'matched', entityType: 'outbound_request', entityId: 'request-1', confidence: 1, reasons: [], candidates: [] }
    const correlated = await verifyInboundAckTransportCorrelation({
      companyId: 'company', environment: 'test', parsed: contrl('I-1'), outboundMatch: { ...base, correlatedOutboundMessageId: 'send-1' },
    })
    expect(correlated).toMatchObject({ ok: true, outboundMessageId: 'send-1', outboundRequestId: 'request-1' })
    const legacy = await verifyInboundAckTransportCorrelation({ companyId: 'company', environment: 'test', parsed: contrl('I-1'), outboundMatch: { ...base } })
    // Without a correlated send the guard deterministically reports the latest send.
    expect(legacy).toMatchObject({ ok: true, outboundMessageId: 'send-2' })
    const foreign = await verifyInboundAckTransportCorrelation({
      companyId: 'company', environment: 'test', parsed: contrl('I-1'), outboundMatch: { ...base, correlatedOutboundMessageId: 'foreign' },
    })
    expect(foreign).toMatchObject({ ok: false, reason: 'ack_transport_original_outbound_message_missing' })
  })
})

describe('guard fallback selects the latest send deterministically', () => {
  const base: InboundEntityMatch = { status: 'matched', entityType: 'outbound_request', entityId: 'request-1', confidence: 1, reasons: [], candidates: [] }
  it('orders by message_sent_at desc (unsent last), then id desc', async () => {
    db.tables.ediel_messages = [
      { ...send('send-a', 'I-A', '2026-11-05T10:00:00.000Z'), created_at: '2026-11-09T00:00:00.000Z' },
      { ...send('send-b', 'I-B', '2026-11-05T10:00:00.000Z'), created_at: '2026-11-01T00:00:00.000Z' },
      { ...send('send-c', 'I-C', '2026-11-04T10:00:00.000Z') },
      { ...send('draft', 'I-D', '2026-11-01T00:00:00.000Z'), message_sent_at: null, created_at: '2026-11-10T00:00:00.000Z' },
    ]
    const result = await verifyInboundAckTransportCorrelation({ companyId: 'company', environment: 'test', parsed: contrl('I-A'), outboundMatch: base })
    expect(result).toMatchObject({ ok: true, outboundMessageId: 'send-b' })
  })

  it('still fails closed when the request has sends to different parties', async () => {
    db.tables.ediel_messages = [
      send('send-1', 'I-1', '2026-11-01T10:00:00.000Z'),
      { ...send('send-2', 'I-2', '2026-11-02T10:00:00.000Z'), receiver_ediel_id: '7300000000009' },
    ]
    const result = await verifyInboundAckTransportCorrelation({ companyId: 'company', environment: 'test', parsed: contrl('I-1'), outboundMatch: base })
    expect(result).toMatchObject({ ok: false, reason: 'ack_transport_original_party_ambiguous:2' })
  })
})

describe('outbound request status type matches the ACK statuses written by the schema paths', () => {
  it('includes every ACK and business response status', () => {
    const written = [
      'syntax_accepted', 'syntax_rejected', 'application_accepted', 'application_rejected',
      'functional_rejected', 'confirmed', 'business_response_received',
    ] satisfies OutboundRequestStatus[]
    expect(written).toHaveLength(7)
  })
})
