import { beforeEach, expect, it, vi } from 'vitest'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { sendGenericFencedEdielEmail } from '@/lib/ediel/transport/outboundAttempt'
import { SmtpDeliveryUncertainError } from '@/lib/ediel/transport/smtpOutcome'

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), provider: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: mocks.rpc } }))
vi.mock('@/lib/email/sendEdielEmail', () => ({
  sendEdielEmail: async (_input: unknown, entry: { beforeProviderCall: (binding: object) => Promise<void> }) => {
    await entry.beforeProviderCall({ to: 'grid@example.invalid' })
    mocks.provider()
  },
}))

const conflict = { code: '55P03', message: 'could not obtain lock on row in relation "authorization_scopes"' }
const refusal = { code: '42501', message: 'utilts_e73_agreement_required' }
const released = { proceed: true, state: 'released' }

beforeEach(() => { vi.clearAllMocks() })

function send(status: number, error: typeof conflict, options: {
  application?: string
  family?: string
  code?: string
  throwOnEnter?: boolean
  release?: object | null
  data?: object
} = {}) {
  mocks.rpc.mockImplementation(async (_name, { p_input: input }) => {
    if (input.action === 'enter') {
      if (options.throwOnEnter) throw error
      return { status, error, data: options.data ?? null }
    }
    if (input.action === 'release') {
      if (options.release === null) throw new Error('response lost')
      return { data: options.release ?? released, error: null }
    }
    return { data: { proceed: true }, error: null }
  })
  const message = {
    id: 'message', company_id: 'company', environment: 'test', raw_payload: 'fixture',
    message_family: options.family ?? 'UTILTS', message_code: options.code ?? 'E73',
    application_reference: options.application ?? '23-DDQ-E66-T',
  } as EdielMessageRow
  return sendGenericFencedEdielEmail({ to: 'grid@example.invalid', subject: 'fixture' }, {
    message, actorUserId: 'actor', mimeMode: 'attachment', payload: Buffer.from('fixture'), encoding: 'latin1',
  })
}

function assertActions(last: 'release' | 'observe') {
  expect(mocks.provider).not.toHaveBeenCalled()
  const inputs = mocks.rpc.mock.calls.map(([name, { p_input: input }]) => {
    expect(name).toBe('gridex_ediel_transport_attempt_v1')
    expect(input).toMatchObject({
      companyId: 'company', actorUserId: 'actor', messageId: 'message', environment: 'test', attemptId: expect.any(String),
    })
    return input
  })
  expect(inputs.map(i => i.action)).toEqual(['prepare', 'enter', last])
  expect(new Set(inputs.map(i => i.attemptId)).size).toBe(1)
}

for (const application of ['23-DDQ-E66-T', '23-DDQ-E66-S', '23-DDQ-S02-S']) {
  for (const [status, error] of [[500, conflict], [403, refusal]] as const) {
    it(`releases only the prepared ${application} attempt after ${error.code}`, async () => {
      await expect(send(status, error, { application })).rejects.toBe(error)
      assertActions('release')
    })
  }
}

it.each([null, {}, { proceed: false, state: 'released' }, { proceed: true, state: 'entered' }])(
  'keeps the resend fence without a confirmed release (%j)', async release => {
    await expect(send(403, refusal, { release })).rejects.toBeInstanceOf(SmtpDeliveryUncertainError)
    assertActions('release')
  },
)

for (const [status, error, options] of [
  [0, conflict, {}], [502, conflict, {}], [503, conflict, {}], [504, conflict, {}],
  [500, refusal, {}], [403, { ...refusal, message: 'other' }, {}],
  [500, conflict, { data: { proceed: true } }], [500, conflict, { throwOnEnter: true }],
  [500, conflict, { application: '23-DGI-E66-T' }], [500, conflict, { family: 'PRODAT' }],
  [500, conflict, { code: 'E66' }],
] as const) {
  it(`retains uncertainty for ${status} ${error.message} ${JSON.stringify(options)}`, async () => {
    await expect(send(status, error, options)).rejects.toBeInstanceOf(SmtpDeliveryUncertainError)
    assertActions('observe')
  })
}
