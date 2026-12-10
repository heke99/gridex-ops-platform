// ediel-defect: D-3-UTILTS-MAIL-WRITER
// The mail stage never writes metering values. A matched non-E66 UTILTS used to
// reach a second writer that stored the first QTY as a current value for the
// point's owner, with DTM read as UTC. E30/E66 values have one canonical writer
// after storage; a message without one (S02 answering an E73, or a policy that
// cannot be resolved) is held for an operator, also when no customer is resolved.
// Declared ports: in-memory Supabase tables, tenant actor, reception and duplicate lookups.
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ rows: {} as Record<string, Row[]>, ids: 0 }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  let op: 'select' | 'update' | 'insert' | 'upsert' = 'select', patch: Row | Row[] = {}
  let conflictKeys: string[] = []
  const filters: ((r: Row) => boolean)[] = []
  const q: Record<string, unknown> = {}
  const exec = () => {
    const rows = db.rows[table] ??= []
    if (op === 'update') { const hit = rows.filter(r => filters.every(f => f(r))); hit.forEach(r => Object.assign(r, patch)); return { data: hit, error: null } }
    if (op === 'insert' || op === 'upsert') {
      const list = (Array.isArray(patch) ? patch : [patch]).map((p): Row => ({ id: `00000000-0000-4000-8000-${String(++db.ids).padStart(12, '0')}`, ...p }))
      const fresh = op === 'upsert' ? list.filter(row => !rows.some(other => conflictKeys.every(key => other[key] === row[key]))) : list
      rows.push(...fresh)
      return { data: fresh.length === 1 ? fresh[0] : fresh, error: null }
    }
    return { data: rows.filter(r => filters.every(f => f(r))), error: null }
  }
  Object.assign(q, {
    select: () => q, limit: () => q, order: () => q,
    eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return q },
    in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return q },
    contains: (c: string, v: Row) => { filters.push(r => Object.entries(v).every(([k, item]) => (r[c] as Row | undefined)?.[k] === item)); return q },
    update: (p: Row) => { op = 'update'; patch = p; return q },
    insert: (p: Row | Row[]) => { op = 'insert'; patch = p; return q },
    upsert: (p: Row | Row[], options: { onConflict: string }) => { op = 'upsert'; patch = p; conflictKeys = options.onConflict.split(','); return q },
    maybeSingle: async () => { const r = exec(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: null } },
    then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => Promise.resolve(exec()).then(ok, err),
  })
  return q
} } }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/inbound/receptions', () => ({ recordInboundReception: async () => ({ first: true }), requireFirstReception: () => undefined }))
vi.mock('@/lib/ediel/core/dedupe', async orig => ({ ...(await orig<object>()), findInboundDuplicateByCanonicalIdentity: async () => null }))
// The real decision, observed: which admission date the policy is resolved on.
vi.mock('@/lib/ediel/utilts/inboundBusinessOutcome', async orig => {
  const actual = await orig<typeof import('@/lib/ediel/utilts/inboundBusinessOutcome')>()
  return { ...actual, receivedUtiltsHasCanonicalMeteringWriter: vi.fn(actual.receivedUtiltsHasCanonicalMeteringWriter) }
})

import { applySafeInboundStatusUpdate } from '@/lib/inbound-mail/inboundStatusUpdater'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { s02PlanningFixture } from './helpers/utiltsS02PlanningFixture'
import { receivedUtiltsHasCanonicalMeteringWriter } from '@/lib/ediel/utilts/inboundBusinessOutcome'

const COMPANY = '00000000-0000-4000-8000-0000000000e1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000e2'
const s02Wire = s02PlanningFixture({ company: COMPANY, transactions: [{ reference: 'S02-OWN', point: '735999260731000007', quantity: 111 }] }).raw_payload as string
const e30Wire = s02Wire.replace('BGM+S02:SVK:260', 'BGM+E30:SVK:260').replace('23-DDQ-S02-S', '23-MDR-E30-S')
const e73Request = { outbound_request_id: 'outbound-e73', customer_id: CUSTOMER, site_id: 'site-1', metering_point_id: 'point-1',
  grid_owner_id: 'grid-owner-1', source_type: 'grid_owner_data_request', source_id: 'data-request-1' }
const input = (wire: string, candidate: Row = e73Request, pointMatched = true) => ({
  companyId: COMPANY, environment: 'test', parsed: parseEdifactPayload(wire), actorUserId: 'actor', parseResultId: 'parse', inboundEmailMessageId: 'mail',
  outboundMatch: { status: 'matched', entityType: 'outbound_request', entityId: 'outbound-e73', confidence: 1, reasons: [], candidates: [candidate] } as never,
  meteringPointMatch: (pointMatched
    ? { status: 'matched', entityType: 'metering_point', entityId: 'point-1', confidence: 1, reasons: [], candidates: [{ id: 'point-1', customer_id: CUSTOMER, site_id: 'site-1' }] }
    : { status: 'missing', entityType: null, entityId: null, confidence: 0, reasons: [], candidates: [] }) as never,
})

beforeEach(() => {
  db.rows = {
    outbound_requests: [{ id: 'outbound-e73', company_id: COMPANY, status: 'sent', message_code: 'E73', source_type: 'grid_owner_data_request', source_id: 'data-request-1' }],
    grid_owner_data_requests: [{ id: 'data-request-1', company_id: COMPANY, status: 'sent' }],
    inbound_email_messages: [{ id: 'mail', company_id: COMPANY, environment: 'test', received_at: '2026-10-01T20:00:00Z' }],
    ediel_messages: [], ediel_message_events: [], metering_values: [], customer_operation_tasks: [], ediel_manual_review_items: [],
  }
})

it('an S02 answer to an E73 writes no metering value and is held for an operator', async () => {
  const request = input(s02Wire)
  expect([request.parsed.messageFamily, request.parsed.messageCode]).toEqual(['UTILTS', 'S02'])
  expect(request.parsed.quantities.some(quantity => quantity.value !== null)).toBe(true)

  await applySafeInboundStatusUpdate(request)

  expect(db.rows.metering_values).toEqual([])
  // The original is stored for the canonical UTILTS processor, and the request records the answer.
  expect(db.rows.ediel_messages).toEqual([expect.objectContaining({ message_family: 'UTILTS', message_code: 'S02', status: 'received' })])
  expect(db.rows.outbound_requests[0].status).toBe('business_response_received')
  // Steg 8: S1 is transport only; the data request's business state is S2's (no S1 write).
  expect(db.rows.grid_owner_data_requests[0].status).toBe('sent')
  expect(db.rows.customer_operation_tasks).toEqual([expect.objectContaining({
    company_id: COMPANY, customer_id: CUSTOMER, site_id: 'site-1', metering_point_id: 'point-1',
    task_type: 'ediel_utilts_meter_value_review', status: 'open',
    metadata: expect.objectContaining({
      holdReason: 'utilts_no_canonical_metering_writer', messageCode: 'S02', inboundEdielMessageId: db.rows.ediel_messages[0].id,
      outbound: expect.objectContaining({ source_type: 'grid_owner_data_request', source_id: 'data-request-1' }),
    }),
  })])

})

it('holds without a resolved customer in the company-level review queue', async () => {
  const { customer_id: _customer, site_id: _site, ...withoutCustomer } = e73Request
  void _customer; void _site
  await applySafeInboundStatusUpdate(input(s02Wire, withoutCustomer, false))

  expect(db.rows.metering_values).toEqual([])
  expect(db.rows.customer_operation_tasks).toEqual([])
  expect(db.rows.ediel_manual_review_items).toEqual([expect.objectContaining({
    company_id: COMPANY, ediel_message_id: db.rows.ediel_messages[0].id, issue_type: 'ediel_utilts_meter_value_review', status: 'open',
  })])
})

it('a matched E30 leaves its values to the canonical writer without a hold', async () => {
  const request = input(e30Wire)
  expect([request.parsed.messageFamily, request.parsed.messageCode, request.parsed.applicationReference]).toEqual(['UTILTS', 'E30', '23-MDR-E30-S'])

  await applySafeInboundStatusUpdate(request)

  expect(db.rows.metering_values).toEqual([])
  expect(db.rows.ediel_messages).toEqual([expect.objectContaining({ message_code: 'E30', status: 'received' })])
  expect(db.rows.customer_operation_tasks).toEqual([])
  expect(db.rows.ediel_manual_review_items).toEqual([])
})

it('fails closed: an E30 whose canonical policy cannot be resolved is held', async () => {
  // An S02 application reference cannot carry E30, so no canonical writer is proven.
  await applySafeInboundStatusUpdate(input(s02Wire.replace('BGM+S02:SVK:260', 'BGM+E30:SVK:260')))

  expect(db.rows.metering_values).toEqual([])
  expect(db.rows.customer_operation_tasks).toEqual([expect.objectContaining({
    task_type: 'ediel_utilts_meter_value_review', metadata: expect.objectContaining({ messageCode: 'E30', holdReason: 'utilts_no_canonical_metering_writer' }),
  })])
})

it('resolves the policy on the reception date in Stockholm, as the canonical processor does', async () => {
  // Received 00:30 Stockholm time on 2 October; today's date is irrelevant.
  db.rows.inbound_email_messages[0].received_at = '2026-10-01T22:30:00Z'
  vi.mocked(receivedUtiltsHasCanonicalMeteringWriter).mockClear()
  await applySafeInboundStatusUpdate(input(e30Wire))

  expect(vi.mocked(receivedUtiltsHasCanonicalMeteringWriter)).toHaveBeenCalledWith({
    messageCode: 'E30', applicationReference: '23-MDR-E30-S', referenceDate: '2026-10-02',
  })
  expect(db.rows.customer_operation_tasks).toEqual([])
})
