import { NextRequest } from 'next/server'
import { beforeEach,expect,it,vi } from 'vitest'
import { recommendedPermissionGroups,scopesForPermissionGroups } from '@/lib/integrations/apiClientScopes'

const { rpc, access } = vi.hoisted(()=>({rpc:vi.fn(),access:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
vi.mock('@/lib/customer-portal/externalApi',async (load)=>({
  ...await load<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext:access,logCustomerPortalSuccess:vi.fn(),
}))
vi.mock('@/lib/integrations/apiAuth',async (load)=>({
  ...await load<typeof import('@/lib/integrations/apiAuth')>(),logIntegrationApiRequest:vi.fn(),
}))
vi.mock('@/lib/api/strictRequest',async (load)=>({
  ...await load<typeof import('@/lib/api/strictRequest')>(),
  executeIdempotentPortalWrite:async ({execute}:{execute:()=>Promise<unknown>})=>execute(),
}))
import { POST } from '@/app/api/v1/customer/termination/route'

const submit=(fields:Record<string,unknown>, key=true)=>POST(new NextRequest('https://example.invalid/api/v1/customer/termination',{
  method:'POST',headers:{'content-type':'application/json',...(key?{'idempotency-key':'notice-synthetic-1'}:{})},
  body:JSON.stringify({contract_reference:'contract_demo',facility_reference:'facility_demo',...fields}),
}))
beforeEach(()=>{
  vi.clearAllMocks()
  access.mockResolvedValue({ok:true,client:{id:'client',company_id:'company'},
    identity:{customer_portal_user_id:'user',company_id:'company',customer_id:'customer',id:'identity'},startedAt:Date.now()})
})
it('kräver aktivt val av behörighet och rätt kontobindning',async()=>{
  expect(scopesForPermissionGroups(recommendedPermissionGroups())).not.toContain('customer_contracts.terminate')
  expect(scopesForPermissionGroups(['customer_termination'])).toEqual(['customer_contracts.terminate'])
  access.mockResolvedValueOnce({ok:false,response:new Response(null,{status:403})})
  expect((await submit({action:'preview'})).status).toBe(403)
  expect(access).toHaveBeenCalledWith(expect.anything(),['customer_contracts.terminate','customer_contracts.read','customer_support.read','customer_support.write'],{enforceBinding:true})
  expect(rpc).not.toHaveBeenCalled()
})
it('förhandsvisar bara tillåtna kvittofält och hämtar identitet från kontot',async()=>{
  rpc.mockResolvedValueOnce({data:{status:'available',end_date:'2030-01-21',internal_id:'private'}})
  const response=await submit({action:'preview'})
  expect(response.status).toBe(200)
  expect((await response.json()).data).toEqual({status:'available',end_date:'2030-01-21'})
  expect(rpc).toHaveBeenCalledWith('gridex_portal_termination_v1',expect.objectContaining({p_identity_id:'identity',p_customer_id:'customer',p_company_id:'company',p_action:'preview',p_expected_end:null}))
})
it('avvisar avgift, ändrad kund, saknad nyckel och datum i fel steg före skrivning',async()=>{
  for(const payload of [{action:'preview',fee:1},{action:'review',customer_id:'other'},{action:'confirm'},
    {action:'preview',expected_end_date:'2030-01-02'}]){
    expect((await submit(payload)).status).toBe(400)
  }
  expect((await submit({action:'confirm',expected_end_date:'2027-02-29'})).status).toBe(422)
  expect((await submit({action:'preview'},false)).status).toBe(400)
  expect(rpc).not.toHaveBeenCalled()
})
it('begär ny bekräftelse om datumet har ändrats',async()=>{
  rpc.mockResolvedValueOnce({error:{message:'termination_date_changed'}})
  expect((await submit({action:'confirm',expected_end_date:'2030-01-21'})).status).toBe(409)
})
