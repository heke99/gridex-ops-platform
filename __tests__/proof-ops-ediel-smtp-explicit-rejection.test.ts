// finding: OPS-1811-16
// An explicit, durably observed SMTP 5xx is a terminal negative outcome, while
// an unobserved or lost observation stays delivery-uncertain.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ observe: null as null | (() => Record<string, unknown>) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (_name: string, args: { p_input: { action: string } }) => {
  const action = args.p_input.action
  if (action === 'prepare' || action === 'enter') return { data: { proceed: true }, error: null }
  if (action === 'observe') {
    if (!io.observe) return { data: null, error: new Error('lost_response') }
    return { data: io.observe(), error: null }
  }
  return { data: {}, error: null }
} } }))
vi.mock('@/lib/email/sendEdielEmail', () => ({ sendEdielEmail: vi.fn() }))

import { createGenericEdielAttemptGate, SmtpPermanentRejectionError } from '@/lib/ediel/transport/outboundAttempt'
import { SmtpDeliveryUncertainError } from '@/lib/ediel/transport/smtpOutcome'

const message = { id: 'm1', company_id: 'c1', environment: 'production', message_family: 'UTILTS', raw_payload: 'x', communication_route_id: 'r1' }
async function attempt(smtpCode: number) {
  const gate = createGenericEdielAttemptGate({ to: 'rcpt@example.invalid' } as never, { message: message as never, actorUserId: 'u', mimeMode: 'plain', payload: Buffer.from('x'), encoding: '7bit' })
  await gate.entry.beforeProviderCall({})
  const error = Object.assign(new Error(`${smtpCode} refused`), { responseCode: smtpCode, response: `${smtpCode} 5.1.1 refused` })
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

// Policy (OPS-1811-16): in production an explicit 4xx other than 408/429 is a
// definitive refusal; 408, 429 and 5xx-uncertain paths keep their retry/uncertain meaning.
it.each([450, 451, 452, 421])('a durably observed production %i reply is a definitive refusal', async (code) => {
  io.observe = () => ({ state: 'observed', classification: 'explicit_negative', observedAt: '2026-12-01T10:00:00.000Z' })
  const thrown = await attempt(code)
  expect(thrown).toBeInstanceOf(SmtpPermanentRejectionError)
  expect(thrown).toMatchObject({ smtpCode: code })
})

it.each([408, 429])('a production %i reply is never a definitive refusal', async (code) => {
  io.observe = () => ({ state: 'observed', classification: 'explicit_negative', observedAt: '2026-12-01T10:00:00.000Z' })
  const thrown = await attempt(code)
  expect(thrown).toBeInstanceOf(SmtpDeliveryUncertainError)
  expect(thrown).not.toBeInstanceOf(SmtpPermanentRejectionError)
})

it('a production 4xx without a durable observation remains delivery-uncertain', async () => {
  const thrown = await attempt(450)
  expect(thrown).not.toBeInstanceOf(SmtpPermanentRejectionError)
})

it('a non-local test-environment 4xx is not promoted to a definitive refusal', async () => {
  io.observe = () => ({ state: 'observed', classification: 'explicit_negative', observedAt: '2026-12-01T10:00:00.000Z' })
  const original = message.environment
  message.environment = 'test'
  try {
    const thrown = await attempt(450)
    expect(thrown).not.toBeInstanceOf(SmtpPermanentRejectionError)
  } finally { message.environment = original }
})
