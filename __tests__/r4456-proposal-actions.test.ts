// r4456: NY.63, PM.02
import { beforeEach,expect,it,vi } from 'vitest'
import { reviewProductionProposal } from '@/components/admin/production/proposalActions'
const id=(n:number)=>'20000000-0000-4000-8000-00000000000'+n
const io=vi.hoisted(()=>({guard:vi.fn(),company:vi.fn(),getUser:vi.fn(),read:vi.fn(),write:vi.fn()}))
vi.mock('@/lib/admin/guards',()=>({requireCompanyOperationalActionAccess:io.guard}))
vi.mock('@/lib/tenant/scope',()=>({requireOperationalCompanyId:io.company}))
vi.mock('@/lib/supabase/server',()=>({createSupabaseServerClient:async()=>({auth:{getUser:io.getUser},rpc:io.read})}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:io.write}}))
const target={companyId:id(1),customerId:id(2),pointId:id(3),caseId:id(4)}
const original={...target,siteId:id(6),point:'P',now:'2027-01-02T09:00:00Z',fingerprint:'a'.repeat(64),brp:'12345',
  events:[],messages:[],consumption:[],previous:null,basis:{secret:'hidden'}}
function run(entries:Record<string,string>){
  const form=new FormData()
  for (const [k,v] of Object.entries(entries)) form.set(k,v)
  return reviewProductionProposal(target,{},form)
}
beforeEach(()=>{
  vi.resetAllMocks()
  io.guard.mockResolvedValue({companyId:id(1),userId:id(5)})
  io.company.mockResolvedValue(id(1))
  io.getUser.mockResolvedValue({data:{user:{id:id(5)}}})
  io.read.mockResolvedValue({data:original})
  io.write.mockResolvedValue({data:original})
})
const selection={kind:'move',date:'2027-03-01'}
it('rebuilds the review from verified data before saving, and rechecks on reopening', async()=>{
  const plan=await run({...selection,action:'preview'})
  expect(plan.proposal?.code).toBe('Z03LK')
  expect(JSON.stringify(plan)).not.toContain('hidden')
  expect(io.write).not.toHaveBeenCalled()
  const save={...selection,action:'save',fingerprint:plan.fingerprint!,digest:plan.digest!,confirm:'yes'}
  for(const patch of [{date:'2027-03-02'},{digest:'wrong'},{confirm:'no'}])
    expect((await run({...save,...patch})).status).toContain('Gör om')
  expect(io.write).not.toHaveBeenCalled()
  expect((await run(save)).status).toContain('sparat')
  expect(io.write).toHaveBeenCalledExactlyOnceWith('gridex_production_proposal_v1',expect.objectContaining({
    p_company:id(1),p_customer:id(2),p_point:id(3),p_case:id(4),p_writer:id(5),p_expected:plan.fingerprint,p_choice:selection,p_digest:plan.digest}))
  const previous={selection,digest:plan.digest,fingerprint:plan.fingerprint}
  io.read.mockResolvedValue({data:{...original,previous}})
  expect((await run({action:'open'})).proposal).toEqual(plan.proposal)
  io.read.mockResolvedValue({data:{...original,previous,fingerprint:'changed'}})
  expect((await run({action:'open'})).status).toContain('Gör om')
})
it('refuses another active tenant or user before accessing facts',async()=>{
  io.company.mockResolvedValueOnce(id(7))
  await expect(run(selection)).rejects.toThrow('scope')
  io.getUser.mockResolvedValueOnce({data:{user:{id:id(7)}}})
  await expect(run(selection)).rejects.toThrow('operator')
  expect(io.read).not.toHaveBeenCalled()
  expect(io.write).not.toHaveBeenCalled()
})
