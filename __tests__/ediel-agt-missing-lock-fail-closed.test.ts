// local/054: real preparation + installed PostgREST builder; synthetic fetch/gate/transport ports.
// No actual DB, transport, native acceptance or whole-action rollback is proved here.
import { PostgrestClient } from '@supabase/postgrest-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))

type Row = Record<string, unknown>
type Phase = 'read'
type Request = { table: string; method: string; projection: string | null; accept: string | null; prefer: string | null; filters: Array<[string, string]>; payload: Row | null }
const io = vi.hoisted(() => ({
  client: null as unknown,
  events: [] as string[], rows: [] as Row[], requests: [] as Request[],
  errors: {} as Partial<Record<Phase, { code: string; message: string }>>,
  noLock: false, foreignLock: false,
  createFailure: '', expireDuringCreate: false, releaseDuringCreate: false,
  builderFailure: false, updateFailure: false, waiting: false, unknown: false, tgt: false,
  gate: vi.fn(), certificate: vi.fn(), encrypt: vi.fn(),
}))
const definition = () => ({ suite: 'PRODAT', messageFamily: 'PRODAT', messageCode: 'Z03', approvalVersion: 'synthetic',
  scenario: io.waiting ? 'portal_sends' : 'actor_sends_and_receives_ack', title: 'Synthetic lock test', purpose: 'Unit isolation', notes: [], expectedSteps: [] })
vi.mock('@/lib/supabase/service', () => ({ get supabaseService() { return io.client } }))
vi.mock('@/lib/ediel/db', () => ({ createEdielTestRun: async (input: Row) => {
  io.events.push('create')
  if (io.createFailure) throw Object.assign(new Error(io.createFailure), { code: '55P03' })
  // The database takes the lock with the run (proved in ediel-agt-run-lock-sql).
  if (!io.tgt && !io.noLock) io.rows.push({ id: 'lock-own', company_id: io.foreignLock ? 'company-other' : 'company-own', active_test_run_id: 'run-own', released_at: null, expires_at: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString() })
  if (io.expireDuringCreate) vi.setSystemTime(Date.now() + 3 * 60 * 60 * 1000)
  if (io.releaseDuringCreate) io.rows.forEach(row => { row.released_at = new Date().toISOString() })
  return { id: 'run-own', company_id: 'company-own', status: 'running', environment_type: input.environmentType }
} }))
vi.mock('@/lib/ediel/testing/agtRegistry', () => ({ getEdielAgtTestCaseByCode: () => io.unknown || io.tgt ? null : definition() }))
vi.mock('@/lib/ediel/testing/tgtRegistry', () => ({ getEdielTgtTestCaseByCode: () => io.tgt ? definition() : null }))
vi.mock('@/lib/ediel/testing/agtEngine', () => ({ createEdielSupplierAgtOutboundCommand: async () => {
  io.events.push('draft')
  if (io.builderFailure) throw new Error('synthetic builder failure')
  return { id: 'message-own', raw_payload: 'SYNTHETIC', message_standard: 'edifact', mime_type: 'text/plain', file_name: 'synthetic.edi' }
} }))
vi.mock('@/lib/ediel/core/messageBuilder', () => ({ preflightEdielPayload: () => ({ ok: true, family: 'PRODAT', code: 'Z03' }) }))
vi.mock('@/lib/ediel/transport/smime', () => ({ createSmimeEncryptedPayloadReference: io.encrypt }))
vi.mock('@/lib/ediel/security/outboundRecipientCertificate', () => ({ resolveOutboundRecipientCertificate: io.certificate, routeReceiverSubaddress: () => null }))
vi.mock('@/lib/ediel/testing/environmentGate', () => ({ assertEdielEnvironmentGate: io.gate }))
import { prepareEdielTestRunTransportMetadata } from '@/lib/ediel/testing/testRunTransportMetadata'

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
function fault(code: string, message = 'synthetic lock denial') {
  return response({ code, message, details: null, hint: null }, code === 'PGRST116' ? 406 : 400)
}
function matches(row: Row, filters: URLSearchParams) {
  for (const [field, expression] of filters) {
    if (['select', 'order', 'limit'].includes(field)) continue
    const dot = expression.indexOf('.'), op = expression.slice(0, dot), value = expression.slice(dot + 1)
    if (op === 'eq') { if (row[field] == null || String(row[field]) !== value) return false }
    else if (op === 'is' && value === 'null') { if (row[field] !== null) return false }
    else if (op === 'gt') { if (row[field] == null || !(String(row[field]) > value)) return false }
    else throw new Error(`Unexpected lock predicate ${field}:${expression}`)
  }
  return true
}
function client() {
  return new PostgrestClient('http://synthetic.invalid/rest/v1', { retry: false, fetch: async (input, init = {}) => {
    const url = new URL(String(input)), table = url.pathname.split('/').at(-1)!, method = init.method ?? 'GET'
    const headers = new Headers(init.headers), payload = init.body ? JSON.parse(String(init.body)) as Row : null
    io.requests.push({ table, method, projection: url.searchParams.get('select'), accept: headers.get('accept'), prefer: headers.get('prefer'), filters: [...url.searchParams], payload })
    if (table === 'ediel_route_profiles') return response([])
    if (table === 'ediel_test_runs') {
      io.events.push('run-update')
      return io.updateFailure ? fault('42501', 'synthetic update denial') : response({ id: 'run-own', company_id: 'company-own', ...payload })
    }
    if (table !== 'ediel_test_run_locks') throw new Error(`Unexpected mocked table ${table}`)
    io.events.push('read')
    if (io.errors.read) return fault(io.errors.read.code, io.errors.read.message)
    let affected = io.rows.filter(row => matches(row, url.searchParams))
    if (method !== 'GET') throw new Error('The lock belongs to the database')
    const projection = url.searchParams.get('select')
    if (projection && projection !== '*') affected = affected.map(row => Object.fromEntries(projection.split(',').map(key => [key, row[key] ?? null])))
    if (headers.get('accept') === 'application/vnd.pgrst.object+json') return affected.length === 1 ? response(affected[0]) : fault('PGRST116')
    return response(affected)
  } })
}
const prepare = (change: Partial<Parameters<typeof prepareEdielTestRunTransportMetadata>[0]> = {}) => prepareEdielTestRunTransportMetadata({
  companyId: 'company-own', actorUserId: 'actor-own', testSuite: 'PRODAT', roleCode: 'supplier', testCaseCode: 'SYNTHETIC', environment: 'test', environmentType: 'agt_test', encryptionMode: 'none', ...change,
})
const count = (event: string) => io.events.filter(value => value === event).length
function noPreparation() { expect(count('draft')).toBe(0); expect(count('run-update')).toBe(0); expect(io.encrypt).not.toHaveBeenCalled() }
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-06T12:00:00Z'))
  vi.clearAllMocks(); io.events = []; io.rows = []; io.requests = []; io.errors = {}
  io.createFailure = ''; io.noLock = false; io.foreignLock = false
  io.expireDuringCreate = false; io.releaseDuringCreate = false; io.builderFailure = false; io.updateFailure = false
  io.waiting = false; io.unknown = false; io.tgt = false
  io.gate.mockResolvedValue(undefined)
  io.certificate.mockResolvedValue({ publicCertificatePem: 'SYNTHETIC-NOT-A-CERT', fingerprintSha256: 'synthetic' })
  io.encrypt.mockResolvedValue({ encryptedPayloadRef: 'synthetic-ref', encryptedPayloadSha256: 'synthetic-hash', encryptedPayloadLength: 1 })
  io.client = client()
})
afterEach(() => vi.useRealTimers())

it.each(['42P01', '42703', 'PGRST204', 'PGRST205', '42501'])('stops before drafting when the lock cannot be read, %s', async code => {
  io.errors.read = { code, message: 'synthetic read failure' }
  await expect(prepare({ encryptionMode: 'smime' })).rejects.toMatchObject({ code })
  expect(count('create')).toBe(1); noPreparation()
})
it('explains an already active test and drafts nothing', async () => {
  io.createFailure = 'agt_test_already_active'
  await expect(prepare()).rejects.toThrow('redan aktivt'); expect(io.rows).toEqual([]); noPreparation()
})
it('keeps another start failure as it is, and leaves no lock behind', async () => {
  io.createFailure = 'synthetic create failure'
  await expect(prepare()).rejects.toMatchObject({ message: 'synthetic create failure', code: '55P03' }); expect(io.rows).toEqual([]); noPreparation()
})
it.each(['noLock', 'foreignLock', 'expireDuringCreate', 'releaseDuringCreate'] as const)('rejects a run without its own active lock, %s, before drafting', async condition => {
  io[condition] = true; await expect(prepare()).rejects.toThrow('kunde inte verifieras'); expect(count('create')).toBe(1); noPreparation()
})
it('verifies the scoped lock before draft and encryption', async () => {
  const run = await prepare({ encryptionMode: 'smime' })
  expect(run.id).toBe('run-own'); expect(io.events).toEqual(['create', 'read', 'draft', 'run-update'])
  expect(io.encrypt).toHaveBeenCalledOnce()
  const read = io.requests.find(value => value.table === 'ediel_test_run_locks')!
  expect(Object.fromEntries(read.filters)).toEqual({ select: 'id', limit: '2', company_id: 'eq.company-own', active_test_run_id: 'eq.run-own', released_at: 'is.null', expires_at: `gt.${new Date().toISOString()}` })
})
it('verifies the lock before the inbound/waiting run metadata update', async () => {
  io.waiting = true; await prepare(); expect(io.events).toEqual(['create', 'read', 'run-update'])
})
it('keeps the lock on later builder and metadata failures, while the run is still active', async () => {
  io.builderFailure = true; await expect(prepare()).rejects.toThrow('builder failure'); expect(io.rows[0].released_at).toBeNull(); expect(count('run-update')).toBe(0)
  io.rows = []; io.builderFailure = false; io.updateFailure = true
  await expect(prepare()).rejects.toMatchObject({ code: '42501' }); expect(io.rows[0].released_at).toBeNull()
})
it.each(['tgt_test', 'bilateral_test', 'production'] as const)('preserves %s without AGT lock IO', async environmentType => {
  io.tgt = environmentType === 'tgt_test'; const run = await prepare({ environmentType, environment: environmentType === 'production' ? 'production' : 'test' }); expect(run.environment_type).toBe(environmentType); expect(io.requests.filter(value => value.table === 'ediel_test_run_locks')).toEqual([])
})
it.each(['test', 'production-like test'])('preserves legacy %s as TGT without AGT locking', async environmentType => {
  io.tgt = true; const run = await prepare({ environmentType }); expect(run.environment_type).toBe('tgt_test'); expect(io.requests.filter(value => value.table === 'ediel_test_run_locks')).toEqual([])
})
it('keeps environment denial before acquisition or creation', async () => {
  io.gate.mockRejectedValue(new Error('synthetic gate denial')); await expect(prepare()).rejects.toThrow('gate denial'); expect(count('read')).toBe(0); expect(count('create')).toBe(0)
})
it('keeps recipient rejection before acquisition or creation', async () => {
  io.certificate.mockRejectedValue(new Error('synthetic recipient denial')); await expect(prepare({ encryptionMode: 'smime' })).rejects.toThrow('recipient denial'); expect(count('read')).toBe(0); expect(count('create')).toBe(0)
})
it('keeps unknown registry case denial before all lock IO', async () => {
  io.unknown = true; await expect(prepare()).rejects.toThrow('Okänt'); expect(io.gate).not.toHaveBeenCalled(); expect(count('read')).toBe(0); expect(count('create')).toBe(0)
})
