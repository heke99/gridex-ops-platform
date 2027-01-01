import {beforeEach, expect, it, vi} from 'vitest'

const m=vi.hoisted(()=>({guard:vi.fn(),rpc:vi.fn(),source:vi.fn(),delivery:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('@/lib/ediel/retention/customerRecordClasses',()=>({requireContractRecordsAvailable:m.guard}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{from:m.source,rpc:m.rpc}}))
vi.mock('@/lib/email/sendCompanyEmail',()=>({sendCompanyEmail:m.delivery}))
vi.mock('@/lib/email/emailOutbox',()=>({sendContractSignatureEmailNow:m.delivery}))

import {sendOnlineContractSignatureRequest} from '@/lib/customer-contracts/onlineSigning'
const target={id:'customer-a',company_id:'company-a',normalized_email:'buyer@example.invalid'}
const request={companyId:'company-a',customerId:'customer-a',contractId:'contract-a',actorUserId:'staff-a',recipientEmail:'  Buyer@Example.invalid '}
// The customer type is read after the contact and decides whether an online fullmakt is possible.
const customerType={eq:()=>customerType,maybeSingle:async()=>({data:{customer_type:'private'},error:null})}
// Avtalet kommer från prislistan. Läsningen avgör bara om ett handskrivet pris behöver kompletteras, och gäller alltid bolagets och kundens avtal.
const contractFilters: [string,unknown][]=[]
const contract={select:()=>contract,eq:(key:string,value:string)=>{contractFilters.push([key,value]);return contract},maybeSingle:async()=>({data:{status:'pending_signature',signed_at:null,contract_offer_id:'offer-a'},error:null})}
const reset=(row:unknown,error:unknown=null)=>{
  const filters: [string,unknown][]=[]
  const q={
    select:(columns:string)=>{if(columns==='customer_type')return customerType;expect(columns).toBe('id,company_id,normalized_email');return q},
    eq:(key:string,value:string)=>{filters.push([key,value]);return q},
    is:(key:string,value:null)=>{filters.push([key,value]);return q},
    maybeSingle:async()=>({data:row,error}),
  }
  m.source.mockImplementation((table:string)=>{if(table==='customer_contracts')return contract;expect(table).toBe('customers');return q})
  return filters
}
beforeEach(()=>{
  vi.resetAllMocks()
  m.guard.mockResolvedValue(undefined)
  m.rpc.mockRejectedValue(new Error('synthetic queue boundary'))
})
it('kontrollerar avtalsåtkomst före kontakt och behåller vald avsändare, mottagare och rent kökommando',async()=>{
  const filters=reset(target)
  const command={id:'command-a',expectedRequestId:'old-request-a'}
  await expect(sendOnlineContractSignatureRequest({...request,command})).rejects.toThrow('synthetic queue boundary')
  expect(m.guard).toHaveBeenCalledWith({companyId:request.companyId,contractId:request.contractId})
  expect(m.guard.mock.invocationCallOrder[0]).toBeLessThan(m.source.mock.invocationCallOrder[0])
  expect(m.source.mock.invocationCallOrder[0]).toBeLessThan(m.rpc.mock.invocationCallOrder[0])
  expect(filters).toEqual([['company_id','company-a'],['company_id','company-a'],['id','customer-a'],['archived_at',null],['anonymized_at',null],['merged_into_customer_id',null]])
  expect(contractFilters).toEqual([['company_id','company-a'],['id','contract-a'],['customer_id','customer-a']])
  expect(m.rpc).toHaveBeenCalledTimes(1)
  expect(m.rpc).toHaveBeenCalledWith('gridex_queue_customer_contract_signature_command_v1',{
    p_company_id:'company-a',p_customer_id:'customer-a',p_contract_id:'contract-a',p_actor_user_id:'staff-a',
    p_recipient_email:target.normalized_email,p_channel:'internal',p_expires_in_hours:72,
    p_command_id:'command-a',p_expected_request_id:'old-request-a',p_mail:null,
  })
  expect(m.delivery).not.toHaveBeenCalled()
})
it('nekar före kunduppslag om avtalskontrollen stoppar',async()=>{
  m.guard.mockRejectedValue(new Error('not available'))
  await expect(sendOnlineContractSignatureRequest(request)).rejects.toThrow('not available')
  expect(m.source).not.toHaveBeenCalled()
  expect(m.rpc).not.toHaveBeenCalled()
  expect(m.delivery).not.toHaveBeenCalled()
})
it.each([
  ['annan kund',{...target,id:'customer-b'},null],
  ['annat bolag',{...target,company_id:'company-b'},null],
  ['tom kontakt',{...target,normalized_email:null},null],
  ['annan adress',{...target,normalized_email:'other@example.invalid'},null],
  ['saknad post',null,null],
  ['läsfel',target,{message:'failure'}],
] as const)('stoppar %s före första kökommandot',async(_name,row,error)=>{
  reset(row,error)
  await expect(sendOnlineContractSignatureRequest(request)).rejects.toThrow('Kontrollera e-postadressen')
  expect(m.rpc).not.toHaveBeenCalled()
  expect(m.delivery).not.toHaveBeenCalled()
})
