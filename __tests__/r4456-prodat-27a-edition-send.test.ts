// r4456: J10, J11
// Appens sida av bytet till PRODAT 27.A: rätt regelpaket efter svensk dag, och databasens nej till en
// utgången utgåva släpper försöket och ger handläggaren ett ärende. Databasens svar och e-posten är utbytta.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'

const io = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), provider: vi.fn(), sendSmtp: vi.fn(), get: vi.fn(), task: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc, from: io.from } }))
vi.mock('@/lib/email/sendEdielEmail', () => ({ sendEdielEmail: async (_input: unknown, entry: { beforeProviderCall: (actual: Record<string, unknown>) => Promise<void> }) => {
  await entry.beforeProviderCall({ from: 'a@example.invalid', to: 'b@example.invalid' })
  io.provider()
} }))
vi.mock('@/lib/ediel/db', () => ({ getEdielMessageById: io.get }))
vi.mock('@/lib/ediel/transport', () => ({ sendEdielMessageViaSmtp: io.sendSmtp }))
vi.mock('@/lib/ediel/transport/acceptedProjection', () => ({ readAcceptedEdielTransportProjection: async () => null }))
vi.mock('@/lib/tenant/operationPolicy', () => ({ getTenantOperationDecision: async () => ({ allowed: true }) }))
vi.mock('@/lib/ediel/outbox/readinessGuard', () => ({ getEdielOutboundReadinessBlocker: async () => null }))
vi.mock('@/lib/ediel/outbox/routeContract', () => ({ evaluateEdielRouteContract: async () => ({ fingerprint: 'fixture' }) }))
vi.mock('@/lib/inbound-mail/inboundTaskFactory', () => ({ createInboundMailTask: io.task }))

import { sendOutboxItem } from '@/lib/ediel/outbox/sendOutboxItem'
import { isKnownZ08LkProfileKey, prodatEditionExpired, prodatRulePackEdition } from '@/lib/ediel/rulebook/prodatRulePackEdition'
import { sendCorrectionFencedEmail } from '@/lib/ediel/sources/correctionOutboundDispatch'

const expired = { code: '23514', message: 'outbound_dispatch_prodat_edition_expired', details: null, hint: 'Gör ett nytt underlag med 27.A.' }
const TEXT = 'outbound_dispatch_prodat_edition_expired: Gör ett nytt underlag med 27.A.'
const message = { id: 'message', company_id: 'company', customer_id: 'customer', environment: 'production', direction: 'outbound', message_standard: 'edifact', message_family: 'PRODAT', message_code: 'Z08', status: 'queued',
  raw_payload: `UNB+UNOC:3+54321:14+91101:14+270331:2359+I'BGM+Z08+D+9'UNZ+1+I'`, communication_route_id: 'route' } as unknown as EdielMessageRow
beforeEach(() => { vi.clearAllMocks(); io.task.mockResolvedValue(undefined) })

it.each([
  ['2027-03-31T23:59:59+02:00', '26.A', '3'], ['2027-04-01T00:00:00+02:00', '27.A', '1'],
])('regelpaketet %s är %s r%s', (time, guideVersion, guideRevision) => {
  expect(prodatRulePackEdition(new Date(time))).toEqual({ guideVersion, guideRevision })
})

it('känner igen exakt de två utgåvorna av Z08LK och bara databasens eget nej', () => {
  for (const key of ['PRODAT:Z08:LK:26.A:r3', 'PRODAT:Z08:LK:27.A:r1']) expect(isKnownZ08LkProfileKey(key)).toBe(true)
  for (const key of ['PRODAT:Z08:LK:27.A:r2', 'PRODAT:Z08:LK:28.A:r1', 'PRODAT:Z08:H:27.A:r1', '', null]) expect(isKnownZ08LkProfileKey(key)).toBe(false)
  expect(prodatEditionExpired(expired)).toBe(TEXT)
  for (const error of [null, 'outbound_dispatch_prodat_edition_expired', { ...expired, code: 'P0001' }, { ...expired, message: 'annat' }]) expect(prodatEditionExpired(error)).toBeNull()
})

it.each([['prepare', ['prepare']], ['enter', ['prepare', 'witness', 'enter', 'release', 'witness']]])('nej vid %s: inget lämnas ut och försöket släpps', async (at, expected) => {
  io.rpc.mockImplementation(async (_name, { p_input }) => p_input.action === at ? { data: null, error: expired } : { data: { scoped: true, proceed: true, eventId: 'event', witnessed: true }, error: null })
  await expect(sendCorrectionFencedEmail({ to: 'b@example.invalid', subject: 'x' }, { message, actorUserId: 'actor', mimeMode: 'attachment', payload: Buffer.from('x'), encoding: 'latin1' })).rejects.toBe(expired)
  expect(io.provider).not.toHaveBeenCalled()
  expect(io.rpc.mock.calls.map((call) => call[1].p_input.action)).toEqual(expected)
})

describe('raden i utkorgen', () => {
  let row: Record<string, unknown>
  beforeEach(() => {
    row = { id: 'outbox', company_id: 'company', environment: 'production', ediel_message_id: 'message', status: 'sending', locked_by: 'worker', locked_at: new Date().toISOString(), current_send_attempt_id: 'attempt', attempts: 1 }
    io.get.mockResolvedValue(message)
    io.from.mockImplementation((table: string) => {
      if (table === 'ediel_send_locks') return { select: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }) }
      if (table !== 'ediel_outbox') throw new Error(`undeclared_table:${table}`)
      let patch: Record<string, unknown> | null = null
      const result = () => { if (patch) Object.assign(row, patch); return { data: structuredClone(row), error: null } }
      const query = { select: () => query, eq: () => query, is: () => query, update: (value: Record<string, unknown>) => { patch = value; return query },
        maybeSingle: async () => result(), then: (resolve: (value: ReturnType<typeof result>) => void) => resolve(result()) }
      return query
    })
  })
  const send = () => sendOutboxItem({ actorUserId: 'worker', outboxItemId: 'outbox', workerId: 'worker', alreadyClaimed: true })

  it('misslyckas med läsbar orsak och ger ett ärende i det egna bolaget', async () => {
    io.sendSmtp.mockRejectedValue(expired)
    expect(await send()).toEqual({ status: 'failed', messageId: null, error: TEXT })
    expect(row).toMatchObject({ status: 'failed', last_error: TEXT, locked_at: null, locked_by: null })
    expect(io.task).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ companyId: 'company', customerId: 'customer', taskType: 'ediel_prodat_edition_expired', description: TEXT }))
  })

  it('stannar som misslyckad även när ärendet inte kan skapas', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    io.sendSmtp.mockRejectedValue(expired); io.task.mockRejectedValue(new Error('nere'))
    expect((await send()).status).toBe('failed')
    expect(log).toHaveBeenCalledOnce()
    log.mockRestore()
  })

  it('ett annat fel ger inget ärende om utgåvan', async () => {
    io.sendSmtp.mockRejectedValue({ code: 'P0001', message: 'annat' })
    expect((await send()).status).toBe('failed')
    expect(io.task).not.toHaveBeenCalled()
  })
})
