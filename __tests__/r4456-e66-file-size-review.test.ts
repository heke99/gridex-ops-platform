// r4456: 25.17b
import { randomUUID } from 'node:crypto'
import { beforeEach, expect, it, vi } from 'vitest'
import { qualifyNextDurableE66 } from '@/lib/inbound-mail/qualifyDurableE66'

const io = vi.hoisted(() => ({ rpc: vi.fn(), process: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/ediel/flows/utiltsDataRequest.part-2', () => ({ processInboundUtiltsMessage: io.process }))
vi.mock('@/lib/inbound-mail/continueE66PointDelivery', () => ({ E66_FILE_TURN_MS: 20_000 }))
vi.mock('@/lib/ediel/ack/durableE66TechnicalRejection', () => ({ prepareDurableE66TechnicalRejection: async () => 'negative' }))

const scope = { companyId: randomUUID(), actorUserId: randomUUID(), environment: 'test' as const, mailboxId: randomUUID() }
const sourceId = randomUUID(), leaseToken = randomUUID()

beforeEach(() => {
  io.rpc.mockReset().mockResolvedValueOnce({
    data: { kind: 'claimed', phase: 'qualification', sourceId, leaseToken, fileTooLarge: true },
    error: null,
  })
  io.process.mockReset().mockResolvedValue({ ackIds: [] })
})

it('går vidare bara efter ett bekräftat ärende för den hämtade filen', async () => {
  io.rpc.mockResolvedValueOnce({ data: true, error: null })
  await expect(qualifyNextDurableE66(scope)).resolves.toEqual({ state: 'file_size_review', sourceId })
  expect(io.process).toHaveBeenCalledWith(expect.objectContaining({ contrlOnly: true }))
  expect(io.rpc).toHaveBeenLastCalledWith('gridex_record_e66_failure_v1', {
    p_company: scope.companyId, p_environment: scope.environment, p_mailbox: scope.mailboxId, p_actor: scope.actorUserId,
    p_source: sourceId, p_lease: leaseToken, p_reason: 'e66_file_too_large_unsupported',
  })
})

it.each([false, null])('räknar inte %s som ärendekvitto', async data => {
  io.rpc.mockResolvedValueOnce({ data, error: null })
  await expect(qualifyNextDurableE66(scope)).rejects.toThrow('e66_file_size_review_unconfirmed')
})

it('döljer inte databasfel', async () => {
  io.rpc.mockResolvedValueOnce({ data: null, error: { message: 'write_failed' } })
  await expect(qualifyNextDurableE66(scope)).rejects.toThrow('e66_file_size_review_failed:write_failed')
})

it('nödstoppet gäller även för en stor fil', async () => {
  await expect(qualifyNextDurableE66(scope, undefined, true)).resolves.toEqual({ state: 'stopped', sourceId })
  expect(io.rpc).toHaveBeenCalledTimes(1)
})

it('slutför en teknisk avvisning före storlekskontrollen', async () => {
  io.process.mockImplementationOnce(async ({ tryDurableE66TechnicalRejection }) =>
    ({ ackIds: [await tryDurableE66TechnicalRejection({})] }))
  io.rpc.mockResolvedValueOnce({ data: 'negative', error: null })
  await expect(qualifyNextDurableE66(scope)).resolves.toEqual({ state: 'technical_rejected', sourceId })
  expect(io.rpc).toHaveBeenLastCalledWith('gridex_finish_e66_technical_rejection_v1', expect.objectContaining({ p_ack: 'negative' }))
})
