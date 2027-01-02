// r4456: NY.42
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { getPermissionMeta } from '@/lib/rbac/catalog'
import { findAdminPathPattern } from '@/lib/admin/adminPathAccess'
import { archiveContext } from '@/app/admin/ediel/metering-archive/accessContext'
import Access from '@/app/admin/ediel/metering-archive/access/page'
import { changeArchiveAccess } from '@/app/admin/ediel/metering-archive/access/actions'

const io = vi.hoisted(()=>({rpc:vi.fn(),guard:vi.fn(),scope:vi.fn(),write:vi.fn()}))
vi.mock('@/lib/admin/guards',()=>({requireAdminPageAccess:io.guard,requireCompanyOperationalActionAccess:io.write}))
vi.mock('@/lib/tenant/scope',()=>({requireOperationalCompanyId:io.scope}))
vi.mock('@/lib/supabase/server',()=>({createSupabaseServerClient:async()=>({rpc:io.rpc})}))
vi.mock('next/navigation',()=>({redirect:(url:string)=>{throw Error(url)}}))
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}))
const id=(n:number)=>'217b0000-0000-4000-8000-00000000000'+n
const companyId=id(1),userId=id(4),target=id(5)
const path='/admin/ediel/metering-archive'
const auth=(owner:boolean,canRead=false,c=companyId)=>({data:{owner,canRead,companyId:c},error:null})
const page=async()=>renderToStaticMarkup(await Access({searchParams:Promise.resolve({})}))
function form(c=companyId,who=target,enabled='true'){
 const f=new FormData()
 f.set('companyId',c); f.set('userId',who); f.set('enabled',enabled)
 f.set('ownerId',userId)
 return f
}
beforeEach(()=>{
 vi.resetAllMocks()
 io.guard.mockResolvedValue({companyId,userId,isPlatformAdmin:true})
 io.write.mockResolvedValue({companyId,userId})
 io.scope.mockResolvedValue(companyId)
})
it('registers guarded pages and a high-risk named permission',()=>{
 expect(findAdminPathPattern(path)).toBe(path)
 expect(findAdminPathPattern(path+'/access')).toBe(path+'/access')
 expect(getPermissionMeta('metering.archive.read').risk).toBe('high')
})
it('does not infer reader access from platform or owner status',async()=>{
 io.rpc.mockResolvedValueOnce(auth(true))
 expect(await archiveContext()).toEqual({companyId,userId,owner:true,canRead:false})
 io.rpc.mockResolvedValueOnce(auth(false,true))
 expect(await page()).not.toContain('Ge åtkomst')
 expect(io.rpc).toHaveBeenCalledTimes(2)
})
it('stops stale scope and forged receipts across three companies',async()=>{
 io.scope.mockResolvedValueOnce(id(2))
 expect(await archiveContext()).toBeNull()
 expect(io.rpc).not.toHaveBeenCalled()
 io.rpc.mockResolvedValueOnce(auth(true,true,id(3)))
 expect(await archiveContext()).toBeNull()
})
it('offers individual grant and revocation without exposing foreign members',async()=>{
 const members=[{userId:target,name:'Anna',email:null,enabled:false,eligible:true},{userId:id(6),name:'Bo',email:null,enabled:true,eligible:false}]
 io.rpc.mockResolvedValueOnce(auth(true)).mockResolvedValueOnce({data:{companyId,members},error:null})
 const html=await page()
 expect(html).toContain('Ge åtkomst')
 expect(html).toContain('Återkalla')
 io.rpc.mockResolvedValueOnce(auth(true)).mockResolvedValueOnce({data:{companyId:id(2),members},error:null})
 expect(await page()).not.toContain('Anna')
})
it.each([true,false])('checks actor and tenant on mutation %s',async enabled=>{
 io.rpc.mockResolvedValueOnce(auth(true)).mockResolvedValueOnce({data:{companyId,userId:target,enabled,changed:true},error:null})
 await expect(changeArchiveAccess(form(companyId,target,String(enabled)))).rejects.toThrow('ok=')
 expect(io.write).toHaveBeenCalledWith(companyId)
 expect(io.rpc).toHaveBeenLastCalledWith('gridex_set_metering_archive_access_v1',{p_company_id:companyId,p_user_id:target,p_enabled:enabled})
})
it('rejects self-grant, other tenant, malformed flag, stale owner and privileged non-owner',async()=>{
 io.rpc.mockResolvedValue(auth(true))
 for(const f of [form(companyId,userId),form(id(2)),form(companyId,target,'yes')]) await expect(changeArchiveAccess(f)).rejects.toThrow('error=')
 io.write.mockResolvedValueOnce({userId:id(9),companyId})
 await expect(changeArchiveAccess(form())).rejects.toThrow('error=')
 io.rpc.mockResolvedValue(auth(false,true))
 await expect(changeArchiveAccess(form())).rejects.toThrow('error=')
 expect(io.rpc.mock.calls.every(([name])=>name==='gridex_metering_archive_access_v1')).toBe(true)
})
it('rejects a stale owner form before calling the writer',async()=>{
 io.rpc.mockResolvedValue(auth(true))
 const f=form()
 f.set('ownerId',id(6))
 await expect(changeArchiveAccess(f)).rejects.toThrow('error=')
 expect(io.write).not.toHaveBeenCalled()
})
it('reports a mismatched write receipt as an error',async()=>{
 io.rpc.mockResolvedValueOnce(auth(true)).mockResolvedValueOnce({data:{companyId:id(2),userId:target,enabled:true,changed:true},error:null})
 await expect(changeArchiveAccess(form())).rejects.toThrow('error=')
})

it('visar bara medlemmar med giltiga behörighetsflaggor',async()=>{
 const member={userId:target,name:'Anna',email:null,enabled:false,eligible:true}
 io.rpc.mockResolvedValueOnce(auth(true)).mockResolvedValueOnce({data:{companyId,members:[
  {...member,userId:id(6),name:'Felrad',enabled:'false'},member,
 ]},error:null})
 const html=await page()
 expect(html).toContain('Anna')
 expect(html).not.toContain('Felrad')
})
