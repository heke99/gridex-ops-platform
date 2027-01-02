// r4456: NY.53
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}))
vi.mock('next/navigation',()=>({redirect:(url:string)=>{throw Error(url)}}))
vi.mock('@/lib/admin/guards',()=>({requirePlatformAdminActionAccess:async()=>({userId:'handläggare'})}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
import { Areas, areasReady } from '@/app/admin/ediel/ny-elhandlare/areas'
import { saveAreasAction } from '@/app/admin/ediel/ny-elhandlare/area-actions'

const company='00000000-0000-4000-8000-000000000001'
it('markerar upptäckta områden utan att lägga in dem i inmatningsfältet', async()=>{
  rpc.mockResolvedValue({data:{expected:['AAA'],ready:false,areas:[{code:'BBB',expected:false,consumption:'10001',production:null}]}})
  const html=renderToStaticMarkup(await Areas({company,env:'test'}))
  expect(html).toContain('BBB')
  expect(html).toContain('Produktion · saknas')
  expect(html).toContain('>AAA</textarea>')
  expect(await areasReady(company,'test')).toBe(false)
})
it('sparar flera områden för vald miljö med inloggad handläggare', async()=>{
  rpc.mockResolvedValue({error:null})
  const form=new FormData()
  form.set('company_id',company)
  form.set('environment','production')
  form.set('codes',' AAA\nBBB\n')
  await expect(saveAreasAction(form)).rejects.toThrow('saved=1')
  expect(rpc).toHaveBeenLastCalledWith('gridex_admin_set_supplier_areas_v1',{p_company_id:company,p_environment:'production',p_codes:['AAA','BBB'],p_actor_user_id:'handläggare'})
})

it('visar giltiga områden men markerar inte en skadad lista som klar', async()=>{
  const area={code:'AAA',expected:true,consumption:'10001',production:'10001'}
  rpc.mockResolvedValue({data:{expected:['AAA','BBB'],ready:true,areas:[{...area,code:17},area]}})
  const html=renderToStaticMarkup(await Areas({company,env:'test'}))
  expect(html).toContain('Förbrukning · 10001')
  expect(html).toContain('GX-AREAS-ROW')
  expect(html).toContain('AAA\nBBB</textarea>')
  expect(await areasReady(company,'test')).toBe(false)
  rpc.mockResolvedValue({data:{expected:['AAA',null],ready:true,areas:[area]}})
  expect(renderToStaticMarkup(await Areas({company,env:'test'}))).not.toContain('<textarea')
})
