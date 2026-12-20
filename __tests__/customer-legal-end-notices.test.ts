import { afterEach, expect, it, vi } from 'vitest'
import { runContractEndNotices } from '@/lib/customer-legal/contractEndNotices'
import { contractEndNoticeWindow } from '@/lib/customer-legal/obligations'

const io = vi.hoisted(() => ({
  rpc: vi.fn(), send: vi.fn(), record: vi.fn(), insert: vi.fn(), tenant: vi.fn(), find: vi.fn(),
}))
vi.mock('@/lib/email/emailEvents', () => ({ triggerEmailEvent: io.send }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: io.rpc } }))
vi.mock('@/lib/customer-legal/records', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/customer-legal/records')>(), recordCustomerLegalEvent: io.record,
}))
vi.mock('@/lib/supabase/tenantDb', () => ({
  tenantDb: (company: string) => {
    io.tenant(company)
    return { from: () => ({ insert: io.insert, select: () => ({ eq: () => ({ maybeSingle: io.find }) }) }) }
  },
}))

const row = { company_id: 'A', customer_id: 'client', contract_id: 'fixed', ends_on: '2027-06-30', email: 'user@example.test' }
function run(today = '2027-04-01', rows: Array<Omit<typeof row, 'email'> & { email: string | null }> = [row]) {
  io.rpc.mockResolvedValue({ data: rows, error: null })
  io.insert.mockResolvedValue({ error: null })
  return runContractEndNotices({ today, limit: 50 })
}
afterEach(() => { vi.resetAllMocks(); vi.restoreAllMocks() })

it('A01 R02 has inclusive boundaries and holds unverified channel and terms even with an email address', async () => {
  expect(contractEndNoticeWindow(row.ends_on)).toEqual({ from: '2027-04-01', by: '2027-05-01' })
  io.send.mockResolvedValue([{ ok: false, skipped: true }])
  expect(await run()).toMatchObject({ sent: 0, failed: 0, manual: 1 })
  expect(io.send).not.toHaveBeenCalled()
  expect(io.tenant).toHaveBeenCalledWith('A')
  const task = io.insert.mock.calls[0][0]
  expect(task).toMatchObject({ customer_id: 'client', status: 'open', due_at: '2027-05-01T21:59:59.999Z' })
  expect(JSON.stringify(task)).not.toContain(row.email)
  expect(io.record).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'A', contractId: 'fixed', dueBy: '2027-05-01',
    details: { contractEndsOn: row.ends_on, channel: 'manual_review_required', noticeReference: task.id } }))
  expect(await run('2027-05-01')).toMatchObject({ manual: 1 })
  expect(io.insert.mock.calls[1][0].id).toBe(task.id)
})
it.each(['2027-03-31', '2027-05-02'])('A01 detects a stale candidate on %s', async today => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await run(today)).toMatchObject({ sent: 0, failed: 1 })
  expect(io.insert).not.toHaveBeenCalled()
  expect(io.send).not.toHaveBeenCalled()
  expect(io.record).not.toHaveBeenCalled()
})
it('A01 isolates a task failure and uses a separate task for the same contract key in another company', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  io.insert.mockResolvedValueOnce({ error: { code: 'failed' } })
  expect(await run('2027-04-01', [{ ...row, email: null }, { ...row, company_id: 'B', email: null }]))
    .toMatchObject({ failed: 1, manual: 1, sent: 0 })
  expect(io.insert.mock.calls[0][0].id).not.toBe(io.insert.mock.calls[1][0].id)
  expect(io.record).toHaveBeenCalledTimes(1)
  expect(io.record).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'B' }))
})
it('A01 verifies ownership of an existing task before recording the retry', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  io.record.mockRejectedValueOnce(new Error('interrupted'))
  expect((await run()).failed).toBe(1)
  const task = io.insert.mock.calls[0][0]
  io.insert.mockResolvedValueOnce({ error: { code: '23505' } }).mockResolvedValueOnce({ error: { code: '23505' } })
  io.find.mockResolvedValueOnce({ data: { ...task, customer_id: 'other' } }).mockResolvedValueOnce({ data: task })
  expect((await run()).failed).toBe(1)
  expect((await run()).failed).toBe(0)
  expect(io.record).toHaveBeenCalledTimes(2)
})
it('A01 winter deadline and separate instructions for unagreed channel and continuing supply', async () => {
  expect(await run('2027-01-15', [{ ...row, ends_on: '2027-04-01' }])).toMatchObject({ sent: 0, manual: 1 })
  const task = io.insert.mock.calls[0][0]
  expect(task.due_at).toBe('2027-01-31T22:59:59.999Z')
  for (const term of ['fastkraft', 'utan marknadsföring', 'avtalsform', 'bindningstid', 'uppsägningstid', 'pris',
    'fortsatt kundrelation', 'annan leverantör', 'post om inget sändsätt avtalats']) expect(task.description).toContain(term)
})
it.each(['done', 'in_progress', 'open', 'blocked'])('A01 recovers the handoff for a matching %s task without asserting delivery', async status => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  io.record.mockRejectedValueOnce(new Error('interrupted'))
  expect((await run()).failed).toBe(1)
  const task = io.insert.mock.calls[0][0]
  io.insert.mockResolvedValueOnce({ error: { code: '23505' } })
  io.find.mockResolvedValueOnce({ data: { ...task, status } })
  expect(await run('2027-04-02')).toMatchObject({ manual: 1, failed: 0, sent: 0 })
  expect(io.record).toHaveBeenLastCalledWith(expect.objectContaining({
    details: expect.objectContaining({ channel: 'manual_review_required', noticeReference: task.id }),
  }))
  expect(io.send).not.toHaveBeenCalled()
})

it.each(['contract_id', 'contract_ends_on', 'task_type'])('R02 refuses a same-customer retry with mismatched %s', async field => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  io.insert.mockResolvedValueOnce({ error: { code: '23505' } })
  io.find.mockResolvedValueOnce({ data: {
    customer_id: row.customer_id, status: 'open',
    task_type: field === 'task_type' ? 'other' : 'contract_end_notice_manual',
    metadata: {
      contract_id: field === 'contract_id' ? 'other' : row.contract_id,
      contract_ends_on: field === 'contract_ends_on' ? '2027-07-01' : row.ends_on,
    },
  }, error: null })
  expect(await run()).toMatchObject({ failed: 1, manual: 0, sent: 0 })
  expect(io.find).toHaveBeenCalledTimes(1)
  expect(io.record).not.toHaveBeenCalled()
  expect(io.send).not.toHaveBeenCalled()
})

it('A01 cannot claim cancelled work as a handoff', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  io.insert.mockResolvedValueOnce({ error: { code: '23505' } })
  io.find.mockResolvedValueOnce({ data: {
    task_type: 'contract_end_notice_manual', customer_id: row.customer_id, status: 'cancelled',
    metadata: { contract_id: row.contract_id, contract_ends_on: row.ends_on },
  } })
  expect((await run()).failed).toBe(1)
  expect(io.record).not.toHaveBeenCalled()
})

it('A01 marks a December review as a handoff under the applicable law even for a March expiry', async () => {
  expect(await run('2026-12-31', [{ ...row, ends_on: '2027-03-15' }])).toMatchObject({ manual: 1, sent: 0 })
  const task = io.insert.mock.calls[0][0]
  expect(task.metadata).toMatchObject({ legal_basis: 'ellagen (1997:857) 9 kap. 15 §', dispatch_verified: false })
  expect(task.description).toContain('DDQ')
  expect(task.description).toContain('fastkraft')
})

it('A01 refuses an invalid due-list response before creating tasks or records', async () => {
  io.rpc.mockResolvedValueOnce({ data: null, error: null })
  await expect(run()).rejects.toThrow('contract_end_notice_invalid_result')
  expect(io.insert).not.toHaveBeenCalled()
  expect(io.record).not.toHaveBeenCalled()
})
