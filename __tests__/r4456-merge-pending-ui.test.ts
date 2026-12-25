// r4456: KUND-1
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import Page from '@/app/admin/customers/duplicates/page'
import { mergeCustomersAction } from '@/app/admin/customers/duplicates/actions'

const io=vi.hoisted(()=>({rpc:vi.fn(),write:true,company:'A',refresh:vi.fn()}))
vi.mock('next/navigation',()=>({redirect:(url:string)=>{throw Error(url)}}))
vi.mock('next/cache',()=>({revalidatePath:io.refresh}))
vi.mock('@/components/admin/AdminHeader',()=>({default:()=>null}))
vi.mock('@/lib/admin/guards',()=>({
  requireAdminPageKeyAccess:async()=>({}),requireAdminActionAccess:async()=>({}),
  requireCompanyOperationalActionAccess:async()=>({userId:'handler'}),
}))
vi.mock('@/lib/customers/protectedIdentity',()=>({protectedCustomerAccess:async()=>'none'}))
vi.mock('@/lib/tenant/adminScope',()=>({resolveAdminTenantReadScope:async()=>({companyId:io.company,isPlatformAdmin:false})}))
vi.mock('@/lib/admin/actionPresentation',()=>({canPresentCompanyOperationalAction:async()=>io.write}))
vi.mock('@/lib/customers/duplicates',()=>({listDuplicateCustomerGroups:async()=>[{
  groupKey:'pair',reason:'Dubblett',candidates:['primary','source'].map(id=>({id,company_id:io.company,full_name:id})),
}]}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{
  rpc:io.rpc,from:()=>({select:()=>({eq:(_key:string,id:string)=>({maybeSingle:async()=>({data:{id,company_id:io.company}})})})}),
}}))
function submit(primary:string,source:string) {
  const data = new FormData()
  data.set('primaryCustomerId',primary)
  data.set('sourceCustomerIds',source)
  data.set('reason','Kontrollerad dubblett')
  return mergeCustomersAction(data)
}
const render = async()=>renderToStaticMarkup(await Page({searchParams:Promise.resolve({notice:'contract_pending'})}))
beforeEach(()=>{io.write=true;vi.resetAllMocks()})

it.each(['A','B','21660'])('avbryter och förklarar hur huvudkund väljs om i %s',async company=>{
  io.company=company
  io.rpc.mockResolvedValueOnce({error:{message:'customer_merge_contract_pending'}})
  await expect(submit('primary','source')).rejects.toThrow('/admin/customers/duplicates?notice=contract_pending')
  expect(io.refresh).not.toHaveBeenCalled()
  expect(io.rpc).toHaveBeenCalledTimes(1)
  const html=await render()
  expect(html).toContain('role="alert"')
  expect(html).toContain('Behåll som huvudkund')
  expect(html).toContain('Om båda')
  expect(html).toContain('slutfaktura')
  expect(html).not.toContain('customer_merge_contract_pending')
  io.rpc.mockResolvedValueOnce({error:null})
  await submit('source','primary')
  expect(io.rpc).toHaveBeenLastCalledWith('gridex_merge_customers_v1',expect.objectContaining({
    p_company_id:company,p_primary_customer_id:'source',p_source_customer_ids:['primary'],p_actor_user_id:'handler',
  }))
})
it('visar ingen sammanslagningsåtgärd för läsare',async()=>{
  io.write=false
  expect(await render()).not.toMatch(/<form|Behåll som huvudkund|role="alert"/)
})
