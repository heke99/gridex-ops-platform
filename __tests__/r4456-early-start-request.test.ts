// r4456: NY.12
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getEarlyStartOffer, getWebsiteEarlyStartOffer, hasWithdrawalInformation, recordEarlyStartRequest, withEarlyStartEvidence } from '@/lib/customer-legal/earlyStartRequest'
import { submitPortalWithdrawal } from '@/lib/customer-legal/portalWithdrawal'
import { switchWithdrawalBySite } from '@/lib/customer-operations/switchWithdrawalPreview'
import SwitchWithdrawalWarning, { WithdrawalPreview } from '@/components/admin/customers/SwitchWithdrawalWarning'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'

const io = vi.hoisted(() => ({ from:vi.fn(), rpc:vi.fn(), event:vi.fn(), select:vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: io }))
vi.mock('@/lib/customer-legal/db', () => ({ scopedSelect: io.select }))
vi.mock('@/lib/customer-legal/records', () => ({ recordCustomerLegalEvent: io.event }))

const offer = { text:'Godkänd provtext', version:2 }
const scope = { companyId:'own', customerId:'person', contractId:'contract' }
const customer = { id:'person', company_id:'own', customer_type:'private' }
const contract = { id:'contract', customer_id:'person', company_id:'own', requested_start_mode:'specific_date',
  requested_start_date:'2027-01-18', site_id:'site', is_distance_agreement:false }
const signed = { ...contract, signed_at:'2027-01-02T13:00:00Z', status:'signed', is_distance_agreement:true,
  signature_snapshot_sha256:'a'.repeat(64), withdrawal_deadline_at:'2027-01-16' }

function rows(c:Record<string,unknown>, person=customer, moveIn:string|null=null) {
  io.from.mockImplementation(table => {
    const data = table === 'customers' ? person : table === 'customer_contracts' ? c : {move_in_date:moveIn}
    const q = { select:()=>q, eq:()=>q, maybeSingle:async()=>({data}) }
    return q
  })
}
beforeEach(()=>{
  vi.resetAllMocks()
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(new Date('2027-01-01T23:10:00Z'))
  rows(contract)
  io.rpc.mockImplementation(async name => ({ data:name==='gridex_early_start_text_v1' ? offer :
    name==='gridex_early_start_contracts_v1' ? [] : true }))
})
afterEach(()=>{ vi.useRealTimers() })

it('visar erbjudandet först på svensk dag och till och med måndag efter fristens lördag',async()=>{
  for (const start of ['2027-01-02','2027-01-16','2027-01-18']) {
    expect(await getWebsiteEarlyStartOffer({ customerType:'private',start })).toEqual(offer)
  }
  for (const start of ['2027-01-01','2027-01-19','2027-01-35','']) {
    expect(await getWebsiteEarlyStartOffer({customerType:'private',start})).toBeNull()
  }
  expect(await getWebsiteEarlyStartOffer({customerType:'business',start:'2027-01-12'})).toBeNull()
  expect(hasWithdrawalInformation('withdrawal_right')).toBe(true)
  expect(hasWithdrawalInformation('power_of_attorney')).toBe(false)
  expect(await getEarlyStartOffer(scope)).toEqual(offer)
  io.rpc.mockResolvedValue({data:null,error:new Error('unavailable')})
  expect(await getEarlyStartOffer(scope)).toBeNull()
})
it('kräver rätt privatkund, bolag, avtal och start, med egen dag för inflytt',async()=>{
  for (const field of ['companyId','customerId','contractId']) expect(await getEarlyStartOffer({...scope,[field]:'other'})).toBeNull()
  rows(contract,{...customer,customer_type:'business'})
  expect(await getEarlyStartOffer(scope)).toBeNull()
  rows({...contract,requested_start_date:null})
  expect(await getEarlyStartOffer(scope)).toBeNull()
  rows({...contract,requested_start_mode:'earliest_possible'},customer,'2027-01-20')
  expect(await getEarlyStartOffer(scope)).toBeNull()
  rows({...contract,requested_start_mode:'earliest_possible'},customer,'2027-01-05')
  expect(await getEarlyStartOffer(scope)).toEqual(offer)
})
it('kräver aktuell text, underlag och giltigt datum för registrering i efterhand',async()=>{
  rows(signed)
  vi.setSystemTime(new Date('2027-02-01T14:00:00Z'))
  const request = {...scope,source:'operator' as const,version:2,actorUserId:'actor',reference:'  diariet  ',requestedOn:'2027-01-03'}
  for (const change of [{reference:' '},{version:1},{requestedOn:'2027-02-03'},{actorUserId:''},{requestedOn:'2027-01-32'}]) {
    expect(await recordEarlyStartRequest({...request,...change})).toBe(false)
  }
  expect(await recordEarlyStartRequest(request)).toBe(true)
  expect(io.rpc).toHaveBeenLastCalledWith('gridex_record_early_start_v1',{p_company:'own',p_customer:'person',p_contract:'contract',
    p_source:'operator',p_actor:'actor',p_requested_on:'2027-01-03',p_reference:'diariet',p_version:2})
})
it('bara registrerad begäran i rätt bolag och avtal tar bort den särskilda varningen, även på gamla byten',async()=>{
  io.rpc.mockImplementation(async (_,args)=>({data:args.p_company==='own'?['contract']:[]}))
  const make = (company:string,id:string)=>({id:'s',company_id:company,customer_id:'person',contract_id:id,site_id:'site',
    request_type:'switch',requested_start_date:'2027-01-18',status:'draft',readiness_snapshot:{
      company_id:company,contract_id:id,site_id:'site',customer_id:'person',requested_start_date:'2027-01-18',
      warnings:[{code:'switch_early_start_request_missing'},{code:'switch_withdrawal_review_required'}],
      switch_withdrawal:{lastWithdrawalDay:'2027-01-18'},
    }}) as unknown as SupplierSwitchRequestRow
  const original = [make('own','contract'),make('own','other'),make('agent-a','contract'),make('agent-b','contract')]
  const render = (request:SupplierSwitchRequestRow) => renderToStaticMarkup(React.createElement(SwitchWithdrawalWarning,{request}))
  const statuses = (await withEarlyStartEvidence(original)).map(render)
  expect(statuses.every(html=>html.includes('Ångerrätt'))).toBe(true)
  expect(statuses.map(html=>html.includes('uttryckliga'))).toEqual([false,true,true,true])
  expect(render(original[0])).toContain('uttryckliga')
  const preview = switchWithdrawalBySite([signed],'own','person','private',new Set(['contract'])).site
  expect(renderToStaticMarkup(React.createElement(WithdrawalPreview,{preview}))).not.toContain('uttryckliga')
  io.rpc.mockRejectedValue(new Error('offline'))
  expect(render((await withEarlyStartEvidence(original))[0])).toContain('uttryckliga')
})
it.each([true,false])('härleder aldrig begäran från faktisk leverans, sparad begäran %s',async saved=>{
  const q = { eq:()=>q,is:()=>q,limit:async()=>({data:[]}),maybeSingle:async()=>({data:{...signed,actual_start_at:saved?null:'2027-01-03'}}) }
  io.select.mockReturnValue(q)
  io.rpc.mockResolvedValue({data:saved?['contract']:[]})
  await submitPortalWithdrawal({companyId:'own',customerIds:['person'],contractId:'contract',actorUserId:'actor'})
  expect(io.event.mock.calls[0][0].details.earlyStartRequested).toBe(saved)
})
