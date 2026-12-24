// r4456: NY.53
import {expect,it,vi} from 'vitest'
import {saveAgentSetting} from '@/app/admin/ediel/ny-elhandlare/actions'
const h = vi.hoisted(()=>({guard:vi.fn(),rpc:vi.fn()}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:h.guard}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:h.rpc}}))
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}))
vi.mock('next/navigation',()=>({redirect:(url:string)=>{throw Error(url)}}))
it('kräver superadmin och explicit miljö för gemensam inställning',async()=>{
  const data = new FormData()
  data.set('environment','test')
  data.set('ediel_id','11001')
  h.guard.mockResolvedValue({roles:['platform_admin'],userId:'admin'})
  await expect(saveAgentSetting(data)).rejects.toThrow()
  expect(h.rpc).not.toHaveBeenCalled()
  h.guard.mockResolvedValue({roles:['super_admin'],userId:'admin'})
  h.rpc.mockResolvedValue({error:null})
  await expect(saveAgentSetting(data)).rejects.toThrow('agentSaved')
  expect(h.rpc).toHaveBeenCalledWith('gridex_admin_set_platform_agent_v1',{p_environment:'test',p_ediel_id:'11001',p_actor_user_id:'admin'})
})
