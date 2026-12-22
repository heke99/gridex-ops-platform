import {createHash} from 'node:crypto'
import {beforeEach,expect,it,vi} from 'vitest'
const rpc=vi.hoisted(()=>vi.fn())
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc}}))
// Socialnämndsspärren (steg 13) prövas i customer-legal-flow-wiring.test.ts.
const noticeGaps=vi.hoisted(()=>vi.fn<typeof import('@/lib/customer-legal/gates').socialServicesGaps>())
const scopedSelect=vi.hoisted(()=>vi.fn())
vi.mock('@/lib/customer-legal/db',()=>({scopedSelect}))
// C01/C05 review gate is proven in ediel-r443-disconnect-review-gate.test.ts.
vi.mock('@/lib/customer-legal/gates',()=>({socialServicesGaps:noticeGaps,isConsumer:async()=>false,openNoticeMatter:async()=>null}))
// The queue and the send both call z08hLegalGaps; here it carries only the notice gate.
vi.mock('@/lib/customer-legal/disconnectionReview',()=>({z08hLegalGaps:(companyId:string,scope:{customerId:string;contractId:string;pointId:string})=>
 noticeGaps(companyId,scope.customerId,{contractId:scope.contractId,pointId:scope.pointId})}))
import {readSupplyRescissionMandate,isQualifiedSupplyRescissionBasis} from '@/lib/ediel/production/supplyRescissionOperation'
import {requiresNationalSupplyRescissionOwner,qualifyBilateralProdatOutboundDraft,bilateralProdatOutboundDraftQualified,createAtomicBilateralProdatOriginal,qualifyPersistedBilateralProdatOutboundOriginal} from '@/lib/ediel/production/bilateralProdatOutboundDraft'
import type {CreateEdielMessageInput} from '@/lib/ediel/types'
const id=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,input={companyId:id(1),actorUserId:id(2),mandateId:id(3)},reference='H'+id(3).replaceAll('-','')
const raw=`UNB+UNOC:3+12345:14+54321:14+261001:1200+I'UNH+M+PRODAT:D:97A:UN:E2SE6A'BGM+Z08+${reference}+9'LIN+1++735123456789012345:::9'CCI++Z13'CAV+Z25'RFF+LI:${reference}'UNT+7+M'UNZ+1+I'`
const draft:CreateEdielMessageInput={actorUserId:input.actorUserId,companyId:input.companyId,environment:'test',direction:'outbound',messageStandard:'edifact',messageFamily:'PRODAT',messageCode:'Z08',rawPayload:raw,sourceOperationId:input.mandateId}
const basis=()=>({status:'authorized',version:1,owner:'immutable-national-supply-rescission-mandate-v1',...input,environment:'test',periodId:id(4),rulePackId:id(5),customerId:id(6),siteId:id(7),pointId:id(8),contractId:id(9),contractHash:'a'.repeat(64),externalPoint:'735123456789012345',identityAgency:'9',gridArea:'TES',legalActorId:id(10),legalSenderId:'12345',legalReceiverId:'54321',balanceResponsibleId:'33333',sourceHash:'b'.repeat(64),sourceGrammarHash:'c'.repeat(64),effectiveAt:'2026-10-16T12:30:00Z',lineItemReference:reference,documentReference:reference,customerIdentity:{id:'199001011234',qualifier:'SE2',agency:'260'}})
const capability=()=>({version:1,owner:'immutable-national-supply-rescission-original-v1',...input,environment:'test',payloadHash:createHash('sha256').update(raw).digest('hex'),messageCode:'Z08',objects:[{objectId:'735123456789012345',identityAgency:'9',firstLineIndex:0,lineItemReference:reference,mandateId:input.mandateId,process:'national_supply_rescission',sourceHash:'a'.repeat(64),sourceGrammarHash:'b'.repeat(64),rulePackId:id(4),messageProfileId:id(5),pointId:id(6),customerId:id(7),siteId:id(8),contractId:id(9),contractHash:'c'.repeat(64),eventAt:'2026-10-16T12:30:00Z'}]})
// Finite RPC decoder contracts. No fixture data qualify native legal authority.
beforeEach(()=>{rpc.mockReset();noticeGaps.mockReset().mockResolvedValue([])})
it('missing current legal mandate holds, and caller copies cannot mint a renderer capability',async()=>{rpc.mockResolvedValueOnce({data:null,error:null});expect((await readSupplyRescissionMandate(input)).status).toBe('held');rpc.mockResolvedValueOnce({data:basis(),error:null});const b=await readSupplyRescissionMandate(input);expect(isQualifiedSupplyRescissionBasis(b)).toBe(true);expect(isQualifiedSupplyRescissionBasis({...b})).toBe(false);expect(Object.isFrozen(b)).toBe(true)})
it.each([{companyId:id(20)},{actorUserId:id(20)},{mandateId:id(20)},{owner:'approved'},{rulePackId:null},{lineItemReference:'OTHER'},{effectiveAt:'2026-10-16T12:30:01Z'},{customerIdentity:{id:'199001011234',qualifier:'SE2',agency:'9'}},{balanceResponsibleId:null},{balanceResponsibleId:''}])('rejects malformed or foreign legal scope %j',async change=>{rpc.mockResolvedValue({data:{...basis(),...change},error:null});await expect(readSupplyRescissionMandate(input)).rejects.toThrow('supply_rescission_operation_result_invalid')})
it('selects national owner from physical Z08/Z25 and fails before a native call when mandate selector is absent',async()=>{expect(requiresNationalSupplyRescissionOwner(draft)).toBe(true);expect(requiresNationalSupplyRescissionOwner({...draft,rawPayload:raw.replace('Z25','Z23')})).toBe(false);await expect(qualifyBilateralProdatOutboundDraft({draft:{...draft,sourceOperationId:undefined},actorUserId:input.actorUserId})).rejects.toThrow('actual_mandate_required');expect(rpc).not.toHaveBeenCalled()})
it('shared gateway redeems exactly this native mandate and binds the physical draft without a public approved flag',async()=>{rpc.mockResolvedValue({data:capability(),error:null});const q=await qualifyBilateralProdatOutboundDraft({draft,actorUserId:input.actorUserId});expect(rpc).toHaveBeenCalledExactlyOnceWith('ediel_qualify_supply_rescission_draft_v1',{p_company_id:input.companyId,p_actor_user_id:input.actorUserId,p_environment:'test',p_raw_payload:raw,p_mandate_id:input.mandateId});expect(bilateralProdatOutboundDraftQualified({draft,actorUserId:input.actorUserId,qualification:q})).toBe(true);expect(bilateralProdatOutboundDraftQualified({draft,actorUserId:input.actorUserId,qualification:{...q!}})).toBe(false)})
it('a different returned mandate cannot qualify an own physical original',async()=>{rpc.mockResolvedValue({data:{...capability(),mandateId:id(20)},error:null});await expect(qualifyBilateralProdatOutboundDraft({draft,actorUserId:input.actorUserId})).rejects.toThrow('actual_mandate_receipt_unqualified')})
it('shared atomic adapter calls national native owner once; tenant/source bytes and creator are validated',async()=>{const message={id:id(11),company_id:input.companyId,environment:'test',direction:'outbound',message_family:'PRODAT',message_code:'Z08',raw_payload:raw,created_by:input.actorUserId,immutable_payload_hash:createHash('sha256').update(raw).digest('hex')};rpc.mockResolvedValue({data:{version:1,message},error:null});expect(await createAtomicBilateralProdatOriginal(draft,input.actorUserId)).toEqual(message);expect(rpc).toHaveBeenCalledExactlyOnceWith('ediel_create_national_supply_rescission_original_v1',{p_company_id:input.companyId,p_actor_user_id:input.actorUserId,p_draft:draft})})

it('persisted national send requires its supplied current executor and retains original creator as independent provenance',async()=>{
 const current=id(30),message={id:id(11),company_id:input.companyId,environment:'test',direction:'outbound',message_standard:'edifact',message_family:'PRODAT',message_code:'Z08',raw_payload:raw,created_by:input.actorUserId,source_operation_id:input.mandateId}
 await expect(qualifyPersistedBilateralProdatOutboundOriginal(message as never)).rejects.toThrow('current_execution_actor_required');expect(rpc).not.toHaveBeenCalled()
 rpc.mockResolvedValue({data:{...capability(),actorUserId:current,originalActorUserId:input.actorUserId},error:null})
 const qualified=await qualifyPersistedBilateralProdatOutboundOriginal(message as never,current)
 expect(rpc).toHaveBeenCalledExactlyOnceWith('ediel_qualify_persisted_prodat_outbound_source_v1',{p_company_id:input.companyId,p_actor_user_id:current,p_message_id:message.id});expect(qualified.actorUserId).toBe(current);expect(bilateralProdatOutboundDraftQualified(qualified)).toBe(true)
 rpc.mockResolvedValue({data:{...capability(),actorUserId:current},error:null});await expect(qualifyPersistedBilateralProdatOutboundOriginal(message as never,current)).rejects.toThrow('original_actor_provenance_required')
 rpc.mockResolvedValue({data:null,error:{message:'prodat_outbound_current_sender_required'}});await expect(qualifyPersistedBilateralProdatOutboundOriginal(message as never,current)).rejects.toMatchObject({message:'prodat_outbound_current_sender_required'})
})

it('native prepare replay keeps immutable historic creator while requiring the actual protected write command',async()=>{
 const current=id(30),message={id:id(11),company_id:input.companyId,environment:'test',direction:'outbound',message_family:'PRODAT',message_code:'Z08',raw_payload:raw,created_by:input.actorUserId,immutable_payload_hash:createHash('sha256').update(raw).digest('hex')}
 rpc.mockResolvedValue({data:{version:1,message,replayed:true},error:null});expect(await createAtomicBilateralProdatOriginal(draft,current)).toEqual(message)
 rpc.mockResolvedValue({data:{version:1,message,replayed:false},error:null});await expect(createAtomicBilateralProdatOriginal(draft,current)).rejects.toThrow('atomic_original_receipt_unqualified')
})

const queued = {
  id:id(11), company_id:input.companyId, environment:'test', direction:'outbound', message_standard:'edifact',
  message_family:'PRODAT', message_code:'Z08', raw_payload:raw, created_by:input.actorUserId, source_operation_id:input.mandateId,
  parsed_payload:{customerId:id(60),contractId:id(61),pointId:id(62),noticeApproved:true},
}
const executor=id(30)
const original=()=>({...capability(),actorUserId:executor,originalActorUserId:input.actorUserId})

it('rechecks the protected Z08H customer, contract and point on every send attempt',async()=>{
  rpc.mockResolvedValue({data:original(),error:null})
  const qualify=()=>qualifyPersistedBilateralProdatOutboundOriginal(queued as never,executor)
  expect(bilateralProdatOutboundDraftQualified(await qualify())).toBe(true)
  noticeGaps.mockResolvedValueOnce(['betalningsuppmaning_ej_styrkt'])
  await expect(qualify()).rejects.toThrow('betalningsuppmaning_ej_styrkt')
  expect(noticeGaps).toHaveBeenCalledTimes(2)
  expect(noticeGaps).toHaveBeenLastCalledWith(input.companyId,id(7),{contractId:id(9),pointId:id(6)})
})

it.each([
  ['C04','2026-12-31','2027-01-01'],
  ['C08','2027-01-01','2027-01-02'],
])('%s rechecks queued Z08H after customer reclassification and refuses self-attested dispatch',async(_,sentOn,nextDay)=>{
  const {socialServicesGaps}=await vi.importActual<typeof import('@/lib/customer-legal/gates')>('@/lib/customer-legal/gates')
  noticeGaps.mockImplementation(socialServicesGaps)
  rpc.mockResolvedValue({data:original(),error:null})
  const qualify=()=>qualifyPersistedBilateralProdatOutboundOriginal(queued as never,executor)
  const customer=(customer_type:string)=>({
    eq:vi.fn().mockReturnThis(),maybeSingle:async()=>({data:{customer_type},error:null}),
  })
  const notice=(occurred_on:string)=>({
    eq:vi.fn().mockReturnThis(),is:vi.fn().mockReturnThis(),order:vi.fn().mockReturnThis(),
    limit:async()=>({data:[{
      id:id(90),contract_id:id(9),metering_point_id:id(6),occurred_on,closed_at:null,
      details:{municipalityCode:'0180',paymentDemandReference:'BET-1',paymentDemandSentOn:sentOn,
        protectedCustomer:false,chosenMeasure:'avbrott',simultaneousDispatchVerified:true,municipalResponse:'no_undertaking'},
    }],error:null}),
  })
  const business=customer('business'),consumer=customer('private'),retry=customer('private')
  const sameDay=notice(sentOn),late=notice(nextDay)
  // The notice's own dispatch fields are self-attested; no separate demand evidence exists.
  const noDemand={eq:vi.fn().mockReturnThis(),limit:async()=>({data:[],error:null})}
  scopedSelect.mockReset().mockReturnValueOnce(business).mockReturnValueOnce(consumer)
    .mockReturnValueOnce(sameDay).mockReturnValueOnce(noDemand).mockReturnValueOnce(retry).mockReturnValueOnce(late)
  expect(bilateralProdatOutboundDraftQualified(await qualify())).toBe(true)
  await expect(qualify()).rejects.toThrow('betalningsuppmaning_ej_styrkt')
  await expect(qualify()).rejects.toThrow('underrattelse_ej_samtidig')
  expect(scopedSelect.mock.calls.map(([company,table])=>[company,table])).toEqual(
    ['customers','customers','customer_legal_records','customer_payment_demands','customers','customer_legal_records'].map(table=>[input.companyId,table]))
  for(const [column,value] of [['customer_id',id(7)],['contract_id',id(9)],['metering_point_id',id(6)],['demand_reference','BET-1']])expect(noDemand.eq).toHaveBeenCalledWith(column,value)
  for(const row of [business,consumer,retry])expect(row.eq).toHaveBeenCalledWith('id',id(7))
  for(const row of [sameDay,late]){
    expect(row.eq).toHaveBeenCalledWith('customer_id',id(7))
    expect(row.eq).toHaveBeenCalledWith('kind','social_services_notice')
    expect(row.is).toHaveBeenCalledWith('closed_at',null)
  }
  expect(rpc.mock.calls).toEqual(Array.from({length:3},()=>['ediel_qualify_persisted_prodat_outbound_source_v1',
    {p_company_id:input.companyId,p_actor_user_id:executor,p_message_id:queued.id}]))
})

it.each(['customers','customer_legal_records'])('refuses queued Z08H send authority on a %s read error after a successful check',async table=>{
  const {socialServicesGaps}=await vi.importActual<typeof import('@/lib/customer-legal/gates')>('@/lib/customer-legal/gates')
  noticeGaps.mockImplementation(socialServicesGaps)
  rpc.mockResolvedValue({data:original(),error:null})
  const qualify=()=>qualifyPersistedBilateralProdatOutboundOriginal(queued as never,executor)
  const error={code:'57014',message:'synthetic read failure'}
  const failure={data:null,error}
  const customer=(customer_type:string)=>({data:{customer_type},error:null})
  const customerQuery=(result:typeof failure|ReturnType<typeof customer>)=>({
    eq:vi.fn().mockReturnThis(),maybeSingle:async()=>result,
  })
  scopedSelect.mockReset().mockReturnValueOnce(customerQuery(customer('business')))
    .mockReturnValueOnce(customerQuery(table==='customers'?failure:customer('private')))
    .mockReturnValueOnce({
      eq:vi.fn().mockReturnThis(),is:vi.fn().mockReturnThis(),order:vi.fn().mockReturnThis(),
      limit:async()=>failure,
    })
  expect(bilateralProdatOutboundDraftQualified(await qualify())).toBe(true)
  await expect(qualify()).rejects.toBe(error)
  const tables=table==='customers'?['customers','customers']:['customers','customers','customer_legal_records']
  expect(scopedSelect.mock.calls.map(([company,name])=>[company,name])).toEqual(tables.map(name=>[input.companyId,name]))
  expect(rpc.mock.calls).toEqual(Array.from({length:2},()=>['ediel_qualify_persisted_prodat_outbound_source_v1',
    {p_company_id:input.companyId,p_actor_user_id:executor,p_message_id:queued.id}]))
})

it('stops without issuing Z08H send authority when the notice read fails',async()=>{
  rpc.mockResolvedValueOnce({data:original(),error:null})
  noticeGaps.mockRejectedValueOnce(Error('notice read failed'))
  await expect(qualifyPersistedBilateralProdatOutboundOriginal(queued as never,executor)).rejects.toThrow('notice read failed')
})

it('refuses another company before consulting its notice data',async()=>{
  rpc.mockResolvedValueOnce({data:{...original(),companyId:id(88)},error:null})
  await expect(qualifyPersistedBilateralProdatOutboundOriginal(queued as never,executor)).rejects.toThrow('profile_receipt_unqualified')
  expect(noticeGaps).not.toHaveBeenCalled()
})

it('keeps physical Z08LK on the bilateral path without Z08H customer checks',async()=>{
  const lk=raw.replace('Z25','Z23')
  const data={...original(),owner:'immutable-bilateral-prodat-outbound-profile-v1',
    payloadHash:createHash('sha256').update(lk).digest('hex'),
    objects:[{...original().objects[0],process:'closure_request_lk',profileVersionId:id(32)}]}
  rpc.mockResolvedValueOnce({data,error:null})
  const result=await qualifyPersistedBilateralProdatOutboundOriginal({...queued,raw_payload:lk} as never,executor)
  expect(bilateralProdatOutboundDraftQualified(result)).toBe(true)
  expect(noticeGaps).not.toHaveBeenCalled()
})

it('applies the same notice hold when qualifying a fresh national draft directly',async()=>{
  rpc.mockResolvedValueOnce({data:capability(),error:null})
  noticeGaps.mockResolvedValueOnce(['socialnamnd_ej_underrattad'])
  await expect(qualifyBilateralProdatOutboundDraft({draft,actorUserId:input.actorUserId})).rejects.toThrow('socialnamnd_ej_underrattad')
})

it('requires the sealed original creator to match the row independently of the current sender',async()=>{
  rpc.mockResolvedValueOnce({data:{...original(),originalActorUserId:executor},error:null})
  await expect(qualifyPersistedBilateralProdatOutboundOriginal(queued as never,executor)).rejects.toThrow('original_actor_provenance_required')
  expect(noticeGaps).not.toHaveBeenCalled()
})
