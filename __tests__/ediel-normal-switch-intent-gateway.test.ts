import {beforeEach,describe,expect,it,vi} from 'vitest'
import {createHash} from 'node:crypto'
import {renderAndQueueNormalSwitch} from '@/lib/ediel/intent/switchRenderGateway'
import {resolveDecisionBackedOutboundContext} from '@/lib/ediel/flows/routeDecisionContext'
import {getSupplierSwitchRequestById} from '@/lib/operations/db'
import {getCustomerSiteById,getMeteringPointById} from '@/lib/masterdata/db'
import {makeServerClient} from '@/lib/ediel/flows/shared'
import type {EdielMessageIntent} from '@/lib/ediel/intent/types'
import {source} from './fixtures/prodat-identity'
const io=vi.hoisted(()=>({intent:vi.fn(),validate:vi.fn(),render:vi.fn(),finalize:vi.fn(),queue:vi.fn(),lifecycle:vi.fn(),rpc:vi.fn(),message:vi.fn(),route:vi.fn(),switch:vi.fn(),site:vi.fn(),point:vi.fn()}))
vi.mock('@/lib/ediel/intent/intentEngine',()=>({getEdielMessageIntentById:io.intent,evaluateIntentValidation:io.validate,updateIntentLifecycle:io.lifecycle}))
vi.mock('@/lib/ediel/prodat',()=>({buildProdatZ03FromSwitch:io.render}))
vi.mock('@/lib/ediel/db',()=>({getEdielMessageById:io.message}))
vi.mock('@/lib/ediel/flows/shared',()=>({finalizeOutboundDraft:io.finalize,queuePreparedEdielMessage:io.queue,makeServerClient:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:io.rpc}}))
vi.mock('@/lib/ediel/flows/routeDecisionContext',()=>({resolveDecisionBackedOutboundContext:io.route}))
vi.mock('@/lib/operations/db',()=>({getSupplierSwitchRequestById:io.switch}))
vi.mock('@/lib/masterdata/db',()=>({getCustomerSiteById:io.site,getMeteringPointById:io.point}))
const intent:EdielMessageIntent={id:'intent',companyId:'tenant',environment:'test',market:'electricity',messageFamily:'PRODAT',messageCode:'Z03',businessProcess:'supplier_switch',direction:'outbound',senderEdielId:'111',receiverEdielId:'222',applicationReference:'23-DDQ-PRODAT',routeProfileId:'profile',communicationRouteId:'route',customerId:'customer',customerSiteId:'site',supplierSwitchRequestId:'switch',operationId:'switch',interchangeReference:'EXACT-UNB',messageReference:'EXACT-UNH',transactionReference:'EXACT-LI',payload:{documentReference:'EXACT-BGM',transactionSubtype:'LK',reasonForTransaction:'Z23',canonical_rule_pack_id:'pack',canonical_message_profile_id:'message-profile',canonical_profile_key:'profile-key'},idempotencyKey:'switch',validationStatus:'validated',renderStatus:'not_rendered',outboxStatus:'not_queued'}
const message={...source('raw'),id:'message',company_id:'tenant',intent_id:'intent',outbound_request_id:'request',message_code:'Z03',direction:'outbound' as const,status:'draft' as const,immutable_payload_hash:createHash('sha256').update('raw').digest('hex'),immutable_rendered_at:'2026-10-25T12:00:00Z'}
// These mocked projections are mechanical gateway inputs, not authentic
// contracts, market approval or native source proof. The native binding RPC is
// the independently tested source boundary.
async function input(){
 const client=await makeServerClient(),switchRequest=await getSupplierSwitchRequestById(client,'switch'),site=await getCustomerSiteById(client,'site'),meteringPoint=await getMeteringPointById(client,'point')
 if(!switchRequest||!site||!meteringPoint)throw new Error('fixture_scope_required')
 const routeContext=await resolveDecisionBackedOutboundContext({companyId:'tenant',environment:'test',requestType:'supplier_switch',messageFamily:'PRODAT',messageCode:'Z03'})
 return {intentId:'intent',actorUserId:'actor',outboundRequestId:'request',routeContext,source:{senderEdielId:'111',receiverEdielId:'222',switchRequest,site,meteringPoint}}
}
beforeEach(()=>{vi.resetAllMocks();io.intent.mockResolvedValue(intent);io.validate.mockReturnValue({ok:true});io.switch.mockResolvedValue({id:'switch',company_id:'tenant',customer_id:'customer',site_id:'site'});io.site.mockResolvedValue({id:'site'});io.point.mockResolvedValue({id:'point'});io.route.mockResolvedValue({environment:'test',route:{id:'route'},routeDecision:{edielRouteProfileId:'profile'},senderEdielId:'111',receiverEdielId:'222'});io.render.mockResolvedValue({messageFamily:'PRODAT',messageCode:'Z03',messageVersion:'version',rawPayload:'raw'});io.finalize.mockResolvedValue(message);io.message.mockResolvedValue({...message,status:'queued'});io.rpc.mockImplementation(async(name:string)=>({data:name==='ediel_bind_switch_original_v1'?{status:'bound',messageId:'message'}:{status:'queued',messageId:'message',outboxId:'00000000-0000-4000-8000-000000000012',authorizesProviderEntry:false,deliveryProven:false},error:null}))})
describe('normal switch intent-before-render and original binding',()=>{
 it('scopes both the resumed Z03 and queue readback to the switch company',async()=>{
  io.intent.mockResolvedValue({...intent,edielMessageId:'message'})
  await renderAndQueueNormalSwitch(await input())
  expect(io.message.mock.calls).toEqual([
   ['message',{companyId:'tenant'}],
   ['message',{companyId:'tenant'}],
  ])
  expect(io.render).not.toHaveBeenCalled()
 })
 it.each([null,{...message,company_id:'foreign'},{...message,id:'other'},{...message,environment:'production'}])(
  'refuses a missing or mismatched linked original before re-rendering or queueing %#',async original=>{
   io.intent.mockResolvedValue({...intent,edielMessageId:'message'})
   io.message.mockResolvedValueOnce(original)
   await expect(renderAndQueueNormalSwitch(await input())).rejects.toThrow('switch_original_intent_binding_conflict')
   expect(io.render).not.toHaveBeenCalled()
   expect(io.finalize).not.toHaveBeenCalled()
   expect(io.lifecycle).not.toHaveBeenCalled()
   expect(io.rpc).not.toHaveBeenCalled()
  })
 it('stops a draft from another environment before lifecycle binding',async()=>{
  io.finalize.mockResolvedValue({...message,environment:'production'})
  await expect(renderAndQueueNormalSwitch(await input())).rejects.toThrow('switch_original_intent_binding_conflict')
  expect(io.lifecycle).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
 })
 it('renders exact stored references then binds native before queue',async()=>{
  await renderAndQueueNormalSwitch(await input())
  expect(io.render.mock.calls[0][0].wireReferences).toEqual({documentReference:'EXACT-BGM',transactionReference:'EXACT-LI',interchangeReference:'EXACT-UNB',messageReference:'EXACT-UNH'})
  expect(io.intent.mock.invocationCallOrder[0]).toBeLessThan(io.render.mock.invocationCallOrder[0])
  expect(io.finalize.mock.calls[0][0].draft).toMatchObject({intentId:'intent',sourceOperationId:'switch',parsedPayload:{prodatVariant:'LK',reasonForTransaction:'Z23',canonical_rule_pack_id:'pack'}})
  expect(io.lifecycle).toHaveBeenNthCalledWith(1,'intent',expect.objectContaining({edielMessageId:'message',outboundRequestId:'request',renderStatus:'rendered'}))
  expect(io.rpc).toHaveBeenCalledWith('ediel_bind_switch_original_v1',{p_company_id:'tenant',p_switch_id:'switch',p_message_id:'message',p_actor_user_id:'actor'})
  expect(io.rpc.mock.calls.map(c=>c[0])).toEqual(['ediel_bind_switch_original_v1','gridex_enqueue_normal_supplier_switch_v1']);expect(io.queue).not.toHaveBeenCalled()
 })
 it('blocks before rendering on rejected intent or a different route scope',async()=>{
  io.validate.mockReturnValue({ok:false});await expect(renderAndQueueNormalSwitch(await input())).rejects.toThrow('validated_source_intent');expect(io.render).not.toHaveBeenCalled()
  io.validate.mockReturnValue({ok:true});io.intent.mockResolvedValue({...intent,communicationRouteId:'other'});await expect(renderAndQueueNormalSwitch(await input())).rejects.toThrow('validated_source_intent');expect(io.render).not.toHaveBeenCalled()
 })
 it('native source rejection never queues or advances outbox lifecycle',async()=>{
  io.rpc.mockResolvedValue({data:null,error:{message:'source_changed'}})
  await expect(renderAndQueueNormalSwitch(await input())).rejects.toEqual({message:'source_changed'});expect(io.queue).not.toHaveBeenCalled();expect(io.lifecycle).not.toHaveBeenCalledWith('intent',expect.objectContaining({outboxStatus:'queued'}))
 })
 it('holds an advanced own original without current native proof and never renders or rebinds it',async()=>{
  io.intent.mockResolvedValue({...intent,edielMessageId:'message'});io.message.mockResolvedValue({...message,status:'acknowledged'})
  io.rpc.mockResolvedValue({data:{status:'held',authorizesProviderEntry:false,deliveryProven:false},error:null});await expect(renderAndQueueNormalSwitch(await input())).rejects.toThrow('switch_original_atomic_enqueue_unconfirmed');expect(io.render).not.toHaveBeenCalled();expect(io.rpc).toHaveBeenCalledExactlyOnceWith('gridex_enqueue_normal_supplier_switch_v1',expect.objectContaining({p_message_id:'message'}));expect(io.queue).not.toHaveBeenCalled()
 })
 it('never queues a generic dedupe row linked to another intent/request',async()=>{
  io.finalize.mockResolvedValue({...message,intent_id:'other'})
  await expect(renderAndQueueNormalSwitch(await input())).rejects.toThrow('binding_conflict');expect(io.rpc).not.toHaveBeenCalled();expect(io.queue).not.toHaveBeenCalled()
 })
})
// r4456: AV05. En avsikt med H räcker inte: bytet själv måste också vara valt som H, annars stoppas allt.
it.each([{transactionSubtype:'H',reasonForTransaction:'Z25'}, {transactionSubtype:'LK',reasonForTransaction:'Z25'}])(
 'AV05 stops an H intent or stale Z25 that the switch itself does not carry before rendering %j', async patch => {
  io.intent.mockResolvedValue({...intent,payload:{...intent.payload,...patch}})
  await expect(renderAndQueueNormalSwitch(await input())).rejects.toThrow('AV05')
  expect(io.render).not.toHaveBeenCalled()
  expect(io.finalize).not.toHaveBeenCalled()
  expect(io.lifecycle).not.toHaveBeenCalled()
  expect(io.rpc).not.toHaveBeenCalled()
 })
it.each(['new','resumed'])('AV05 checks the %s physical Z03 even when intent metadata says LK',async mode=>{
 const raw = "UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+DOC'LIN+1'CCI++Z13'CAV+Z23'LIN+2'CCI++Z13'CAV+Z25'UNT+9+1'"
 if(mode==='new') io.render.mockResolvedValue({messageFamily:'PRODAT',messageCode:'Z03',rawPayload:raw})
 else {
   io.intent.mockResolvedValue({...intent,edielMessageId:'message'})
   io.message.mockResolvedValue({...message,raw_payload:raw,immutable_payload_hash:createHash('sha256').update(raw).digest('hex')})
 }
 await expect(renderAndQueueNormalSwitch(await input())).rejects.toThrow('AV05')
 expect(io.finalize).not.toHaveBeenCalled()
 expect(io.lifecycle).not.toHaveBeenCalled()
 expect(io.rpc).not.toHaveBeenCalled()
})
it('stops a missing physical draft before finalization',async()=>{
 io.render.mockResolvedValue({messageFamily:'PRODAT',messageCode:'Z03'})
 await expect(renderAndQueueNormalSwitch(await input())).rejects.toThrow('switch_draft_payload_required')
 expect(io.finalize).not.toHaveBeenCalled()
 expect(io.rpc).not.toHaveBeenCalled()
})

const registry = vi.hoisted(()=>vi.fn())
vi.mock('@/lib/actor-registry/registryMarketSource',()=>({requireRegistryDispatchSource:registry}))

const delivery = {
 companyId:'tenant',communicationRouteId:'route',routeProfileId:'profile',market:'EL',actorId:'network',
 selectedApplicationReference:'23-DDQ-PRODAT',countryCode:'SE',legalEdielId:'333',
 wire:{family:'PRODAT',environment:'production',actorId:'network',partyId:'333',interchangePartyId:'222',subaddress:null}
}
const original = "UNB+UNOC:3+111:ZZ+222:ZZ+270301:1000+EXACT-UNB++23-DDQ-PRODAT'UNH+1+PRODAT:D:97A:UN:E2SE6A'BGM+Z03+DOC'NAD+DO+333:160:SVK+++++++SE'LIN+1'UNT+5+1'UNZ+1+EXACT-UNB'"
async function productionSwitch(raw:string,resumed:boolean):Promise<Parameters<typeof renderAndQueueNormalSwitch>[0]> {
 const selected=await input()
 Object.assign(selected.routeContext,{companyId:'tenant',environment:'production',applicationReference:'23-DDQ-PRODAT'})
 Object.assign(selected.source,{environment:'production',gridOwner:{id:'grid',company_id:'tenant',platform_market_actor_id:'network',ediel_id:'222'}})
 Object.assign(selected.source.switchRequest,{grid_owner_id:'grid'})
 io.intent.mockResolvedValue({...intent,environment:'production',edielMessageId:resumed?'message':null})
 const saved={...message,environment:'production',raw_payload:raw,immutable_payload_hash:createHash('sha256').update(raw).digest('hex')}
 if(resumed)io.message.mockResolvedValueOnce(saved)
 io.message.mockResolvedValue({...saved,status:'queued'})
 io.finalize.mockResolvedValue(saved)
 io.render.mockResolvedValue({messageFamily:'PRODAT',messageCode:'Z03',rawPayload:raw})
 return selected
}
it.each([false,true])('F208 keeps the registry legal party distinct from the transport agent, resumed=%s',async resumed=>{
 registry.mockResolvedValue(delivery)
 await renderAndQueueNormalSwitch(await productionSwitch(original,resumed))
 expect(registry).toHaveBeenCalledWith({companyId:'tenant',communicationRouteId:'route',routeProfileId:'profile',environment:'production',messageFamily:'PRODAT',applicationReference:'23-DDQ-PRODAT'})
 expect(io.rpc).toHaveBeenCalledWith('gridex_enqueue_normal_supplier_switch_v1',expect.anything())
})
it.each([
 ['technical party as DO',original.replace('333:160','222:160')],
 ['wrong country',original.replace('SE\x27','NO\x27')],
 ['wrong UNB',original.replace('222:ZZ','999:ZZ')],
 ['wrong subaddress',original.replace('222:ZZ','222:ZZ:DGI')],
 ['duplicate DO',original.replace('LIN+1',"NAD+DO+333:160:SVK+++++++SE'LIN+1")],
 ['wrong application',original.replace('DDQ','DGI')],
])('F208 rejects %s before either binding or requeue',async(_,raw)=>{
 registry.mockResolvedValue(delivery)
 for(const resumed of [false,true]){
  await expect(renderAndQueueNormalSwitch(await productionSwitch(raw,resumed))).rejects.toThrow('switch_registry_receiver_mismatch')
 }
 expect(io.rpc).not.toHaveBeenCalled()
 expect(io.finalize).not.toHaveBeenCalled()
})
it.each([{companyId:'other'},{actorId:'other'},{routeProfileId:'other'},{communicationRouteId:'other'}])('F208 rejects unrelated registry evidence %j',async patch=>{
 registry.mockResolvedValue({...delivery,...patch})
 await expect(renderAndQueueNormalSwitch(await productionSwitch(original,true))).rejects.toThrow('switch_registry_receiver_mismatch')
 expect(io.rpc).not.toHaveBeenCalled()
})
it.each([false,true])('F208 permits the verified platform network for a tenant route, resumed=%s',async resumed=>{
 const selected=await productionSwitch(original.replace("SE'","NO'"),resumed)
 Object.assign(selected.source.gridOwner!,{company_id:null})
 registry.mockResolvedValue({...delivery,countryCode:'NO'})
 await renderAndQueueNormalSwitch(selected)
 if(!resumed)expect(io.render).toHaveBeenCalledWith(expect.objectContaining({legalReceiverCountry:'NO'}))
 expect(io.rpc).toHaveBeenCalledWith('gridex_enqueue_normal_supplier_switch_v1',expect.anything())
})
it.each([{company_id:undefined},{company_id:'other'},{company_id:null,platform_market_actor_id:'different'}])('F208 refuses a missing or foreign grid binding %j',async patch=>{
 const selected=await productionSwitch(original,true)
 Object.assign(selected.source.gridOwner!,patch)
 registry.mockResolvedValue(delivery)
 await expect(renderAndQueueNormalSwitch(selected)).rejects.toThrow('switch_registry_receiver_mismatch')
 expect(io.rpc).not.toHaveBeenCalled()
})
