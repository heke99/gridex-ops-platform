// finding: OPS-1811-16
// RFC 5321: an explicit, durably observed 5xx is a permanent refusal (failed); an explicit,
// durably observed 4xx is a transient refusal that SQL requeues with backoff for a safe new
// attempt; an unobserved or lost observation stays delivery-uncertain.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ observe: null as null | ((attemptId: string) => Record<string, unknown>), attemptId: '' }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (_name: string, args: { p_input: { action: string } }) => {
  const action = args.p_input.action
  io.attemptId = (args.p_input as { attemptId?: string }).attemptId ?? io.attemptId
  if (action === 'prepare' || action === 'enter') return { data: { proceed: true }, error: null }
  if (action === 'observe') {
    if (!io.observe) return { data: null, error: new Error('lost_response') }
    return { data: io.observe(io.attemptId), error: null }
  }
  return { data: {}, error: null }
} } }))
vi.mock('@/lib/email/sendEdielEmail', () => ({ sendEdielEmail: vi.fn() }))

import { createGenericEdielAttemptGate, SmtpPermanentRejectionError, SmtpTransientRefusalWaitError } from '@/lib/ediel/transport/outboundAttempt'
import { SmtpDeliveryUncertainError } from '@/lib/ediel/transport/smtpOutcome'

const message = { id: 'm1', company_id: 'c1', environment: 'production', message_family: 'UTILTS', raw_payload: 'x', communication_route_id: 'r1' }
async function attempt(smtpCode: number) {
  const gate = createGenericEdielAttemptGate({ to: 'rcpt@example.invalid' } as never, { message: message as never, actorUserId: 'u', mimeMode: 'plain', payload: Buffer.from('x'), encoding: '7bit' })
  await gate.entry.beforeProviderCall({})
  const error = Object.assign(new Error(`${smtpCode} refused`), { responseCode: smtpCode, response: `${smtpCode} ${smtpCode >= 500 ? '5.1.1' : '4.2.0'} refused` })
  return gate.fail(error).then(() => null, (thrown: unknown) => thrown)
}

beforeEach(() => { io.observe = null })

it('a durably observed explicit 5xx reply becomes a permanent rejection, not uncertainty', async () => {
  io.observe = () => ({ state: 'observed', classification: 'explicit_negative', observedAt: '2026-12-01T10:00:00.000Z' })
  const thrown = await attempt(550)
  expect(thrown).toBeInstanceOf(SmtpPermanentRejectionError)
  expect(thrown).toMatchObject({ smtpCode: 550 })
})

it('the same 5xx without a durable observation remains delivery-uncertain', async () => {
  const thrown = await attempt(550)
  expect(thrown).toBeInstanceOf(SmtpDeliveryUncertainError)
  expect(thrown).not.toBeInstanceOf(SmtpPermanentRejectionError)
})


const observed = { state: 'observed', classification: 'explicit_negative', observedAt: '2026-12-01T10:00:00.000Z' }
const wait = (attemptId: string, smtpCode: number) => ({ ...observed, transientRefusal: { version: 1, attemptId, messageId: 'm1', smtpCode,
  retryNumber: 1, observedAt: observed.observedAt, notBefore: '2026-12-01T10:01:00.000Z' } })

it.each([421, 450, 451, 452])('a durably observed %i is a transient refusal scheduled for a new attempt, never failed', async code => {
  io.observe = attemptId => wait(attemptId, code)
  const thrown = await attempt(code)
  expect(thrown).toBeInstanceOf(SmtpTransientRefusalWaitError)
  expect(thrown).toMatchObject({ smtpCode: code, notBefore: '2026-12-01T10:01:00.000Z' })
  expect(thrown).not.toBeInstanceOf(SmtpPermanentRejectionError)
  expect(thrown).not.toBeInstanceOf(SmtpDeliveryUncertainError)
})

it('a 4xx whose scheduled retry belongs to another attempt or code stays delivery-uncertain', async () => {
  io.observe = () => wait('other-attempt', 450)
  expect(await attempt(450)).toBeInstanceOf(SmtpDeliveryUncertainError)
  io.observe = attemptId => wait(attemptId, 451)
  expect(await attempt(450)).toBeInstanceOf(SmtpDeliveryUncertainError)
})

it('a 4xx without durable retry scheduling (lost response) stays delivery-uncertain, never failed', async () => {
  expect(await attempt(450)).toBeInstanceOf(SmtpDeliveryUncertainError)
  io.observe = () => observed
  const thrown = await attempt(450)
  expect(thrown).toBeInstanceOf(SmtpDeliveryUncertainError)
  expect(thrown).not.toBeInstanceOf(SmtpPermanentRejectionError)
})

it('a 4xx after the last allowed transient retry is a permanent refusal', async () => {
  io.observe = attemptId => ({ ...observed, transientRefusalExhausted: { version: 1, attemptId, smtpCode: 451 } })
  const thrown = await attempt(451)
  expect(thrown).toBeInstanceOf(SmtpPermanentRejectionError)
  expect(thrown).toMatchObject({ smtpCode: 451 })
})

it.each([408, 429])('the HTTP-only code %i gets no special SMTP treatment', async code => {
  io.observe = () => observed
  const thrown = await attempt(code)
  expect(thrown).toBeInstanceOf(SmtpDeliveryUncertainError)
})
