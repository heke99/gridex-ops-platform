import { beforeEach, expect, it, vi } from 'vitest'
import { processCustomerOperationJobs } from '@/lib/customer-operations/automation.part-3'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
const selected = { workerId: 'kort', job: { companyId: 'bolag', id: 'uppdrag' } }

beforeEach(() => { rpc.mockReset().mockResolvedValue({ data: [], error: null }) })
it('PROD-29 hämtar bara valt jobb, utan städning eller byte till ett annat jobb när det är upptaget', async () => {
  expect(await processCustomerOperationJobs(selected)).toMatchObject({ claimed: 0, exhaustedTerminalized: 0 })
  expect(rpc).toHaveBeenCalledExactlyOnceWith('gridex_claim_customer_operation_job_v1', { p_worker_id: 'kort', p_company_id: 'bolag', p_job_id: 'uppdrag' })
})
it('PROD-29 utför inget jobb om svaret avser ett annat bolag', async () => {
  rpc.mockImplementation(async name => ({ data: name === 'gridex_claim_customer_operation_job_v1' ? [{ company_id: 'annat', id: 'uppdrag' }] : [] }))
  await expect(processCustomerOperationJobs(selected)).rejects.toThrow('fel jobb')
  expect(rpc).toHaveBeenCalledOnce()
})
it('PROD-29 gör ingen hämtning efter tidsgränsen och behåller den vanliga arbetarkön', async () => {
  await processCustomerOperationJobs({ ...selected, claimUntil: Date.now() })
  expect(rpc).not.toHaveBeenCalled()
  await processCustomerOperationJobs({ workerId: 'cron', limit: 1 })
  expect(rpc.mock.calls.map(([name]) => name)).toEqual(['gridex_terminalize_exhausted_customer_operation_jobs','gridex_claim_customer_operation_jobs'])
})
