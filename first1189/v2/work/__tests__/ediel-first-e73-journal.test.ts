import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { sendGenericFencedEdielEmail } from '@/lib/ediel/transport/outboundAttempt'
import { SmtpDeliveryUncertainError } from '@/lib/ediel/transport/smtpOutcome'

const io = vi.hoisted(() => ({ rpc: vi.fn(), provider: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/email/sendEdielEmail', () => ({
  sendEdielEmail: async (_input: unknown, entry: { beforeProviderCall: (binding: object) => Promise<void> }) => {
    await entry.beforeProviderCall({ to: 'recipient@example.invalid' })
    io.provider()
  },
}))
beforeEach(() => { vi.clearAllMocks() })
const denied = { status: 403, data: null, error: { code: '42501', message: 'first_e73_owner_consent_required' } }
type Options = { changed?: Partial<EdielMessageRow>; enter?: object; lost?: 'enter' | 'release'; badRelease?: boolean }
function run(options: Options = {}) {
  io.rpc.mockImplementation(async (_name, { p_input: input }) => {
    if (input.action === options.lost) throw denied.error
    if (input.action === 'enter') return options.enter ?? denied
    if (input.action === 'release') return { data: { proceed: true, state: options.badRelease ? 'entered' : 'released' }, error: null }
    return { data: { proceed: true }, error: null }
  })
  const message = {
    id: 'm', company_id: 'c', raw_payload: 'fixture', direction: 'outbound',
    message_family: 'UTILTS', message_code: 'E73', environment: 'production', ...options.changed,
  } as EdielMessageRow
  return sendGenericFencedEdielEmail({ to: 'recipient@example.invalid', subject: 'fixture' }, {
    message, actorUserId: 'actor', mimeMode: 'attachment', payload: Buffer.from('fixture'), encoding: 'latin1',
  })
}
function expectJournal(last: 'observe' | 'release') {
  expect(io.provider).not.toHaveBeenCalled()
  const entries = io.rpc.mock.calls.map(([name, { p_input: entry }]) => {
    expect(name).toBe('gridex_ediel_transport_attempt_v1')
    return entry
  })
  expect(new Set(entries.map(row => row.attemptId)).size).toBe(1)
  expect(entries.map(row => row.action)).toEqual(['prepare', 'enter', last])
}
it('requires a confirmed release on a definitive first E73 denial', async () => {
  await expect(run()).rejects.toBe(denied.error)
  expectJournal('release')
})
const held: Options[] = [
  { changed: { environment: 'test' } }, { changed: { direction: 'inbound' } },
  { changed: { message_family: 'APERAK' } }, { changed: { message_code: 'ERR' } },
  { enter: { ...denied, status: 500 } }, { enter: { ...denied, data: {} } },
  { enter: { ...denied, error: { ...denied.error, code: 'P0001' } } },
  { enter: { ...denied, error: { ...denied.error, message: 'other' } } }, { lost: 'enter' },
]
it.each(held)('keeps an ambiguous or unrelated refusal under review %#', async options => {
  await expect(run(options)).rejects.toBeInstanceOf(SmtpDeliveryUncertainError)
  expectJournal('observe')
})
it('never treats a lost or malformed release as conclusive', async () => {
  for (const options of [{ lost: 'release' } as const, { badRelease: true }]) {
    vi.clearAllMocks()
    await expect(run(options)).rejects.toBeInstanceOf(SmtpDeliveryUncertainError)
    expectJournal('release')
  }
})
