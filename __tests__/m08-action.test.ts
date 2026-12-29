import { beforeEach, describe, expect, it, vi } from 'vitest'

const m=vi.hoisted(()=>({save:vi.fn(), session:vi.fn(), read:vi.fn(), rpc:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}))
vi.mock('next/navigation',()=>({redirect:(path:string)=>{throw Error(path)}}))
vi.mock('@/lib/ediel/reviews/ruleReviewAccess',async real=>({
 ...await real<typeof import('@/lib/ediel/reviews/ruleReviewAccess')>(),
 requireRuleReviewActor:async()=>({companyId:'selected',actorUserId:'authenticated-user'}),
}))
vi.mock('@/lib/supabase/server',()=>({createSupabaseServerClient:m.session}))
vi.mock('@/lib/ediel/reviews/ruleReviewStore',async real=>({
 ...await real<typeof import('@/lib/ediel/reviews/ruleReviewStore')>(),readRuleReview:m.read,
}))
vi.mock('@/lib/metering/meteringDeadlineReviews',()=>({documentMeteringReview:m.save}))
import { documentRuleReviewAction } from '@/app/admin/ediel/rule-reviews/actions'

const id='70600000-0000-4000-8000-000000000001'
const mail={id,received_at:'2026-10-25T02:25:00+00:00'}
const call=(value:string|undefined=id)=>{
 const f=new FormData()
 f.set('review_id','chosen')
 f.set('company_id','untrusted')
 f.set('environment','production')
 if(value!==undefined)f.set('report_message_id',value)
 return documentRuleReviewAction(f)
}
beforeEach(()=>{
 vi.resetAllMocks()
 m.session.mockResolvedValue({rpc:m.rpc})
 m.read.mockResolvedValue({rule_id:'M08',company_id:'selected',environment:'test',id:'chosen',status:'action_required'})
 m.rpc.mockResolvedValue({data:[mail],error:null})
})
describe('M08 form report selection',()=>{
 it('uses the actor and stored review, then saves once',async()=>{
   await expect(call()).rejects.toThrow('?ok=1')
   expect(m.rpc).toHaveBeenCalledWith('gridex_m08_report_options_v1',{p_company_id:'selected',p_environment:'test'})
   expect(m.save).toHaveBeenCalledTimes(1)
   expect(m.save).toHaveBeenCalledWith(expect.objectContaining({companyId:'selected',documentation:expect.objectContaining({reportMessageId:id})}))
 })
 it('supports a missing report',async()=>{
   await expect(call('')).rejects.toThrow('?ok=1')
   expect(m.rpc).not.toHaveBeenCalled()
   expect(m.save).toHaveBeenCalledTimes(1)
 })
 it.each([
   ['different company or expired assignment',[]],
   ['different environment',[{...mail,id:'70600000-0000-4000-8000-000000000002'}]],
   ['ambiguous response',[mail,mail]],['missing response',null],
   ['unexpected response',[{...mail,raw_email:'synthetic'}]],
   ['incomplete response',[{id}]],['partial list',[mail,{}]],
   ['more than allowed',Array.from({length:101},()=>mail)],
 ])('rejects %s before persisting',async(_,data)=>{
   m.rpc.mockResolvedValue({data,error:null})
   await expect(call()).rejects.toThrow('?error=')
   expect(m.save).not.toHaveBeenCalled()
 })
 it('rejects a selected mail when the lookup fails',async()=>{
   m.rpc.mockResolvedValue({data:[mail],error:{message:'unavailable'}})
   await expect(call()).rejects.toThrow('?error=')
   expect(m.save).not.toHaveBeenCalled()
 })
 it('does not save a malformed identifier',async()=>{
   await expect(call('bad')).rejects.toThrow('?error=')
   expect(m.save).not.toHaveBeenCalled()
   expect(m.rpc).not.toHaveBeenCalled()
 })
 it('prevents an unintentional removal when the stored option is no longer visible',async()=>{
   m.read.mockResolvedValue({rule_id:'M08',company_id:'selected',environment:'test',documentation:{reportMessageId:id},status:'late'})
   m.rpc.mockResolvedValue({data:[],error:null})
   await expect(call('')).rejects.toThrow('?error=')
   await expect(documentRuleReviewAction(new FormData())).rejects.toThrow('?error=')
   expect(m.save).not.toHaveBeenCalled()
 })
 it('does not silently replace an unavailable option',async()=>{
   m.read.mockResolvedValue({rule_id:'M08',company_id:'selected',environment:'test',documentation:{reportMessageId:'70600000-0000-4000-8000-000000000003'}})
   await expect(call()).rejects.toThrow('?error=')
   expect(m.save).not.toHaveBeenCalled()
 })
 it('allows an explicit empty option only if the previous selection remains available',async()=>{
   m.read.mockResolvedValue({rule_id:'M08',company_id:'selected',environment:'test',documentation:{reportMessageId:id}})
   await expect(call('')).rejects.toThrow('?ok=1')
   expect(m.rpc).toHaveBeenCalledTimes(1)
   expect(m.save).toHaveBeenCalledTimes(1)
 })
 it('refuses duplicate form values',async()=>{
   const f=new FormData()
   f.append('report_message_id','')
   f.append('report_message_id',id)
   await expect(documentRuleReviewAction(f)).rejects.toThrow('?error=')
   expect(m.save).not.toHaveBeenCalled()
 })
 it('refuses a closed review or mismatched company',async()=>{
   for (const patch of [{status:'resolved'},{company_id:'elsewhere'},{environment:'other'}]){
     m.read.mockResolvedValue({rule_id:'M08',company_id:'selected',environment:'test',...patch})
     await expect(call()).rejects.toThrow('?error=')
   }
   expect(m.save).not.toHaveBeenCalled()
 })
})
