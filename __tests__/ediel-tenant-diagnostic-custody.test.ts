import {beforeEach,expect,it,vi} from 'vitest'
import {resolveInboundTenantForMessage} from '@/lib/ediel/core/tenantResolver'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {msg} from './fixtures/prodat-prior-flow'

const io=vi.hoisted(()=>({race:false,from:vi.fn(),resolve:vi.fn(),event:vi.fn(),stored:null as EdielMessageRow|null,
  diagnostics:[] as Record<string,unknown>[],updates:[] as Record<string,unknown>[]}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:io}))
vi.mock('@/lib/ediel/db',()=>({createEdielMessageEvent:io.event,getEdielMessageById:vi.fn()}))
vi.mock('@/lib/ediel/tenant/resolveInboundTenant',async importOriginal=>({
  ...await importOriginal<typeof import('@/lib/ediel/tenant/resolveInboundTenant')>(),
  resolveInboundTenantFromIdentifiers:io.resolve,
}))
const company='00000000-0000-4000-8000-000000000001'
const foreign='00000000-0000-4000-8000-000000000002'
beforeEach(()=>{
  vi.clearAllMocks();io.race=false;io.diagnostics=[];io.updates=[]
  io.event.mockResolvedValue({})
  io.from.mockImplementation((table:string)=>{
    let ownerFilter:unknown
    let operation='select',payload:Record<string,unknown>|undefined
    const result=()=>{
      if(table==='ediel_messages'&&operation==='select')return {data:{company_id:io.stored?.company_id},error:null}
      if(table==='ediel_messages'&&operation==='update'){
        if(io.race)io.stored={...io.stored!,company_id:foreign}
        if(ownerFilter!==undefined&&ownerFilter!==io.stored?.company_id)return {data:null,error:new Error('owner changed')}
        io.updates.push(payload!);io.stored={...io.stored!,...payload} as EdielMessageRow
        return {data:io.stored,error:null}
      }
      if(table==='ediel_unresolved_items'){
        if(operation==='insert'){
          const saved={id:'diagnostic',...payload};io.diagnostics.push(saved)
          return {data:saved,error:null}
        }
        return {data:io.diagnostics[0]??null,error:null}
      }
      throw new Error(`UNEXPECTED_DATABASE_OPERATION:${table}:${operation}`)
    }
    const chain={select:()=>chain,eq:(key:string,value:unknown)=>{if(key==='company_id')ownerFilter=value;return chain},limit:()=>chain,
      update:(p:Record<string,unknown>)=>{operation='update';payload=p;return chain},
      insert:(p:Record<string,unknown>)=>{operation='insert';payload=p;return chain},
      single:async()=>result(),maybeSingle:async()=>result()}
    return chain
  })
})

for(const status of ['unresolved','ambiguous'] as const)
for(const custody of [company,null])
for(const environment of ['test','production'] as const)
it(`keeps ${status} business resolution held and binds diagnostic to persisted ${custody??'unattributed'} ${environment} custody`,async()=>{
  // Directory resolution is a declared input port; parsing, source update and
  // diagnostic creation run through the real public resolver. No business
  // owner or tenant invariant is mocked into a successful result.
  const message={...msg('Z15','Z24','CASE-ALPHA'),company_id:foreign,environment,
    parsed_payload:{companyId:foreign}} as EdielMessageRow
  io.stored={...message,company_id:custody}
  io.resolve.mockResolvedValue({status,companyId:null,evidence:[{
    companyId:foreign,source:'verified_legal_identity',score:900,details:{identityEvidence:'private-marker-A'},
  }],candidateCompanyIds:[foreign],
    reasons:['Synthetic directory refusal'],warnings:[],confidence:0,source:null})
  const result=await resolveInboundTenantForMessage({actorUserId:'synthetic-actor',message})
  expect(result.status).toBe(status==='ambiguous'?'tenant_ambiguous':'tenant_not_found')
  expect(result.companyId).toBeNull()
  expect(result.message).toMatchObject({company_id:custody,environment,business_match_status:'business_blocked',processing_status:'routing_unresolved'})
  expect(io.updates[0]).not.toHaveProperty('company_id')
  expect(io.diagnostics).toHaveLength(1)
  expect(io.diagnostics[0]).toMatchObject({company_id:custody,environment,source_message_id:message.id,status:'open',
    issue_type:result.status,extracted_identifiers:{tenantResolution:{status,companyId:null}}})
  for(const projection of [io.updates[0].parsed_payload,io.updates[0].validation_report,io.diagnostics[0],io.event.mock.calls,result.evidence]){
    expect(JSON.stringify(projection)).not.toContain('private-marker-A')
  }
  expect(io.diagnostics[0]).toMatchObject({suggested_matches:[],extracted_identifiers:{tenantResolution:{candidateCompanyIds:[],evidence:[]}}})
  // The same held original reuses its diagnostic rather than widening custody.
  await resolveInboundTenantForMessage({actorUserId:'synthetic-actor',message:result.message})
  expect(io.diagnostics).toHaveLength(1)
  expect(io.stored!.company_id).toBe(custody)
})

for(const status of ['ambiguous','unresolved'] as const)
it(`retains only the sealed diagnostic owner for a refused ${status} role without granting business authority`,async()=>{
  const message={...msg('Z15','Z24','CASE-ALPHA'),company_id:company,environment:'test'} as EdielMessageRow
  io.stored=message
  io.resolve.mockResolvedValue({status,companyId:null,evidence:[{companyId:foreign,source:'verified_legal_identity',
    score:900,details:{identityEvidence:'private-marker-A'}}],candidateCompanyIds:[foreign,company],
    reasons:['Synthetic role refusal'],warnings:[],confidence:0,source:null})
  const result=await resolveInboundTenantForMessage({actorUserId:'synthetic-actor',message})
  expect(result).toMatchObject({companyId:null,evidence:[],message:{company_id:company,business_match_status:'business_blocked',
    processing_status:'routing_unresolved',validation_report:{tenantResolution:{
      status,companyId:null,confidence:0,candidateCompanyIds:[company],evidence:[]}}}})
  expect(io.diagnostics[0]).toMatchObject({company_id:company,suggested_matches:[],
    extracted_identifiers:{tenantResolution:{status,companyId:null,evidence:[],candidateCompanyIds:[company]}}})
  expect(JSON.stringify([io.updates,io.diagnostics,io.event.mock.calls])).not.toContain(foreign)
})

it('does not write diagnostics after ownership changes between read and update',async()=>{
  const message={...msg('Z15','Z24','CASE-ALPHA'),company_id:company,environment:'test'} as EdielMessageRow
  io.stored=message
  io.race=true
  io.resolve.mockResolvedValue({status:'ambiguous',companyId:null,evidence:[],candidateCompanyIds:[company],
    reasons:['Synthetic role refusal'],warnings:[],confidence:0,source:null})
  await expect(resolveInboundTenantForMessage({actorUserId:'synthetic-actor',message})).rejects.toThrow('owner changed')
  expect(io.updates).toEqual([])
  expect(io.diagnostics).toEqual([])
  expect(io.event).not.toHaveBeenCalled()
})

it('keeps absent UNB subaddresses empty when rechecking stored mail with obsolete aliases',async()=>{
  const message={...msg(),company_id:company,environment:'test',sender_sub_address:'OLD',receiver_sub_address:'OLD',
    unb_sender_subaddress:'OLD',unb_receiver_subaddress:'OLD'} as EdielMessageRow
  io.stored=message
  io.resolve.mockResolvedValue({status:'unresolved',companyId:null,evidence:[],candidateCompanyIds:[],
    reasons:['Synthetic directory refusal'],warnings:[],confidence:0,source:null})
  await resolveInboundTenantForMessage({actorUserId:'synthetic-actor',message})
  expect(io.resolve).toHaveBeenCalledWith(expect.objectContaining({
    senderEdielId:'12345',receiverEdielId:'54321',senderSubaddress:null,receiverSubaddress:null,
  }))
})
