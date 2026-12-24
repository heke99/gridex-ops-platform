// r4456: 10.1, NY.53
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(()=>({from:vi.fn(), get:vi.fn(), check:vi.fn(), rpc:vi.fn(), status:vi.fn(), context:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:io}))
vi.mock('@/lib/admin/guards',()=>({requireAdminActionAccess:io.context,isPlatformAdminContext:()=>false}))
vi.mock('@/lib/tenant/scope',()=>({assertUserCanOperateCompany:io.check}))
vi.mock('@/lib/operations/db',()=>({getSupplierSwitchRequestById:io.get}))
vi.mock('@/app/admin/ediel/actions.part-1',()=>({formString:(v:unknown)=>v,revalidateEdiel:vi.fn()}))
vi.mock('@/lib/ediel/flows/shared',()=>({makeServerClient:async()=>io}))
vi.mock('@/lib/ediel/db',()=>({updateEdielMessageStatus:io.status}))
import { updateEdielPortalSwitchTestDataAction } from '@/app/admin/ediel/actions.part-4'
import { approveFirstProductionSend } from '@/lib/ediel/productionSendApproval'

const companies = ['own','agent-one','agent-two']
const form = new FormData()
form.set('switchRequestId','switch')
form.set('customerName','Testkund')
const writes: Record<string,unknown>[]=[]
beforeEach(()=>{
  vi.resetAllMocks()
  writes.length=0
  io.rpc.mockResolvedValue({error:null})
  io.from.mockImplementation(()=>{
    const conditions:Record<string,unknown>={}
    const q={select:()=>q,eq:(key:string,value:string)=>{conditions[key]=value;return q},in:()=>q,
      single:async()=>({data:{id:'switch',validation_snapshot:{}}}),
      maybeSingle:async()=>({data:{state:'live',readiness_check_id:'verified'}}),
      update:()=>{writes.push(conditions);return q},
      insert:(values:Record<string,unknown>)=>{writes.push(values);return Promise.resolve({error:null})},
      order:async()=>({data:companies.filter(id=>!conditions.company_id||conditions.company_id===id)
        .map(company_id=>({company_id,id:company_id+conditions.message_code,status:'queued'}))}),
    }
    return q
  })
})
it.each(companies)('läser och avbryter bara oskickade testutkast för %s',async companyId=>{
  io.context.mockResolvedValue({userId:'user',companyId})
  io.get.mockResolvedValue({company_id:companyId})
  form.set('companyId','other')
  await updateEdielPortalSwitchTestDataAction(form)
  expect(io.status.mock.calls.map(([arg])=>arg.edielMessageId)).toEqual([companyId+'Z03',companyId+'Z04'])
  for(const [arg] of io.status.mock.calls) expect(arg.switchCancellation).toMatchObject({companyId,switchRequestId:'switch',expectedStatus:'queued'})
  expect(io.check).toHaveBeenCalledWith('user',companyId)
  expect(writes.map(row=>row.company_id)).toEqual([companyId,companyId])
})
it('nekar främmande ärende före varje ändring',async()=>{
  io.context.mockResolvedValue({userId:'user',companyId:'agent-one'})
  io.get.mockResolvedValue({company_id:'agent-two'})
  await expect(updateEdielPortalSwitchTestDataAction(form)).rejects.toThrow()
  expect(writes).toEqual([])
  expect(io.status).not.toHaveBeenCalled()
})
it.each(companies)('binder även den lokala loggraden till %s',async companyId=>{
  await approveFirstProductionSend({actorUserId:'user',companyId})
  expect(writes.map(row=>row.company_id)).toEqual([companyId])
})
it('binder även själva statusbytet till det tidigare lästa utkastet',async()=>{
  const {updateEdielMessageStatus} = await vi.importActual<typeof import('@/lib/ediel/db')>('@/lib/ediel/db')
  const predicates:Record<string,string>={}
  const q = {update:()=>q,eq:(key:string,value:string)=>{predicates[key]=value;return q},select:()=>q,
    single:async()=>({error:new Error('Ingen oförändrad rad')})}
  io.from.mockReturnValue(q)
  await expect(updateEdielMessageStatus({edielMessageId:'draft',actorUserId:'user',status:'cancelled',
    switchCancellation:{companyId:'agent-one',switchRequestId:'switch',messageCode:'Z04',expectedStatus:'prepared'}})).rejects.toThrow('Ingen oförändrad rad')
  expect(predicates).toEqual({id:'draft',company_id:'agent-one',status:'prepared',message_family:'PRODAT',
    message_code:'Z04',direction:'outbound',environment:'test',switch_request_id:'switch'})
})
