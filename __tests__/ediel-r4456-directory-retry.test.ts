// r4456: TR.12, TR.15
// Katalogen svarar inte: posten väntar i kön och provas igen. Utkorgens riktiga arbetare körs mot en låtsad
// databas som håller posten till not_before, som databasens egen spärr gör. Bara ruttkontrollens svar är givet.
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), sendSmtp: vi.fn(), get: vi.fn(), blocker: null as string | null, waitError: null as unknown }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.get }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: io.sendSmtp }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true }) }))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: async () => null }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: async () => ({ ok: !io.blocker, blocker: io.blocker, fingerprint: 'fixture' }) }))
vi.mock('@/lib/ediel/outbox/projectSentSources', () => ({ projectSentEdielSourceState: async () => undefined }))
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { SmtpDeliveryUncertainError } from '@/lib/ediel/transport/smtpOutcome'

const DOWN = 'receiver_certificate_directory_unavailable'
const message = { id: 'own-message', company_id: 'own-company', environment: 'production', direction: 'outbound', message_family: 'PRODAT', message_code: 'Z03', status: 'queued',
  receiver_ediel_id: '22222', transaction_reference: 'REF1', raw_payload: 'synthetic' }
let row: Row, waits: Row[], now: number

beforeEach(() => {
  vi.clearAllMocks(); io.blocker = null; io.waitError = null; waits = []; now = Date.parse('2026-12-22T12:00:00Z')
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(now)
  row = { id: 'own-outbox', company_id: 'own-company', environment: 'production', ediel_message_id: 'own-message', status: 'queued', attempts: 1 }
  io.get.mockImplementation(async () => ({ ...structuredClone(message), ...(io.sendSmtp.mock.calls.length ? { status: 'sent', message_sent_at: new Date(now).toISOString() } : {}) }))
  io.rpc.mockImplementation(async (name: string) => {
    if (name !== 'gridex_take_ediel_smtp_token_v1') throw Error(`undeclared_rpc:${name}`)
    waits = []; return { data: { allowed: true, retryAfterSeconds: 0 }, error: null }
  })
  io.sendSmtp.mockImplementation(async () => ({ accepted: ['mottagare@example.invalid'], rejected: [], messageId: 'smtp-1', dispatchObservedAt: new Date(now).toISOString(), delivery: 'new_acceptance' }))
  io.from.mockImplementation((table: string) => {
    if (table === 'ediel_send_locks') return { select: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }) }
    if (table === 'ediel_smtp_throttle_waits') return { upsert: async (value: Row, options: unknown) => { expect(options).toEqual({ onConflict: 'outbox_id' }); if (!io.waitError) waits = [value]; return { error: io.waitError } } }
    if (table !== 'ediel_outbox') throw Error(`undeclared_table:${table}`)
    const filters: Array<[string, unknown]> = []; let patch: Row | null = null
    const result = () => {
      if (!filters.every(([key, value]) => (row[key] ?? null) === value)) return { data: null, error: null }
      if (patch) Object.assign(row, patch)
      return { data: structuredClone(row), error: null }
    }
    const q = { select: () => q, eq: (key: string, value: unknown) => { filters.push([key, value]); return q }, is: (key: string, value: unknown) => { filters.push([key, value]); return q },
      update: (value: Row) => { patch = value; return q }, maybeSingle: async () => result(), then: (resolve: (value: ReturnType<typeof result>) => void) => resolve(result()) }
    return q
  })
  for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined)
})

/** One run of the queue: only a queued row that is past its wait is claimed. */
async function run(minutes: number) {
  now += minutes * 60_000; vi.setSystemTime(now)
  if (row.status !== 'queued' || waits.some(wait => now < Date.parse(String(wait.not_before)))) return 'not claimed'
  Object.assign(row, { status: 'sending', locked_by: 'worker', locked_at: new Date(now).toISOString(), current_send_attempt_id: `attempt-${now}` })
  return (await sendOutboxItem({ actorUserId: 'worker', outboxItemId: 'own-outbox', workerId: 'worker', alreadyClaimed: true })).status
}

it('down twice and then up: the row waits between the tries and is sent exactly once, unchanged', async () => {
  io.blocker = DOWN
  expect(await run(0)).toBe('blocked')
  expect(row).toMatchObject({ status: 'queued', last_error: DOWN, locked_at: null, locked_by: null })
  expect(waits).toEqual([{ outbox_id: 'own-outbox', company_id: 'own-company', environment: 'production', counterparty: 'ediel:22222', not_before: '2026-12-22T12:15:00.000Z' }])
  expect(await run(1)).toBe('not claimed')
  expect(await run(14)).toBe('blocked')
  io.blocker = null
  expect(await run(5)).toBe('not claimed')
  expect(await run(10)).toBe('sent')
  expect(await run(60)).toBe('not claimed')
  expect(io.sendSmtp).toHaveBeenCalledTimes(1)
  expect(io.sendSmtp.mock.calls[0][0]).toEqual(message)
})
it('down all the time: nothing is sent and the row stays visible with its reason', async () => {
  io.blocker = DOWN
  for (let tries = 0; tries < 8; tries += 1) { expect(await run(15)).toBe('blocked'); expect(row).toMatchObject({ status: 'queued', last_error: DOWN }) }
  expect(io.sendSmtp).not.toHaveBeenCalled()
})
it.each(['receiver_certificate_status_revoked', 'certificate_missing', 'receiver_certificate_expired', 'receiver_certificate_not_found'])('%s is still blocked, without a new try', async reason => {
  io.blocker = reason
  expect(await run(0)).toBe('blocked')
  expect(row).toMatchObject({ status: 'blocked', last_error: reason }); expect(waits).toEqual([]); expect(await run(60)).toBe('not claimed')
})
it('is blocked when the wait cannot be saved, so it never spins in the queue', async () => {
  io.blocker = DOWN; io.waitError = { message: 'synthetic outage' }
  expect(await run(0)).toBe('blocked'); expect(row).toMatchObject({ status: 'blocked', last_error: DOWN }); expect(io.sendSmtp).not.toHaveBeenCalled()
})
it('down first in the transport itself, before anything is sent: waits, and is then sent once', async () => {
  io.sendSmtp.mockRejectedValueOnce(new Error(DOWN))
  expect(await run(0)).toBe('blocked')
  expect(row).toMatchObject({ status: 'queued', last_error: DOWN, locked_at: null, locked_by: null }); expect(waits).toHaveLength(1)
  expect(await run(14)).toBe('not claimed')
  io.sendSmtp.mockClear()
  expect(await run(1)).toBe('sent'); expect(io.sendSmtp).toHaveBeenCalledTimes(1)
})
it('down in the transport and the wait cannot be saved: failed as before, never tried at once', async () => {
  io.sendSmtp.mockRejectedValueOnce(new Error(DOWN)); io.waitError = { message: 'synthetic outage' }
  expect(await run(0)).toBe('failed'); expect(row).toMatchObject({ status: 'failed', last_error: DOWN })
})
it('another fault in the transport is failed and does not wait', async () => {
  io.sendSmtp.mockRejectedValueOnce(new Error('synthetic fault'))
  expect(await run(0)).toBe('failed'); expect(row).toMatchObject({ status: 'failed', last_error: 'synthetic fault' }); expect(waits).toEqual([])
})
it('an uncertain delivery that names the directory is never tried again', async () => {
  io.sendSmtp.mockRejectedValueOnce(new SmtpDeliveryUncertainError(DOWN))
  expect(await run(0)).toBe('delivery_uncertain'); expect(row.status).toBe('delivery_uncertain'); expect(waits).toEqual([])
})
