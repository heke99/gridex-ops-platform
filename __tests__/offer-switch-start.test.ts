import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readOfferStart } from '@/lib/customer-contracts/offerStart'
import { calculateEarliestSwitchStartDate } from '@/lib/operations/switchStartDate'
import { createContractFromOfferAction } from '@/components/admin/customers/contracts/actions'
const mock=vi.hoisted(()=>({rpc:vi.fn(), event:vi.fn(), send:vi.fn(), selection:vi.fn(), fallback:vi.fn(), legacy:false,insert:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}))
vi.mock('next/navigation',()=>({redirect:(url:string)=>{throw Error('REDIRECT:'+url)}}))
vi.mock('@/lib/admin/guards',()=>({requireAdminActionAccess:async()=>({userId:'actor',permissions:['contracts.write']})}))
vi.mock('@/lib/supabase/server',()=>({createSupabaseServerClient:async()=>({auth:{getUser:async()=>({data:{user:{id:'actor'}}})}})}))
vi.mock('@/lib/tenant/entityGuards',()=>({loadCustomerTenantContext:async()=>({companyId:'company'}),assertCustomerSiteTenant:vi.fn(),assertMeteringPointTenant:vi.fn()}))
vi.mock('@/lib/customer-contracts/autoSendSigningLink',()=>({autoSendSigningLinkAfterCreate:mock.send}))
vi.mock('@/lib/customer-contracts/db',()=>({
 getContractOfferById:async()=>({id:'offer',name:'Prov',is_active:true,status:'active',contract_type:'variable_monthly',energy_direction:'consumption',commercial_snapshot:{}}),
 addCustomerContractEvent:mock.event,createCustomerContract:mock.fallback,
}))
vi.mock('@/lib/pricing/commercialModel',async orig=>({
 ...await orig<typeof import('@/lib/pricing/commercialModel')>(),
 commercialModelFromSnapshot:()=>mock.legacy?null:{components:[]}, resolveCommercialSelection:mock.selection,
 mergeFrozenPriceComponentsWithCommercialSelection:()=>[],
}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:mock.rpc,from(table:string){
 if(table==='customer_contracts')return {insert:mock.insert}
 const query={select:()=>query,eq:()=>query,maybeSingle:async()=>({data:table==='customers'?{customer_type:'private'}:{price_area_code:'SE3',annual_consumption_kwh:1234}})}
 return query
}}}))
function form(mode?:string,date=''){
 const f=new FormData()
 for(const [k,v] of Object.entries({customer_id:'customer',contract_offer_id:'offer',site_id:'site',metering_point_id:'meter',signing_method:'draft',starts_at:date}))f.set(k,v)
 if(mode)f.set('requested_start_mode',mode)
 return f
}
beforeEach(()=>{
 vi.useFakeTimers({now:new Date('2026-11-30T23:30:00Z'),toFake:['Date']})
 vi.clearAllMocks();mock.legacy=false
 mock.selection.mockReturnValue({priceOption:{price_option_reference:'choice'},selectedComponentReferences:[],mandatoryComponentReferences:[],conditionalComponentReferences:[]})
 mock.rpc.mockImplementation(async (_name,p)=>({data:{contract:{id:'draft',company_id:'company',customer_id:'customer',expected_start_at:p.p_contract.starts_at,...p.p_contract}}}))
})
afterEach(()=>vi.useRealTimers())
it.each(['earliest_possible','specific_date'])('keeps %s in pricing and the only canonical insert',async mode=>{
 const fixed=mode==='specific_date'
 const day=fixed?'2027-01-21':calculateEarliestSwitchStartDate({requestType:'switch',today:'2026-12-01'}).earliestValidStartDate
 await expect(createContractFromOfferAction(form(mode,fixed?day:''))).rejects.toThrow('REDIRECT:/admin/customers/customer/contracts/draft/signature')
 expect(mock.selection).toHaveBeenCalledWith(expect.objectContaining({startDate:day}))
 expect(mock.rpc).toHaveBeenCalledTimes(1)
 expect(mock.rpc).toHaveBeenCalledWith('gridex_create_internal_customer_contract_v1',expect.objectContaining({
   p_company_id:'company',p_customer_id:'customer',p_metering_point_id:'meter',p_site_id:'site',p_actor_user_id:'actor',
   p_contract:expect.objectContaining({status:'draft',signed_at:null,starts_at:day,requested_start_mode:mode,requested_start_date:day,
     calculated_earliest_start_date:fixed?null:day,start_date_source:'internal_offer_switch'})}))
 expect(mock.send).not.toHaveBeenCalled();expect(mock.fallback).not.toHaveBeenCalled()
})
it.each([['',''],['','2027-01-01'],['specific_date',''],['specific_date','2027-02-29'],['earliest_possible','2027-01-01'],['move_in','2027-01-01']])('refuses %s %s before insert',async(mode,date)=>{
 await expect(createContractFromOfferAction(form(mode,date))).resolves.toMatchObject({status:'invalid'})
 expect(mock.rpc).not.toHaveBeenCalled();expect(mock.send).not.toHaveBeenCalled();expect(mock.fallback).not.toHaveBeenCalled()
})
it.each(['requested_start_mode','requested_start_date','calculated_earliest_start_date','starts_at','expected_start_at','start_date_source'])('refuses conflicting %s',key=>{
 const f=form('specific_date','2027-02-01');f.append(key,'2027-02-01')
 expect(readOfferStart(f,'consumption',false)).toMatchObject({status:'invalid'})
})
it('avoids recalculation for a signed original, keeps a specific date and leaves generation alone',()=>{
 expect(readOfferStart(form('earliest_possible'),'consumption',true)).toMatchObject({status:'invalid'})
 expect(readOfferStart(form('specific_date','2026-12-01'),'consumption',true)).toMatchObject({start:{requested_start_date:'2026-12-01'}})
 expect(readOfferStart(form(),'production',false)).toEqual({start:null})
 expect(readOfferStart(form('earliest_possible'),'production',false)).toMatchObject({status:'invalid'})
})
it('does not request signing if a legacy RPC response drops the mode',async()=>{
 mock.rpc.mockResolvedValueOnce({data:{contract:{id:'draft',company_id:'company',customer_id:'customer',starts_at:'2027-01-01'}}})
 const f=form('specific_date','2027-01-01');f.set('signing_method','send_for_signing')
 await expect(createContractFromOfferAction(f)).rejects.toThrow('Kontrollera startvalet')
 expect(mock.send).not.toHaveBeenCalled();expect(mock.event).not.toHaveBeenCalled()
})
it('no second insert after an inconclusive command',async()=>{
 mock.rpc.mockResolvedValueOnce({data:null,error:null})
 await expect(createContractFromOfferAction(form('specific_date','2027-01-01'))).rejects.toThrow('kunde inte bekräftas')
 expect(mock.fallback).not.toHaveBeenCalled();expect(mock.send).not.toHaveBeenCalled()
})
it('writes an older offer start with the actual fallback writer and no second update',async()=>{
 const real=await vi.importActual<typeof import('@/lib/customer-contracts/db')>('@/lib/customer-contracts/db')
 mock.legacy=true
 mock.fallback.mockImplementation(real.createCustomerContract)
 mock.insert.mockImplementation(data=>({select:()=>({single:async()=>({data})})}))
 const day='2027-01-21'
 await expect(createContractFromOfferAction(form('specific_date',day))).rejects.toThrow('REDIRECT:/admin/customers/customer/contracts/')
 expect(mock.insert).toHaveBeenCalledTimes(1)
 expect(mock.insert).toHaveBeenCalledWith(expect.objectContaining({company_id:'company',customer_id:'customer',contract_offer_id:'offer',
  starts_at:day,expected_start_at:day,requested_start_date:day,requested_start_mode:'specific_date',calculated_earliest_start_date:null,start_date_source:'internal_offer_switch'}))
 expect(mock.rpc).not.toHaveBeenCalled();expect(mock.send).not.toHaveBeenCalled()
})
