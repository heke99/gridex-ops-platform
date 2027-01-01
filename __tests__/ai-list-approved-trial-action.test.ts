import { beforeEach, expect, it, vi } from 'vitest'
import { registerAiListTrialAction } from '@/app/admin/platform/go-live/ai-list-trial-actions'

const io = vi.hoisted(() => ({guard:vi.fn(), list:vi.fn(), rpc:vi.fn(), state:vi.fn()}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url:string) => { throw Error(decodeURIComponent(url)) } }))
vi.mock('@/lib/admin/guards', () => ({requirePlatformAdminActionAccess:io.guard}))
vi.mock('@/lib/ediel/db', () => ({getEdielMessageById:io.list}))
vi.mock('@/lib/ediel/scopedCapabilityReadiness', () => ({getScopedEdielProductionReadiness:io.state}))
vi.mock('@/lib/supabase/service', () => ({supabaseService:{rpc:io.rpc}}))
const company='11111111-1111-4111-8111-111111111111'
const list='11111111-1111-4111-8111-111111111112'
const admin='11111111-1111-4111-8111-111111111113'
function submit() {
  const form=new FormData()
  for (const [k,v] of Object.entries({list,reference:'prov-AGT',tested:'2025-01-02',valid:'2027-01-02'})) form.set(k,v)
  return registerAiListTrialAction(company,form)
}
beforeEach(() => {
  vi.resetAllMocks()
  io.guard.mockResolvedValue({isPlatformAdmin:true,roles:['super_admin'],userId:admin})
  io.list.mockResolvedValue({id:list,company_id:company,environment:'production',direction:'outbound',message_family:'AI_LIST',message_code:'AI'})
  io.state.mockResolvedValue({scope:{actorId:'actor'},dependencyHash:'scope',dependencies:{deploymentCapabilityFingerprint:'release',rulepackHash:'pack'}})
  io.rpc.mockResolvedValue({data:'11111111-1111-4111-8111-111111111114',error:null})
})
it('kräver superadmin före läsningen', async () => {
  io.guard.mockResolvedValue({isPlatformAdmin:true,roles:['platform_admin'],userId:admin})
  await expect(submit()).rejects.toThrow('saknar rätt')
  expect(io.list).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
})
it('nekar ett annat bolags lista', async () => {
  io.list.mockResolvedValue({id:list,company_id:'annan',environment:'production',direction:'outbound',message_family:'AI_LIST',message_code:'AI'})
  await expect(submit()).rejects.toThrow('status=blocked')
  expect(io.rpc).not.toHaveBeenCalled()
})
it('binder datum och referens till listans befintliga bolag och version utan att sända', async () => {
  await expect(submit()).rejects.toThrow('status=prepared')
  expect(io.list).toHaveBeenCalledWith(list,{companyId:company})
  expect(io.rpc).toHaveBeenCalledTimes(1)
  expect(io.rpc).toHaveBeenCalledWith('ediel_register_ai_list_trial_v1',{
    p_company_id:company,p_actor_user_id:admin,p_message_id:list,p_legal_actor_id:'actor',p_release_sha:'release',
    p_rulepack_hash:'pack',p_expected_dependency_hash:'scope',p_tested_on:'2025-01-02',p_reference:'prov-AGT',p_valid_through:'2027-01-02',
  })
})
it('saknat kvitto ger aldrig framgång', async () => {
  io.rpc.mockResolvedValue({data:null,error:null})
  await expect(submit()).rejects.toThrow('status=blocked')
})
