import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { sendCorrectionFencedEmail } from '@/lib/ediel/sources/correctionOutboundDispatch'
import { SmtpDeliveryUncertainError } from '@/lib/ediel/transport/smtpOutcome'

const io = vi.hoisted(() => ({ rpc: vi.fn(), provider: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/email/sendEdielEmail', () => ({
  sendEdielEmail: async (_input: unknown, entry: { beforeProviderCall: (binding: object) => Promise<void> }) => {
    await entry.beforeProviderCall({ to: 'receiver@example.invalid' })
    io.provider()
  },
}))

const denied = { code: 'P0001', message: 'ediel_registry_publication_held' }
const testDenied = { code: '23514', message: 'ediel_production_recipient_in_test' }
type Case = {
  error?: typeof denied
  status?: number
  data?: object
  pause?: 'enter' | 'prepare'
  lostEntry?: boolean
  lostRelease?: boolean
  malformedRelease?: boolean
  badWitness?: boolean
  environment?: 'test' | 'production'
  family?: string
  wrongAttempt?: boolean
}

beforeEach(() => { vi.clearAllMocks() })

function send(code: string, opt: Case = {}) {
  const sealed = code === 'Z08'
  const family = opt.family ?? (code === 'E73' ? 'UTILTS' : 'PRODAT')
  const message = {
    id: 'message', company_id: 'company', environment: opt.environment ?? 'production',
    raw_payload: 'fixture', direction: 'outbound', message_family: family, message_code: code,
  } as EdielMessageRow
  io.rpc.mockImplementation(async (_name, { p_input: i }) => {
    if (i.action === opt.pause) return { data: { scoped: true, proceed: false, state: 'platform_outbound_paused' }, error: null }
    if (i.action === 'prepare') return { data: { scoped: true, proceed: true, eventId: 'prepare' }, error: null }
    if (i.action === 'witness') {
      return { data: { scoped: true, eventId: i.eventId, witnessed: !(opt.badWitness && i.eventId === 'release') }, error: null }
    }
    if (i.action === 'enter') {
      if (opt.lostEntry) throw opt.error ?? denied
      return { status: opt.status ?? 400, error: opt.error ?? denied, data: opt.data ?? null }
    }
    if (i.action === 'release') {
      if (opt.lostRelease) throw new Error('response lost')
      const data = sealed
        ? { scoped: true, proceed: true, eventId: 'release', attemptId: opt.wrongAttempt ? 'wrong' : i.attemptId,
          kind: 'released', facts: { proof: 'entry_never_committed' } }
        : { proceed: true, state: 'released' }
      return { data: opt.malformedRelease ? { scoped: true, proceed: true, eventId: 'release' } : data, error: null }
    }
    return { data: { scoped: true, eventId: 'result', classification: 'uncertain' }, error: null }
  })
  return sendCorrectionFencedEmail({ to: 'receiver@example.invalid', subject: 'fixture' }, {
    message, actorUserId: 'actor', mimeMode: 'attachment', payload: Buffer.from('fixture'), encoding: 'latin1',
  })
}

function journal(code: string, release: boolean) {
  expect(io.provider).not.toHaveBeenCalled()
  const sealed = code === 'Z08'
  const calls = io.rpc.mock.calls
  expect(new Set(calls.map(([name]) => name))).toEqual(new Set([
    sealed ? 'gridex_outbound_dispatch_v1' : 'gridex_ediel_transport_attempt_v1',
  ]))
  const rows = calls.map(([, { p_input: input }]) => input)
  expect(new Set(rows.map(i => i.attemptId)).size).toBe(1)
  expect(rows[0].attemptId).toMatch(/^[a-f0-9-]{36}$/)
  expect(rows.map(i => i.action)).toEqual(sealed
    ? ['prepare', 'witness', 'enter', release ? 'release' : 'result', 'witness']
    : ['prepare', 'enter', release ? 'release' : 'observe'])
}

for (const code of ['Z03', 'Z13', 'Z08', 'E73']) {
  for (const error of [denied, { ...denied, message: 'ediel_registry_dispatch_decision_required' },
    { ...denied, message: 'ediel_registry_current_el_route_source_required' }, testDenied]) {
    it(`releases ${code} after confirmed rejection ${error.message} before provider entry`, async () => {
      await expect(send(code, { error, environment: error === testDenied ? 'test' : 'production' })).rejects.toBe(error)
      journal(code, true)
    })
  }
  for (const variant of [{ lostEntry: true }, { status: 0 },
    { lostEntry: true, error: { code: 'ECONNRESET', message: 'connection reset' } },
    { status: 0, error: { code: '', message: 'TypeError: fetch failed' } }, { status: 503 }, { data: { proceed: true } },
    { status: 403 }, { error: { ...denied, code: '42501' } }, { error: { ...denied, message: denied.message + '_other' } },
    { error: testDenied }, { environment: 'test' as const }]) {
    it(`preserves the ${code} entry fence for ${JSON.stringify(variant)}`, async () => {
      await expect(send(code, variant)).rejects.toBeInstanceOf(SmtpDeliveryUncertainError)
      journal(code, false)
    })
  }
  for (const variant of [{ lostRelease: true }, { malformedRelease: true }]) {
    it(`keeps ${code} unresolved after ${JSON.stringify(variant)}`, async () => {
      await expect(send(code, variant)).rejects.toBeInstanceOf(SmtpDeliveryUncertainError)
      expect(io.provider).not.toHaveBeenCalled()
      expect(io.rpc.mock.calls.map(([, { p_input: input }]) => input.action))
        .toEqual(code === 'Z08' ? ['prepare','witness','enter','release'] : ['prepare','enter','release'])
    })
  }
}
for (const variant of [{ wrongAttempt: true }, { badWitness: true }]) {
  it(`requires a matching and witnessed release for a sealed attempt ${JSON.stringify(variant)}`, async () => {
    await expect(send('Z08', variant)).rejects.toBeInstanceOf(SmtpDeliveryUncertainError)
    expect(io.provider).not.toHaveBeenCalled()
  })
}
for (const [family, code] of [['APERAK', 'APERAK'], ['CONTRL', 'CONTRL'], ['UTILTS', 'ERR'], ['UTILTS', 'E66']]) {
  it(`does not change admission of ${family} ${code}`, async () => {
    await expect(send(code, { family })).rejects.toBeInstanceOf(SmtpDeliveryUncertainError)
    journal(code, false)
  })
}

for (const code of ['Z03', 'Z08']) {
  it(`återlämnar ${code} vid ett sent gemensamt stopp bara efter bekräftat avbrott`, async () => {
    await expect(send(code, { pause: 'prepare' })).rejects.toMatchObject({ sharedPause: true })
    expect(io.rpc).toHaveBeenCalledTimes(1)
    expect(io.provider).not.toHaveBeenCalled()
    vi.clearAllMocks()
    await expect(send(code, { pause: 'enter' })).rejects.toMatchObject({ sharedPause: true })
    journal(code, true)
    await expect(send(code, { pause: 'enter', lostRelease: true })).rejects.toBeInstanceOf(SmtpDeliveryUncertainError)
    await expect(send(code, { pause: 'enter', malformedRelease: true })).rejects.toBeInstanceOf(SmtpDeliveryUncertainError)
    if (code === 'Z08') {
      await expect(send(code, { pause: 'enter', badWitness: true })).rejects.toBeInstanceOf(SmtpDeliveryUncertainError)
      await expect(send(code, { pause: 'enter', wrongAttempt: true })).rejects.toBeInstanceOf(SmtpDeliveryUncertainError)
    }
    expect(io.provider).not.toHaveBeenCalled()
  })
}
