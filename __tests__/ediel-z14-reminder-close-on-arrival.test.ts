// ediel-rule: Z04L-FRIST
// ediel-defect: C1-Z04-BEVAKNING
// När en matchad Z14 kommer via inkommande post stänger det riktiga
// statusflödet den interna Z14-påminnelsen för utskicket, inom bolaget.
// Den här filen visar inkopplingen; SQL-funktionen och idempotensen visas i
// ediel-z04l-z14-bevakning.test.ts. Deklarerade portar: tabeller i minnet,
// tenant-aktör, mottagning, dubblettuppslag och Z14-födelseprofil.
import { beforeEach, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ rows: {} as Record<string, Record<string, unknown>[]>, rpc: [] as Array<[string, Record<string, unknown>]> }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name: string, args: Record<string, unknown>) => { db.rpc.push([name, args]); return { data: name === 'gridex_ediel_close_z14_reminder_v1' ? 1 : null, error: null } },
  from: (table: string) => {
    let op: 'select' | 'update' | 'insert' = 'select', patch: Record<string, unknown> = {}
    const filters: ((r: Record<string, unknown>) => boolean)[] = []
    const q: Record<string, unknown> = {}
    const exec = () => {
      const rows = db.rows[table] ??= []
      if (op === 'update') { const hit = rows.filter(r => filters.every(f => f(r))); hit.forEach(r => Object.assign(r, patch)); return { data: hit, error: null } }
      if (op === 'insert') { const list = (Array.isArray(patch) ? patch : [patch]).map((p, i) => ({ id: `${table}-${rows.length + i}`, ...p })); rows.push(...list); return { data: list.length === 1 ? list[0] : list, error: null } }
      return { data: rows.filter(r => filters.every(f => f(r))), error: null }
    }
    Object.assign(q, { select: () => q, limit: () => q, order: () => q,
      eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return q }, is: (c: string, v: unknown) => { filters.push(r => (r[c] ?? null) === v); return q },
      in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return q },
      not: (c: string, o: string, v: unknown) => { const list = Array.isArray(v) ? v.map(String) : String(v).replace(/[()"]/g, '').split(','); filters.push(r => o !== 'in' || !list.includes(String(r[c]))); return q },
      update: (p: Record<string, unknown>) => { op = 'update'; patch = p; return q }, insert: (p: Record<string, unknown>) => { op = 'insert'; patch = p; return q },
      upsert: (p: Record<string, unknown>) => { op = 'insert'; patch = p; return q },
      maybeSingle: async () => { const r = exec(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: null } },
      single: async () => { const r = exec(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: null } },
      then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => Promise.resolve(exec()).then(ok, err) })
    return q
  },
} }))
vi.mock('@/lib/ediel/services/authorization', () => ({ assertEdielTenantActor: async () => undefined }))
vi.mock('@/lib/ediel/inbound/receptions', () => ({ recordInboundReception: async () => ({ first: true }), requireFirstReception: () => undefined }))
vi.mock('@/lib/ediel/core/dedupe', async (orig) => ({ ...(await orig<object>()), findInboundDuplicateByCanonicalIdentity: async () => null }))
// The Z14 birth profile reads rule-pack evidence from the database; it is a declared empty port here.
vi.mock('@/lib/inbound-mail/permissionReportingBirthProfile', () => ({ resolvePermissionReportingBirthProfile: async () => null }))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({ createInboundMailTask: async () => 'task' }))
vi.spyOn(console, 'warn').mockImplementation(() => undefined)

import { applySafeInboundStatusUpdate } from '@/lib/inbound-mail/inboundStatusUpdater'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { permissionAckMessage } from './fixtures/prodat-permission-ack'

const input = (code: string) => ({ companyId: 'company', environment: 'test' as const, parsed: parseEdifactPayload(permissionAckMessage(code).raw_payload!),
  actorUserId: 'actor', parseResultId: 'parse', inboundEmailMessageId: 'mail',
  outboundMatch: { status: 'matched', entityType: 'outbound_request', entityId: 'outbound-z13', reasons: [], candidates: [{ outbound_request_id: 'outbound-z13', source_type: null, source_id: null }] } as never,
  meteringPointMatch: { status: 'missing', entityId: null, reasons: [], candidates: [] } as never })

beforeEach(() => {
  db.rpc = []
  db.rows = {
    outbound_requests: [{ id: 'outbound-z13', company_id: 'company', status: 'application_accepted', message_code: 'Z13', source_type: null, source_id: null }],
    inbound_email_messages: [{ id: 'mail', company_id: 'company', environment: 'test', received_at: '2027-01-11T10:00:00Z' }],
    ediel_messages: [], ediel_message_events: [], inbound_mail_tasks: [], metering_permissions: [],
  }
})

it('en matchad Z14 stänger påminnelsen för just det utskicket och bolaget', async () => {
  await applySafeInboundStatusUpdate(input('Z14'))
  expect(db.rows.outbound_requests[0].status).toBe('business_response_received')
  expect(db.rpc.filter(([name]) => name === 'gridex_ediel_close_z14_reminder_v1')).toEqual([
    ['gridex_ediel_close_z14_reminder_v1', expect.objectContaining({ p_company_id: 'company', p_request_id: 'outbound-z13' })],
  ])
})

it('ett annat PRODAT-svar rör inte Z14-påminnelsen', async () => {
  await applySafeInboundStatusUpdate(input('Z15'))
  expect(db.rpc.filter(([name]) => name === 'gridex_ediel_close_z14_reminder_v1')).toEqual([])
})
