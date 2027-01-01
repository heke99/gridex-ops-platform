import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import CapwayCodesPage from '@/app/admin/billing/integrations/capway/page'
import { saveCapwayCodes } from '@/app/admin/billing/integrations/capway/actions'
import { retryCapwayInvoiceAction } from '@/app/admin/billing/invoices/[id]/capway-actions'

const io = vi.hoisted(() => ({
  company: '10000000-0000-4000-8000-000000000001', connection: '10000000-0000-4000-8000-000000000002',
  actor: '10000000-0000-4000-8000-000000000003', rpc: vi.fn(), retry: vi.fn(), mayEdit: vi.fn(),
  guard: vi.fn(), protected: vi.fn(), eq: vi.fn(), read: vi.fn(), provider: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (url:string) => { throw Error(url) }, unstable_rethrow: vi.fn() }))
vi.mock('next/link', () => ({default: 'a'}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageKeyAccess: async () => ({userId:io.actor}), requireCompanyOperationalActionAccess:io.guard }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentCompanyOperationalAction:io.mayEdit }))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminSelectedCompanyReadScope: async () => ({companyId:io.company,companyName:'Provbolaget'}) }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId:async () => io.company }))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites:vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient:async () => ({auth:{getUser:async()=>({data:{user:{id:io.actor}}})}}) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService:{rpc:io.rpc} }))
vi.mock('@/lib/billing/providers/registry', () => ({ loadTenantInvoiceProviderSelection:io.provider }))
vi.mock('@/lib/billing/consolidatedInvoiceAdmin', () => ({ requireInvoiceActionScope: async () => ({companyId:io.company,user:{id:io.actor}}) }))
vi.mock('@/lib/billing/invoiceApprovedDispatch', () => ({retryCapwayInvoice:io.retry}))
vi.mock('@/lib/customers/protectedIdentity', () => ({customerFileAccess:io.protected}))
vi.mock('@/lib/supabase/tenantDb', () => ({
  tenantDb: () => {
    const chain = {unscoped:()=>chain,from:()=>chain,select:()=>chain,eq:(key:string,val:string)=>{io.eq(key,val);return chain},maybeSingle:io.read}
    return chain
  },
}))
function form() {
  const values = new FormData()
  for (const [k,v] of Object.entries({
    company:io.company,connection:io.connection,version:'version',environment:'test',
    default_service:'service',default_preferred_channel:'Email',default_payment_product_code:'product',
    default_payment_code:'',skip_default_payment_code:'yes',default_form_code:'form',default_print_code:'print',
    secret_reference:'not-a-code',item:io.connection,invoice:io.actor,task:io.company,
  })) values.set(k,v)
  return values
}
const render = async () => renderToStaticMarkup(await CapwayCodesPage({searchParams:Promise.resolve({})}))
beforeEach(()=>{
  vi.resetAllMocks()
  vi.stubGlobal('React', React)
  io.guard.mockResolvedValue({userId:io.actor,companyId:io.company})
  io.mayEdit.mockResolvedValue(true)
  io.protected.mockResolvedValue('none')
  io.provider.mockResolvedValue({invoice_export_target_system:'capway_aptic',billing_provider_environment:'test'})
  io.read.mockResolvedValue({data:{id:io.connection,updated_at:'version',settings:{default_service:'vald',default_payment_code:null,secret:'skall-inte-visas'}}})
  io.rpc.mockResolvedValue({data:true,error:null})
})
it('visar bara det valda bolagets sex koder och skiljer bortvald från saknad', async () => {
  const html=await render()
  expect(io.eq.mock.calls).toEqual([['company_id',io.company],['provider','capway_aptic'],['environment','test']])
  expect(html).toContain('vald')
  expect(html).not.toContain('skall-inte-visas')
  expect(html.match(/name="default_/g)).toHaveLength(6)
  expect(html.match(/checked=""/g)).toHaveLength(1)
})
it('visar inte koderna för den som saknar behörighet', async () => {
  io.mayEdit.mockResolvedValue(false)
  expect(await render()).not.toContain('Spara koder')
  expect(io.read).not.toHaveBeenCalled()
})
it('skickar bara sex val till databasen, aldrig andra inställningar', async () => {
  await expect(saveCapwayCodes(form())).rejects.toThrow('result=saved')
  expect(io.rpc).toHaveBeenCalledWith('gridex_save_capway_codes_v1',{
    p_company_id:io.company,p_actor_user_id:io.actor,p_connection_id:io.connection,p_environment:'test',p_expected_at:'version',
    p_codes:{default_service:'service',default_preferred_channel:'Email',default_payment_product_code:'product',
      default_payment_code:null,default_form_code:'form',default_print_code:'print'},
  })
  io.rpc.mockResolvedValue({data:null,error:{message:'stale'}})
  await expect(saveCapwayCodes(form())).rejects.toThrow('result=changed')
})
it.each(['default_service','default_print_code','skip_default_payment_code'])('stoppar tomt eller uteblivet val %s',async field=>{
  const data=form()
  data.set(field,' ')
  await expect(saveCapwayCodes(data)).rejects.toThrow('result=invalid')
  expect(io.rpc).not.toHaveBeenCalled()
})
it('nekar bolagsbyte efter visning för både sparande och nytt försök',async()=>{
  const data=form()
  data.set('company',io.actor)
  await expect(saveCapwayCodes(data)).rejects.toThrow('bolaget')
  await expect(retryCapwayInvoiceAction(data)).rejects.toThrow('bolag')
  expect(io.rpc).not.toHaveBeenCalled()
  expect(io.retry).not.toHaveBeenCalled()
})
it('respekterar skyddad kund och lämnar inte ut interna fel',async()=>{
  io.protected.mockResolvedValueOnce('denied')
  await expect(retryCapwayInvoiceAction(form())).rejects.toThrow('faktura')
  expect(io.retry).not.toHaveBeenCalled()
  io.retry.mockRejectedValue(new Error('internt fel'))
  await expect(retryCapwayInvoiceAction(form())).rejects.toThrow('capway=check')
  expect(io.retry).toHaveBeenCalledTimes(1)
})
