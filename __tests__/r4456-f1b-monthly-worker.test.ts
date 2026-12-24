// r4456: F1b
import { afterEach, expect, it, vi } from 'vitest'
import { billingLeaseFetch, withBillingLease, maintainBillingLease } from '@/lib/billing/monthLease'
const origin='https://service.invalid'
const scope={companyId:'one',periodMonth:'2026-11',runId:'run',lockToken:'token'}
afterEach(()=>vi.useRealTimers())

it('checks every mutation including nested RPCs and keeps parallel tenants separate', async()=>{
  const send=vi.fn(async(_input:RequestInfo|URL,init?:RequestInit)=>new Response(new Headers(init?.headers).get('x-gridex-billing-run')))
  const renew=vi.fn(async()=>true)
  const request=billingLeaseFetch(origin,send,renew)
  const call=async()=> (await request(origin+'/rest/v1/rpc/example',{method:'POST'})).text()
  const tenants=['one','two','three']
  expect(await Promise.all(tenants.map(companyId=>withBillingLease({...scope,companyId},call))))
    .toEqual(tenants.map(id=>id+'/2026-11/token/run'))
  expect(renew).toHaveBeenCalledTimes(3)
  expect(await call()).toBe('')
  await withBillingLease(scope,async()=>{
    await expect(withBillingLease({...scope,companyId:'wrong'},call)).rejects.toThrow()
    await expect(request('https://other.invalid/rest/v1/rpc/test',{method:'POST'})).rejects.toThrow()
    renew.mockResolvedValue(false)
    await expect(call()).rejects.toThrow()
  })
  expect(send).toHaveBeenCalledTimes(4)
})

it('renews during long computations and stops after completion', async()=>{
  vi.useFakeTimers()
  const renew=vi.fn(async()=>true)
  await maintainBillingLease(scope,renew,async()=>{
    await vi.advanceTimersByTimeAsync(121000)
    expect(renew).toHaveBeenCalledTimes(2)
  })
  await vi.advanceTimersByTimeAsync(121000)
  expect(renew).toHaveBeenCalledTimes(2)
})

it.each(['default', 'request'])('uses masked fetch through the real %s client without forwarding denied writes', async(kind)=>{
  const send = vi.fn<typeof fetch>(async () => Response.json(true))
  vi.doMock('@/lib/env/supabaseServer',()=>({ getSupabaseServiceEnv:()=>({url:origin,serviceRoleKey:'synthetic'}) }))
  vi.doMock('@/lib/customers/protectedCustomerMask',()=>({protectedCustomerFetch:send}))
  try {
    vi.resetModules()
    const {withBillingLease} = await import('@/lib/billing/monthLease')
    const service = await import('@/lib/supabase/service')
    const supabaseService = kind === 'default' ? service.supabaseService
      : service.createSupabaseServiceRequestClient({requestId:'synthetic'})
    const read = async () => supabaseService.from('billing_underlays').select('status')
    await read()
    expect(send).toHaveBeenCalledTimes(1)
    expect(new Headers(send.mock.calls[0][1]?.headers).has('x-gridex-billing-run')).toBe(false)
    send.mockClear()
    await withBillingLease(scope,async()=>{
      await supabaseService.from('billing_underlays').update({status:'pending'}).eq('company_id','one')
      expect(String(send.mock.calls[0][0])).toContain('gridex_renew_monthly_billing_run_v1')
      expect(new Headers(send.mock.calls[0][1]?.headers).has('x-gridex-billing-run')).toBe(false)
      expect(new Headers(send.mock.calls[1][1]?.headers).get('x-gridex-billing-run')).toBe('one/2026-11/token/run')
      send.mockImplementationOnce(async()=>Response.json(false))
      const denied = await supabaseService.from('billing_underlays').update({status:'pending'}).eq('company_id','one')
      expect(denied.error).toBeTruthy()
      expect(send).toHaveBeenCalledTimes(3)
    })
  } finally {
    vi.doUnmock('@/lib/env/supabaseServer')
    vi.doUnmock('@/lib/customers/protectedCustomerMask')
  }
})
