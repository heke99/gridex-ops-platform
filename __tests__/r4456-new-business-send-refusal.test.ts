// r4456: NY.68
// Databasens nej precis före utskick, genom de riktiga sändningsvägarna: inget lämnas till e-post,
// försöket släpps och raden i utkorgen stannar med orsak. Bara databasens svar och e-posten är utbytta.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'

const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), provider: vi.fn(), sendSmtp: vi.fn(), get: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/email/sendEdielEmail', () => ({ sendEdielEmail: async (_input: unknown, entry: { beforeProviderCall: (actual: Record<string, unknown>) => Promise<void> }) => {
  await entry.beforeProviderCall({ from: 'a@example.invalid', to: 'b@example.invalid', rfcMessageId: '<x>', mimeArchiveRef: 'x', mimeSha256: 'b'.repeat(64), mimeLength: 1 })
  io.provider()
  return { accepted: ['b@example.invalid'], rejected: [], messageId: '<x>', response: '250' }
} }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.get }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: io.sendSmtp }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true }) }))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: async () => null }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: async () => ({ fingerprint: 'fixture' }) }))

import { sendCorrectionFencedEmail } from '@/lib/ediel/sources/correctionOutboundDispatch'
import { sendGenericFencedEdielEmail } from '@/lib/ediel/transport/outboundAttempt'
import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'

const refusal = { code: 'GX168', message: 'ediel_new_business_stopped', details: '{}', hint: 'Ediel-adressen har ändrats.' }
const input = { to: 'b@example.invalid', subject: 'x' }
const message = (code: string) => ({ id: 'message', company_id: 'company', environment: 'production', direction: 'outbound', message_standard: 'edifact', message_family: 'PRODAT', message_code: code,
  raw_payload: `UNB+UNOC:3+54321:14+91101:14+261222:1200+I'BGM+${code}+D+9'UNZ+1+I'`, communication_route_id: 'route' }) as EdielMessageRow
const context = (code: string) => ({ message: message(code), actorUserId: 'actor', mimeMode: 'attachment', payload: Buffer.from('x'), encoding: 'latin1' })
const actions = () => io.rpc.mock.calls.map((call) => call[1].p_input.action)
beforeEach(() => { vi.clearAllMocks() })

describe('NY.68: nej från databasen stoppar före e-post', () => {
  it.each([['prepare', ['prepare']], ['enter', ['prepare', 'enter', 'release']]])('gemensamma vägen, nej vid %s', async (at, expected) => {
    io.rpc.mockImplementation(async (_name, { p_input }) => p_input.action === at ? { data: null, error: refusal } : { data: { proceed: true }, error: null })
    await expect(sendGenericFencedEdielEmail(input, context('Z03'))).rejects.toBe(refusal)
    expect(io.provider).not.toHaveBeenCalled()
    expect(actions()).toEqual(expected)
    // Spärren jämför den verkliga avsändaren, så den måste följa med reservationen.
    expect(io.rpc.mock.calls[0][1].p_input.binding.from).toBe('a@example.invalid')
  })

  it.each([['prepare', ['prepare']], ['enter', ['prepare', 'witness', 'enter', 'release', 'witness']]])('vägen för Z08, nej vid %s', async (at, expected) => {
    io.rpc.mockImplementation(async (_name, { p_input }) => p_input.action === at ? { data: null, error: refusal }
      : { data: { scoped: true, proceed: true, eventId: 'event', witnessed: true }, error: null })
    await expect(sendCorrectionFencedEmail(input, context('Z08'))).rejects.toBe(refusal)
    expect(io.provider).not.toHaveBeenCalled()
    expect(actions()).toEqual(expected)
    // Spärren jämför den verkliga avsändaren, så den måste följa med reservationen.
    expect(io.rpc.mock.calls[0][1].p_input.binding.from).toBe('a@example.invalid')
  })

  it('ett okänt fel vid start av Z08 är fortfarande ett osäkert utfall', async () => {
    io.rpc.mockImplementation(async (_name, { p_input }) => p_input.action === 'enter' ? { data: null, error: { code: 'P0001', message: 'ediel_new_business_stopped' } }
      : { data: { scoped: true, proceed: true, eventId: 'event', witnessed: true }, error: null })
    await expect(sendCorrectionFencedEmail(input, context('Z08'))).rejects.toMatchObject({ code: 'ediel_delivery_uncertain' })
    expect(actions()).not.toContain('release')
  })
})

describe('NY.68: raden i utkorgen', () => {
  let row: Record<string, unknown>
  beforeEach(() => {
    row = { id: 'outbox', company_id: 'company', environment: 'production', ediel_message_id: 'message', status: 'sending', locked_by: 'worker', locked_at: new Date().toISOString(), current_send_attempt_id: 'attempt', attempts: 1 }
    io.get.mockResolvedValue({ ...message('Z03'), status: 'queued' })
    io.from.mockImplementation((table: string) => {
      if (table === 'ediel_send_locks') return { select: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }) }
      if (table !== 'ediel_outbox') throw new Error(`undeclared_table:${table}`)
      const filters: Array<[string, unknown]> = []
      let patch: Record<string, unknown> | null = null
      const result = () => {
        if (!filters.every(([key, value]) => (row[key] ?? null) === value)) return { data: null, error: null }
        if (patch) Object.assign(row, patch)
        return { data: structuredClone(row), error: null }
      }
      const query = { select: () => query, eq: (key: string, value: unknown) => { filters.push([key, value]); return query }, is: (key: string, value: unknown) => { filters.push([key, value]); return query },
        update: (value: Record<string, unknown>) => { patch = value; return query }, maybeSingle: async () => result(), then: (resolve: (value: ReturnType<typeof result>) => void) => resolve(result()) }
      return query
    })
  })
  const send = () => sendOutboxItem({ actorUserId: 'worker', outboxItemId: 'outbox', workerId: 'worker', alreadyClaimed: true })

  it.each([
    ['ediel_new_business_stopped', 'ediel_new_business_stopped: Ediel-adressen har ändrats. Nya affärer får inte sändas.'],
    ['ediel_new_business_handler_required', 'ediel_new_business_handler_required: Ediel-adressen har ändrats. En handläggare måste ta ärendet, eftersom det har en frist.'],
  ])('stannar som blockerad med läsbar orsak: %s', async (code, text) => {
    io.sendSmtp.mockRejectedValue({ ...refusal, message: code })
    expect(await send()).toEqual({ status: 'blocked', messageId: null, error: text })
    expect(row).toMatchObject({ status: 'blocked', last_error: text, locked_at: null, locked_by: null })
  })

  it('ett annat fel följer den vanliga vägen', async () => {
    io.sendSmtp.mockRejectedValue({ code: 'P0001', message: 'annat' })
    expect((await send()).status).toBe('failed')
    expect(row.status).toBe('failed')
  })
})
