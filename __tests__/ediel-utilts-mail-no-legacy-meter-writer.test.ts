// ediel-defect: D-3-UTILTS-MAIL-WRITER
// The mail stage never writes metering values. A matched non-E66 UTILTS used to
// reach a second writer that stored the first QTY as a current value for the
// point's owner, with DTM read as UTC. E30/E66 values have one canonical writer
// after storage; a code without one (S02 answering an E73) is held for an operator.
// Declared ports: in-memory Supabase tables, tenant actor, reception and duplicate lookups, task factory.
import { beforeEach, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ rows: {} as Record<string, Record<string, unknown>[]>, tasks: [] as Record<string, unknown>[] }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  let op: 'select' | 'update' | 'insert' = 'select', patch: Record<string, unknown> = {}
  const filters: ((r: Record<string, unknown>) => boolean)[] = []
  const q: Record<string, unknown> = {}
  const exec = () => {
    const rows = db.rows[table] ??= []
    if (op === 'update') { const hit = rows.filter(r => filters.every(f => f(r))); hit.forEach(r => Object.assign(r, patch)); return { data: hit, error: null } }
    if (op === 'insert') {
      const list = (Array.isArray(patch) ? patch : [patch]).map((p, i) => ({ id: `${table}-${rows.length + i}`, ...p }))
      rows.push(...list)
      return { data: list.length === 1 ? list[0] : list, error: null }
    }
    return { data: rows.filter(r => filters.every(f => f(r))), error: null }
  }
  Object.assign(q, {
    select: () => q, limit: () => q, order: () => q,
    eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return q },
    in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return q },
    update: (p: Record<string, unknown>) => { op = 'update'; patch = p; return q },
    insert: (p: Record<string, unknown>) => { op = 'insert'; patch = p; return q },
    maybeSingle: async () => { const r = exec(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: null } },
    then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => Promise.resolve(exec()).then(ok, err),
  })
  return q
} } }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/inbound/receptions', () => ({ recordInboundReception: async () => ({ first: true }), requireFirstReception: () => undefined }))
vi.mock('@/lib/ediel/core/dedupe', async orig => ({ ...(await orig<object>()), findInboundDuplicateByCanonicalIdentity: async () => null }))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({ createInboundMailTask: async (task: Record<string, unknown>) => { db.tasks.push(task); return 'task' } }))

import { applySafeInboundStatusUpdate } from '@/lib/inbound-mail/inboundStatusUpdater'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { s02PlanningFixture } from './helpers/utiltsS02PlanningFixture'

const s02Wire = s02PlanningFixture({ company: 'company', transactions: [{ reference: 'S02-OWN', point: '735999260731000007', quantity: 111 }] }).raw_payload as string
const utilts = (code: 'S02' | 'E30') => parseEdifactPayload(code === 'S02' ? s02Wire : s02Wire.replace('BGM+S02:SVK:260', 'BGM+E30:SVK:260'))
const e73Request = { outbound_request_id: 'outbound-e73', customer_id: 'customer-1', site_id: 'site-1', metering_point_id: 'point-1',
  grid_owner_id: 'grid-owner-1', source_type: 'grid_owner_data_request', source_id: 'data-request-1' }
const input = (parsed: ReturnType<typeof utilts>) => ({ companyId: 'company', environment: 'test', parsed, actorUserId: 'actor', parseResultId: 'parse',
  inboundEmailMessageId: 'mail',
  outboundMatch: { status: 'matched', entityType: 'outbound_request', entityId: 'outbound-e73', confidence: 1, reasons: [], candidates: [e73Request] } as never,
  meteringPointMatch: { status: 'matched', entityType: 'metering_point', entityId: 'point-1', confidence: 1, reasons: [], candidates: [{ id: 'point-1', customer_id: 'customer-1', site_id: 'site-1' }] } as never })

beforeEach(() => {
  db.tasks = []
  db.rows = {
    outbound_requests: [{ id: 'outbound-e73', company_id: 'company', status: 'sent', message_code: 'E73', source_type: 'grid_owner_data_request', source_id: 'data-request-1' }],
    grid_owner_data_requests: [{ id: 'data-request-1', company_id: 'company', status: 'sent' }],
    inbound_email_messages: [{ id: 'mail', company_id: 'company', environment: 'test', received_at: '2026-10-01T20:00:00Z' }],
    ediel_messages: [], ediel_message_events: [], metering_values: [],
  }
})

it('an S02 answer to an E73 writes no metering value and is held for an operator', async () => {
  const parsed = utilts('S02')
  expect([parsed.messageFamily, parsed.messageCode]).toEqual(['UTILTS', 'S02'])
  expect(parsed.quantities.some(quantity => quantity.value !== null)).toBe(true)

  await applySafeInboundStatusUpdate(input(parsed))

  expect(db.rows.metering_values).toEqual([])
  // The original is stored for the canonical UTILTS processor, and the request records the answer.
  expect(db.rows.ediel_messages).toEqual([expect.objectContaining({ message_family: 'UTILTS', message_code: 'S02', status: 'received' })])
  expect(db.rows.outbound_requests[0].status).toBe('business_response_received')
  expect(db.rows.grid_owner_data_requests[0].status).toBe('received')
  expect(db.tasks).toEqual([expect.objectContaining({
    companyId: 'company', customerId: 'customer-1', siteId: 'site-1', meteringPointId: 'point-1',
    taskType: 'ediel_utilts_meter_value_review',
    metadata: expect.objectContaining({
      holdReason: 'utilts_no_canonical_metering_writer', messageCode: 'S02', inboundEdielMessageId: db.rows.ediel_messages[0].id,
      outbound: expect.objectContaining({ source_type: 'grid_owner_data_request', source_id: 'data-request-1' }),
    }),
  })])
})

it('a matched E30 leaves its values to the canonical writer without a hold', async () => {
  const parsed = utilts('E30')
  expect([parsed.messageFamily, parsed.messageCode]).toEqual(['UTILTS', 'E30'])

  await applySafeInboundStatusUpdate(input(parsed))

  expect(db.rows.metering_values).toEqual([])
  expect(db.rows.ediel_messages).toEqual([expect.objectContaining({ message_code: 'E30', status: 'received' })])
  expect(db.tasks).toEqual([])
})
