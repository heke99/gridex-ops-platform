import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  read: vi.fn(),
  order: [] as string[],
  prepare: vi.fn(),
  create: vi.fn(),
  event: vi.fn(),
  outbox: vi.fn(),
  finalize: vi.fn(),
}))
vi.mock('@/lib/ediel/ack/prepareSourceAckDraft', () => ({ prepareSourceAckDraft: io.prepare }))
vi.mock('@/lib/ediel/core/kernel', () => ({ createCanonicalAckMessage: io.create }))
vi.mock('@/lib/ediel/db', () => ({
  createEdielMessageEvent: io.event,
  linkEdielMessage: vi.fn(),
  listEdielTestRuns: vi.fn().mockResolvedValue([]),
}))
vi.mock('@/lib/ediel/outbox/createOutboxItem', () => ({ createOutboxItem: io.outbox }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.finalize, from: io.read } }))

import { createUtiltsRuntimeAcks } from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import type { EdielMessageRow } from '@/lib/ediel/types'

const COMPANY = '11111111-1111-4111-8111-111111111111'
const source = (companyId: string | null = COMPANY) =>
  ({
    id: 'src-1',
    company_id: companyId,
    environment: 'test',
    direction: 'inbound',
    message_family: 'UTILTS',
    message_code: 'S02',
    raw_payload: "UNH+1+UTILTS:D:02B:UN:E5SE1B'BGM+E66+X+9'",
    status: 'validated',
  }) as unknown as EdielMessageRow
const plan = (over: Record<string, unknown> = {}) =>
  ({
    shouldSendContrl: false,
    contrlOutcome: null,
    shouldSendAperak: false,
    aperakOutcome: null,
    shouldSendUtiltsErr: false,
    utiltsErrCodes: [],
    utiltsErrDetails: [{ code: 'E10', referenceNumber: null, lineItemReference: null }],
    aperakApplicationErrors: [],
    reason: 'r',
    utiltsHeaderRejection: undefined,
    ...over,
  }) as never
const disp = (disposition: string, responseType: string) =>
  [{ transactionId: 'TX-1', disposition, responseType }] as never

beforeEach(() => {
  vi.clearAllMocks()
  io.order.length = 0
  io.prepare.mockResolvedValue({ kind: 'fresh', draft: { d: 1 } })
  io.create.mockImplementation(async (p: { ackFamily: string }) => {
    io.order.push('create')
    return { id: `ack-${p.ackFamily}`, status: 'draft', company_id: COMPANY }
  })
  io.outbox.mockImplementation(async () => {
    io.order.push('outbox')
    return { id: 'ob-1' }
  })
  io.event.mockImplementation(async (e: { eventType: string }) => {
    io.order.push(`event:${e.eventType}`)
  })
  io.finalize.mockResolvedValue(undefined)
})
const busy = { data: null, error: { code: '55P03', message: 'could not obtain lock' }, status: 500 }
const ok = { data: { status: 'already_finalized', responseMessageId: 'ack-APERAK' }, error: null, status: 200 }
for (const code of ['E31', 'S01']) {
  const operation = () =>
    createUtiltsRuntimeAcks({
      actorUserId: 'actor',
      sourceMessage: {
        ...source(),
        message_code: code,
        environment: 'production',
        raw_payload:
          "UNA:+.? 'UNB+UNOC:3+1+2+261219:1430+X++" +
          (code === 'E31' ? '23-DDQ-E31-S' : '23-DEA-S01-T') +
          "'UNH+1+UTILTS:D:02B:UN:E5SE5A'BGM+" +
          code +
          ":SVK:260+DOC+9+AB'NAD+DEA'IDE+24+TX-1'NAD+DDK+77777'UNT+5+1'UNZ+1+X'",
      },
      ackPlan: plan({ shouldSendAperak: true, aperakOutcome: 'positive' }),
      transactionDispositions: disp('accepted', 'positive_aperak'),
    })
  it(code + ' repeats only finalization after a confirmed lock rejection', async () => {
    io.finalize.mockReset().mockResolvedValueOnce(busy).mockResolvedValueOnce(ok)
    await expect(operation()).resolves.toEqual(['ack-APERAK'])
    expect(io.finalize).toHaveBeenCalledTimes(2)
    expect(io.finalize.mock.calls[0]).toEqual(io.finalize.mock.calls[1])
    expect(io.create).toHaveBeenCalledTimes(1)
    expect(io.outbox).toHaveBeenCalledTimes(1)
    expect(io.event).toHaveBeenCalledTimes(1)
  })
  it(code + ' stops after one retry and keeps the SQLSTATE', async () => {
    io.finalize.mockReset().mockResolvedValue(busy)
    await expect(operation()).rejects.toMatchObject({ code: '55P03' })
    expect(io.finalize).toHaveBeenCalledTimes(2)
    expect(io.outbox).toHaveBeenCalledTimes(1)
  })
  it.each(['P0U01', '42501', '22023'])(code + ' does not retry %s', async (state) => {
    io.finalize.mockReset().mockResolvedValue({ ...busy, error: { ...busy.error, code: state } })
    await expect(operation()).rejects.toThrow('utilts_transaction_ack_finalization_failed')
    expect(io.finalize).toHaveBeenCalledTimes(1)
  })

  it.each([0, 502, 503, 504])(
    code + ' checks the ledger without another write on uncertain status %i',
    async (status) => {
      const query = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({
          data: {
            finalized_at: '2026-01-01',
            response_message_id: 'ack-APERAK',
            final_response_type: 'positive_aperak',
          },
          error: null,
        }),
      }
      io.read.mockReturnValue(query)
      io.finalize.mockReset().mockResolvedValue({ status, error: { message: 'gateway' }, data: null })
      await expect(operation()).resolves.toEqual(['ack-APERAK'])
      expect(io.finalize).toHaveBeenCalledTimes(1)
      expect(io.read).toHaveBeenCalledWith('ediel_ack_transaction_results')
      expect(query.eq.mock.calls).toEqual([
        ['company_id', COMPANY],
        ['environment', 'production'],
        ['source_message_id', 'src-1'],
        ['source_transaction_id', 'TX-1'],
      ])
      expect(io.outbox).toHaveBeenCalledTimes(1)
    },
  )
  it(code + ' does not resubmit if response to retry was lost and original response id differs', async () => {
    const query = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { finalized_at: '2026-01-01', response_message_id: 'other', final_response_type: 'positive_aperak' },
        error: null,
      }),
    }
    io.read.mockReturnValue(query)
    io.finalize
      .mockReset()
      .mockResolvedValueOnce(busy)
      .mockResolvedValueOnce({ status: 0, error: { message: 'gateway' }, data: null })
    await expect(operation()).rejects.toThrow('utilts_transaction_ack_finalization_failed')
    expect(io.finalize).toHaveBeenCalledTimes(2)
    expect(io.create).toHaveBeenCalledTimes(1)
    expect(io.outbox).toHaveBeenCalledTimes(1)
  })
}
it('reconciles against the original ACK tuple after a lost response despite caller mutation', async () => {
  const { finalizeUtiltsTransactionAck } = await import('@/lib/ediel/utilts/transactionPersistence')
  const input = {
    companyId: COMPANY,
    environment: 'test' as const,
    sourceMessageId: 'original',
    transactionId: 'T1',
    responseType: 'positive_aperak' as const,
    responseMessageId: 'ACK1',
  }
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({
      data: { finalized_at: '2026-01-01', response_message_id: 'ACK1', final_response_type: 'positive_aperak' },
      error: null,
    }),
  }
  io.read.mockReturnValue(query)
  io.finalize
    .mockReset()
    .mockResolvedValueOnce(busy)
    .mockResolvedValueOnce({ status: 0, error: { message: 'gateway' }, data: null })
  const pending = finalizeUtiltsTransactionAck(input)
  Object.assign(input, {
    companyId: 'other',
    sourceMessageId: 'another',
    transactionId: 'other',
    responseMessageId: 'other',
  })
  await expect(pending).resolves.toBeUndefined()
  expect(query.eq.mock.calls).toEqual([
    ['company_id', COMPANY],
    ['environment', 'test'],
    ['source_message_id', 'original'],
    ['source_transaction_id', 'T1'],
  ])
  expect(io.finalize).toHaveBeenCalledTimes(2)
})
it.each([502, 503, 504])('never repeats a gateway response with an embedded lock code (%i)', async (status) => {
  const { finalizeUtiltsTransactionAck } = await import('@/lib/ediel/utilts/transactionPersistence')
  io.finalize.mockReset().mockResolvedValue({ ...busy, status })
  await expect(
    finalizeUtiltsTransactionAck({
      companyId: COMPANY,
      environment: 'test',
      sourceMessageId: 'original',
      transactionId: 'T1',
      responseType: 'positive_aperak',
      responseMessageId: 'ACK1',
    }),
  ).rejects.toThrow('utilts_transaction_ack_finalization_failed')
  expect(io.finalize).toHaveBeenCalledTimes(1)
})
