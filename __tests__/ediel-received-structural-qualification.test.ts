import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import { recountEdifactUnt } from './helpers/recountEdifactUnt'
import {observationHandoffMessage,energyHandoffMessage} from './helpers/utiltsObservationHandoff'
import {ownerId} from './helpers/sourceOwnerFixtures'
import {runUtiltsRuntimeForMessage} from '@/lib/ediel/utiltsEngine'
import {resolveCanonicalEdielPolicy} from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import {qualifyReceivedUtiltsStructure} from '@/lib/ediel/utilts/qualifyReceivedStructure'
import {createUtiltsRuntimeAcks} from '@/lib/ediel/flows/utiltsDataRequest.part-1'
import {buildUtiltsTransactionPersistencePayload} from '@/lib/ediel/utilts/transactionPersistence'
import {priorE30PointWire,priorE66MembershipWire} from './helpers/priorUtiltsStructureFixtures'
import {createHash} from 'node:crypto'
const io=vi.hoisted(()=>({rpc:vi.fn(),from:vi.fn(),ack:vi.fn()}))
vi.mock('@/lib/supabase/service',()=>({supabaseService:{rpc:io.rpc,from:io.from}}))
vi.mock('@/lib/ediel/db',()=>({createEdielMessageEvent:async()=>null}))
vi.mock('@/lib/ediel/core/kernel',()=>({createCanonicalAckMessage:io.ack}))
beforeEach(()=>{
 vi.clearAllMocks();vi.useFakeTimers({toFake:['Date']});vi.setSystemTime(new Date('2026-10-02T09:00:00Z'))
 io.ack.mockResolvedValue({id:'synthetic-contrl'})
 io.rpc.mockImplementation(()=>({abortSignal:async()=>({data:null,error:{message:'private unavailable'}})}))
})
afterEach(()=>vi.useRealTimers())
/** Declared private ACK-read boundary only. The real active tenant actor gate,
 * immutable source/hash DTO checks, runtime and held-transaction logic execute.
 * Empty originals means no existing response; this supplies no native outcome,
 * technical endpoint authority or permission to release the held readings. */
function ackReadBoundary(source:ReturnType<typeof input>['message'],options:{membership?:boolean;permission?:boolean;foreignSource?:boolean}={}){
 io.from.mockImplementation((table:string)=>{
  const rows=table==='user_profiles'?[{id:ownerId(9),user_status:'active'}]:table==='company_memberships'&&options.membership!==false
   ?[{company_id:source.company_id,user_id:ownerId(9),status:'active',is_active:true,accepted_at:'2026-01-01T00:00:00Z'}]:[]
  if(!['user_profiles','company_memberships'].includes(table))throw Error(`unexpected_ack_actor_table:${table}`)
  const filters:Array<(row:Record<string,unknown>)=>boolean>=[]
  const query={select:()=>query,eq:(key:string,value:unknown)=>{filters.push(row=>row[key]===value);return query},not:(key:string,_operator:string,value:unknown)=>{filters.push(row=>row[key]!==value);return query},
   maybeSingle:async()=>({data:rows.find(row=>filters.every(filter=>filter(row)))??null,error:null})}
  return query
 })
 io.rpc.mockImplementation((name:string,args:Record<string,unknown>)=>{
  if(name==='gridex_actor_has_company_permission')return{data:options.permission!==false&&args.p_company_id===source.company_id&&args.p_actor_user_id===ownerId(9)&&['communication.write','ediel_testing.write'].includes(String(args.p_permission)),error:null}
  if(name==='gridex_read_outbound_acks_for_source_v2'){
   if(args.p_source_message_id!==source.id||args.p_ack_family!=='CONTRL')throw Error('unexpected_ack_read_scope')
   return{data:{version:2,executionActorUserId:args.p_actor_user_id,executionPhase:args.p_phase,sourceMessageId:source.id,companyId:options.foreignSource?ownerId(99):source.company_id,environment:source.environment,
    sourcePayloadHash:createHash('sha256').update(source.raw_payload!,'utf8').digest('hex'),originals:[]},error:null}
  }
  throw Error(`unexpected_ack_read_rpc:${name}`)
 })
}
function input(energy=false,referenceDate='2026-10-01'){
 const message=energy?energyHandoffMessage('2026-10-01',ownerId(2)):observationHandoffMessage('2026-10-01',ownerId(2))
 message.id=ownerId(1);message.sender_ediel_id='91100';message.receiver_ediel_id='21660'
 if(referenceDate<'2026-10-01')message.raw_payload=message.raw_payload!.replace('QTY+220:11000','QTY+220:10500')
 const canonicalPolicy=resolveCanonicalEdielPolicy({family:'UTILTS',messageCode:'E66',direction:'inbound',referenceDate,applicationReference:message.application_reference,mode:'parse'})
 const runtime=runUtiltsRuntimeForMessage(message,{canonicalPolicy})
 expect(runtime.transactionDispositions,JSON.stringify(runtime.validation.issues)).toMatchObject([{disposition:'accepted'}])
 return {message,runtime,canonicalPolicy}
}
it.each(['2026-09-30','2026-10-01'])('holds a prior-applicable reading without a genuine source on policy date %s',async date=>{
 const args=input(false,date)
 const result=await qualifyReceivedUtiltsStructure(args)
 expect(result).toMatchObject({hasInternalReview:true,hasNationalMismatch:false,
  runtime:{transactionDispositions:[{disposition:'internal_review',responseType:'none'}],ackPlan:{shouldSendAperak:false}}})
 expect(result.runtime.ackPlan.utiltsErrCodes).toEqual([])
 expect(io.rpc).toHaveBeenCalledTimes(1)
 const items=buildUtiltsTransactionPersistencePayload({messageCode:'E66',transactions:result.runtime.facts.transactions,
  dispositions:result.runtime.transactionDispositions,matches:[]})
 expect(items[0].quantities).toEqual([])
})
it.each(['E20','E77','E24','E25','E67','E64'] as const)('prior E30 %s singleton reaches the real canonical runtime and holds absent a source',async reason=>{
 const message=observationHandoffMessage('2026-09-30',ownerId(2))
 message.id=ownerId(1);message.message_code='E30';message.application_reference='23-MDR-E30-T'
 message.raw_payload=priorE30PointWire(reason,'METER-1','735999260731000007')
 const canonicalPolicy=resolveCanonicalEdielPolicy({family:'UTILTS',messageCode:'E30',direction:'inbound',referenceDate:'2026-09-30',
  applicationReference:message.application_reference,mode:'parse'})
 const runtime=runUtiltsRuntimeForMessage(message,{canonicalPolicy})
 expect(runtime.transactionDispositions,JSON.stringify(runtime.validation.issues)).toMatchObject([{disposition:'accepted'}])
 expect(await qualifyReceivedUtiltsStructure({message,runtime,canonicalPolicy})).toMatchObject({hasInternalReview:true,
  evidence:{comparisons:[{status:'unavailable',codes:[]}]}})
})
it.each(['second-reading','energy'] as const)('prior E30 %s without period/resolution retains canonical missing-field rejection',kind=>{
 const message=observationHandoffMessage('2026-09-30',ownerId(2))
 message.message_code='E30';message.application_reference='23-MDR-E30-T'
 const extra=kind==='second-reading'
  ?["SEQ++2'","RFF+AES:101'","RFF+MG:METER-1'","QTY+220:10001'","DTM+597:202610160000:203'"]
  :["SEQ++2'","QTY+136:1'","DTM+597:202610150000:203'"]
 const lines=priorE30PointWire('E24','METER-1','735999260731000007').split('\n')
 const end=lines.findIndex(line=>line.startsWith('UNT+'))
 lines.splice(end,0,...extra);lines[end+extra.length]=`UNT+${lines.findIndex(line => line.startsWith('UNT+')) - lines.findIndex(line => line.startsWith('UNH+')) + 1}+1'`
 message.raw_payload=lines.join('\n')
 const canonicalPolicy=resolveCanonicalEdielPolicy({family:'UTILTS',messageCode:'E30',direction:'inbound',referenceDate:'2026-09-30',
  applicationReference:message.application_reference,mode:'parse'})
 const runtime=runUtiltsRuntimeForMessage(message,{canonicalPolicy})
 expect(runtime.transactionDispositions).toMatchObject([{disposition:'guide_rejected'}])
 expect(runtime.validation.issues.map(issue=>issue.code)).toEqual(expect.arrayContaining([
  'UTILTS_PROFILE_PERIOD_MISSING','UTILTS_PROFILE_RESOLUTION_MISSING',
 ]))
 expect(runtime.validation.issues).toEqual(expect.arrayContaining([
  expect.objectContaining({aperakErcCode:'41',aperakFieldCode:'245',referenceNumber:'GRIDEX2607E66001'}),
  expect.objectContaining({aperakErcCode:'41',aperakFieldCode:'508',referenceNumber:'GRIDEX2607E66001'}),
 ]))
})
it('an invalid singleton E30 calendar date cannot claim the no-period exception',()=>{
 const message=observationHandoffMessage('2026-09-30',ownerId(2))
 message.message_code='E30';message.application_reference='23-MDR-E30-T'
 message.raw_payload=priorE30PointWire('E24','METER-1','735999260731000007').replaceAll('DTM+597:202610150000:203','DTM+597:202602300000:203')
 const canonicalPolicy=resolveCanonicalEdielPolicy({family:'UTILTS',messageCode:'E30',direction:'inbound',referenceDate:'2026-09-30',
  applicationReference:message.application_reference,mode:'parse'})
 const runtime=runUtiltsRuntimeForMessage(message,{canonicalPolicy})
 expect(runtime.validation.issues.map(issue=>issue.code)).toContain('UTILTS_PROFILE_PERIOD_MISSING')
 expect(runtime.transactionDispositions).toMatchObject([{disposition:'guide_rejected'}])
})
it.each(['missing','excess'] as const)('prior E66 %s register observation fixture remains canonically eligible before comparison',kind=>{
 const args=input(false,'2026-09-30')
 args.message.raw_payload=priorE66MembershipWire(args.message.raw_payload!,kind)
 const runtime=runUtiltsRuntimeForMessage(args.message,{canonicalPolicy:args.canonicalPolicy})
 expect(runtime.transactionDispositions,JSON.stringify(runtime.validation.issues)).toMatchObject([{disposition:'accepted'}])
})
it.each([15,60] as const)('prior %s-minute energy-only transaction is canonically eligible and source-exempt',async minutes=>{
 const message=energyHandoffMessage('2026-09-30',ownerId(2));message.id=ownerId(1)
 message.raw_payload=message.raw_payload!.replace('?+0200','?+0100')
 if(minutes===60)message.raw_payload=message.raw_payload.replace('DTM+354:15:806','DTM+354:60:806')
  .replace('202607010015:719','202607010100:719').replace('202607010020:203','202607010105:203')
 const canonicalPolicy=resolveCanonicalEdielPolicy({family:'UTILTS',messageCode:'E66',direction:'inbound',referenceDate:'2026-09-30',
  applicationReference:message.application_reference,mode:'parse'})
 const runtime=runUtiltsRuntimeForMessage(message,{canonicalPolicy})
 expect(runtime.transactionDispositions,JSON.stringify(runtime.validation.issues)).toMatchObject([{disposition:'accepted'}])
 const result=await qualifyReceivedUtiltsStructure({message,runtime,canonicalPolicy})
 expect(result).toMatchObject({hasInternalReview:false,hasNationalMismatch:false,evidence:{status:'not_applicable'}})
 expect(io.rpc).not.toHaveBeenCalled()
})
it('activated original monthly readings without approved structure are held, not nationally rejected or accepted',async()=>{
 const args=input(),result=await qualifyReceivedUtiltsStructure(args)
 expect(result).toMatchObject({hasInternalReview:true,hasNationalMismatch:false,runtime:{validation:{ok:false,classification:'internal_review'},transactionDispositions:[{disposition:'internal_review',responseType:'none'}]}})
 expect(result.runtime.ackPlan.utiltsErrCodes).toEqual([])
 expect(JSON.stringify(result.evidence)).not.toContain('private unavailable')
 expect(io.rpc).toHaveBeenCalledWith('gridex_correction_combined_snapshot_v1',{p_company_id:ownerId(2),p_environment:'test',
  p_message_id:ownerId(1),p_cutoff:'2026-10-02T09:00:00.000Z'})
})
it('held transactions cannot fall through to positive APERAK even with original BGM AB',async()=>{
 const args=input(),result=await qualifyReceivedUtiltsStructure(args)
 ackReadBoundary(args.message)
 expect(await createUtiltsRuntimeAcks({actorUserId:ownerId(9),sourceMessage:args.message,ackPlan:result.runtime.ackPlan,transactionDispositions:result.runtime.transactionDispositions})).toEqual(['synthetic-contrl'])
 expect(io.ack.mock.calls.map(([call])=>call.ackFamily)).toEqual(['CONTRL'])
})
it('held transactions cannot carry energy quantities into the persistence RPC',async()=>{
 const args=input(),result=await qualifyReceivedUtiltsStructure(args)
 const items=buildUtiltsTransactionPersistencePayload({messageCode:'E66',transactions:result.runtime.facts.transactions,dispositions:result.runtime.transactionDispositions,matches:[]})
 expect(items).toMatchObject([{disposition:'internal_review',responseType:'none',quantities:[]}])
})
it('holds a regulating-object E66 IDE without borrowing a metering-point identity or issuing a national error',async()=>{
 const args=input(true)
 args.message.raw_payload=args.message.raw_payload!.replace('LOC+172+735999260731000007::9', 'LOC+175+735999260731000007::9')
 args.runtime=runUtiltsRuntimeForMessage(args.message,{canonicalPolicy:args.canonicalPolicy})
 expect(args.runtime.transactionDispositions,JSON.stringify(args.runtime.validation.issues)).toMatchObject([{disposition:'accepted'}])
 const result=await qualifyReceivedUtiltsStructure(args)
 expect(result).toMatchObject({hasInternalReview:true,hasNationalMismatch:false,
  runtime:{transactionDispositions:[{disposition:'internal_review',responseType:'none'}]}})
 expect(result.runtime.ackPlan.utiltsErrCodes).toEqual([])
 ackReadBoundary(args.message)
 expect(await createUtiltsRuntimeAcks({actorUserId:ownerId(9),sourceMessage:args.message,ackPlan:result.runtime.ackPlan,
  transactionDispositions:result.runtime.transactionDispositions})).toEqual(['synthetic-contrl'])
 expect(buildUtiltsTransactionPersistencePayload({messageCode:'E66',transactions:result.runtime.facts.transactions,
  dispositions:result.runtime.transactionDispositions,matches:[{transactionReference:'GRIDEX2607E66001',
   externalMeteringPointId:'735999260731000007',externalGridAreaId:'TES',meteringPointId:ownerId(8)}]})[0])
  .toMatchObject({meteringPointId:null,externalMeteringPointId:null,quantities:[]})
})
it.each(['membership','permission','foreignSource'] as const)('held transaction ACK preparation rejects %s at the real actor/protected source boundary',async failure=>{
 const args=input(),result=await qualifyReceivedUtiltsStructure(args)
 ackReadBoundary(args.message,{membership:failure!=='membership',permission:failure!=='permission',foreignSource:failure==='foreignSource'})
 await expect(createUtiltsRuntimeAcks({actorUserId:ownerId(9),sourceMessage:args.message,ackPlan:result.runtime.ackPlan,transactionDispositions:result.runtime.transactionDispositions}))
  .rejects.toThrow(failure==='membership'?'ediel_tenant_actor_forbidden':failure==='permission'?'ediel_tenant_permission_forbidden':'ediel_existing_ack_original_source_mismatch')
 expect(io.ack).not.toHaveBeenCalled()
 expect(result.runtime.transactionDispositions).toMatchObject([{disposition:'internal_review',responseType:'none'}])
})
it('isolates LOC+175 and LOC+172 sibling IDEs through disposition, ACK and persistence',async()=>{
 const args=input(true)
 const lines=args.message.raw_payload!.split('\n')
 const start=lines.findIndex(line=>line.startsWith('IDE+24+'))
 const end=lines.findIndex(line=>line.startsWith('UNT+'))
 const sibling=lines.slice(start,end).map(line=>line.replace('GRIDEX2607E66001','GRIDEX2607E66002'))
 lines[start+1]=lines[start+1].replace('LOC+172','LOC+175')
 lines.splice(end,0,...sibling)
 lines[end+sibling.length]=`UNT+${lines.findIndex(line => line.startsWith('UNT+')) - lines.findIndex(line => line.startsWith('UNH+')) + 1}+1'`
 args.message.raw_payload=lines.join('\n')
 args.runtime=runUtiltsRuntimeForMessage(args.message,{canonicalPolicy:args.canonicalPolicy})
 expect(args.runtime.facts.transactions).toMatchObject([
  {meterPointId:null,regulatingObjectId:'735999260731000007'},
  {meterPointId:'735999260731000007',regulatingObjectId:null},
 ])
 expect(args.runtime.transactionDispositions,JSON.stringify(args.runtime.validation.issues)).toMatchObject([
  {disposition:'accepted'},{disposition:'accepted'},
 ])
 const result=await qualifyReceivedUtiltsStructure(args)
 expect(result.runtime.transactionDispositions).toMatchObject([
  {disposition:'internal_review',responseType:'none'},
  {disposition:'accepted',responseType:'positive_aperak'},
 ])
 const items=buildUtiltsTransactionPersistencePayload({messageCode:'E66',transactions:result.runtime.facts.transactions,
  dispositions:result.runtime.transactionDispositions,matches:[]})
 expect(items[0].quantities).toEqual([])
 expect(items[1].quantities.length).toBeGreaterThan(0)
 expect(result.runtime.ackPlan.utiltsErrCodes).toEqual([])
})
it('does not borrow a sibling LOC+172 when an E66 IDE lacks both identities',()=>{
 const args=input(true)
 const lines=args.message.raw_payload!.split('\n')
 const start=lines.findIndex(line=>line.startsWith('IDE+24+'))
 const end=lines.findIndex(line=>line.startsWith('UNT+'))
 lines.splice(end,0,...lines.slice(start,end).filter(line=>!line.startsWith('LOC+172')).map(line=>line.replace('GRIDEX2607E66001','GRIDEX2607E66002')))
 lines[lines.findIndex(line=>line.startsWith('UNT+'))]=`UNT+${lines.findIndex(line => line.startsWith('UNT+')) - lines.findIndex(line => line.startsWith('UNH+')) + 1}+1'`
 args.message.raw_payload=lines.join('\n')
 const runtime=runUtiltsRuntimeForMessage(args.message,{canonicalPolicy:args.canonicalPolicy})
 expect(runtime.transactionDispositions).toMatchObject([{disposition:'accepted'},{disposition:'guide_rejected'}])
 expect(runtime.validation.issues).toEqual(expect.arrayContaining([expect.objectContaining({code:'UTILTS_PROFILE_METERING_POINT_MISSING',
  referenceNumber:'GRIDEX2607E66002'})]))
})
it('holds an ambiguous E66 IDE with both object domains instead of consuming it as LOC+172',async()=>{
 const args=input(true)
 args.message.raw_payload=recountEdifactUnt(args.message.raw_payload!.replace("LOC+239+TES:SVK:260'", "LOC+175+735999260731000007::9'\nLOC+239+TES:SVK:260'"))
 args.runtime=runUtiltsRuntimeForMessage(args.message,{canonicalPolicy:args.canonicalPolicy})
 const result=await qualifyReceivedUtiltsStructure(args)
 expect(result.runtime.transactionDispositions).toMatchObject([{disposition:'internal_review',responseType:'none'}])
 expect(result.runtime.ackPlan.utiltsErrCodes).toEqual([])
 expect(buildUtiltsTransactionPersistencePayload({messageCode:'E66',transactions:result.runtime.facts.transactions,
  dispositions:result.runtime.transactionDispositions,matches:[]})[0]).toMatchObject({meteringPointId:null,externalMeteringPointId:null,quantities:[]})
})
it.each([
 ['::9','41'],['735999260731000007','41'],['735999260731000007::260','42'],['73599926073100007::9','42'],
] as const)('rejects LOC+175 field 533 %s with ERC %s for its own IDE',async(value,erc)=>{
 const args=input(true)
 args.message.raw_payload=args.message.raw_payload!.replace('LOC+172+735999260731000007::9',`LOC+175+${value}`)
 args.runtime=runUtiltsRuntimeForMessage(args.message,{canonicalPolicy:args.canonicalPolicy})
 expect(args.runtime.transactionDispositions).toMatchObject([{disposition:'guide_rejected',responseType:'negative_aperak'}])
 expect(args.runtime.validation.issues).toEqual(expect.arrayContaining([expect.objectContaining({kind:'application',
  aperakFieldCode:'533',aperakErcCode:erc,referenceNumber:'GRIDEX2607E66001'})]))
 expect(args.runtime.ackPlan.utiltsErrCodes).toEqual([])
 const result=await qualifyReceivedUtiltsStructure(args)
 expect(result.hasInternalReview).toBe(false)
 expect(io.rpc).not.toHaveBeenCalled()
})
it('checks a GS1 LOC+175 check digit per IDE and keeps distributor IDs outside GS1 arithmetic',()=>{
 const args=input(true)
 const lines=args.message.raw_payload!.split('\n')
 const start=lines.findIndex(line=>line.startsWith('IDE+24+'))
 const end=lines.findIndex(line=>line.startsWith('UNT+'))
 const sibling=lines.slice(start,end).map(line=>line.replace('GRIDEX2607E66001','GRIDEX2607E66002'))
 lines[start+1]=lines[start+1].replace('LOC+172+735999260731000007::9','LOC+175+735999260731000006::9')
 sibling[1]=sibling[1].replace('LOC+172+735999260731000007::9','LOC+175+735999260731000007::9')
 lines.splice(end,0,...sibling)
 lines[end+sibling.length]=`UNT+${lines.findIndex(line => line.startsWith('UNT+')) - lines.findIndex(line => line.startsWith('UNH+')) + 1}+1'`
 args.message.raw_payload=lines.join('\n')
 const runtime=runUtiltsRuntimeForMessage(args.message,{canonicalPolicy:args.canonicalPolicy})
 expect(runtime.validation.issues.filter(issue=>issue.aperakFieldCode==='533')).toMatchObject([
  {referenceNumber:'GRIDEX2607E66001',aperakErcCode:'42',code:'UTILTS_REGULATING_OBJECT_GS1_CHECK_DIGIT_INVALID'},
 ])
 expect(runtime.transactionDispositions).toMatchObject([
  {disposition:'guide_rejected',responseType:'negative_aperak'},
  {disposition:'accepted',responseType:'positive_aperak'},
 ])
 expect(runtime.ackPlan.utiltsErrCodes).toEqual([])
 const distributor=input(true)
 distributor.message.raw_payload=distributor.message.raw_payload!.replace('LOC+172+735999260731000007::9','LOC+175+735999260731000006::89')
 expect(runUtiltsRuntimeForMessage(distributor.message,{canonicalPolicy:distributor.canonicalPolicy}).validation.issues
  .filter(issue=>issue.aperakFieldCode==='533')).toEqual([])
})
it('keeps a valid LOC+172 sibling while LOC+175 agency fails field 533',async()=>{
 const args=input(true)
 const lines=args.message.raw_payload!.split('\n')
 const start=lines.findIndex(line=>line.startsWith('IDE+24+'))
 const end=lines.findIndex(line=>line.startsWith('UNT+'))
 const sibling=lines.slice(start,end).map(line=>line.replace('GRIDEX2607E66001','GRIDEX2607E66002'))
 lines[start+1]=lines[start+1].replace('LOC+172+735999260731000007::9','LOC+175+735999260731000007::260')
 lines.splice(end,0,...sibling)
 lines[end+sibling.length]=`UNT+${lines.findIndex(line => line.startsWith('UNT+')) - lines.findIndex(line => line.startsWith('UNH+')) + 1}+1'`
 args.message.raw_payload=lines.join('\n')
 args.runtime=runUtiltsRuntimeForMessage(args.message,{canonicalPolicy:args.canonicalPolicy})
 expect(args.runtime.transactionDispositions).toMatchObject([
  {transactionId:'GRIDEX2607E66001',disposition:'guide_rejected',responseType:'negative_aperak'},
  {transactionId:'GRIDEX2607E66002',disposition:'accepted',responseType:'positive_aperak'},
 ])
 expect(args.runtime.validation.issues.filter(issue=>issue.aperakFieldCode==='533')).toMatchObject([
  {referenceNumber:'GRIDEX2607E66001',aperakErcCode:'42'},
 ])
 const result=await qualifyReceivedUtiltsStructure(args)
 expect(result.runtime.transactionDispositions).toMatchObject([
  {disposition:'guide_rejected'}, {disposition:'accepted'},
 ])
})
it('holds an unproved reading while preserving an exempt energy sibling in the same physical message',async()=>{
 const args=input()
 // Both own IDEs belong to the same quarter-resolution transfer. The first
 // retains its actual opening/closing meter readings; only its interval changes.
 const lines=args.message.raw_payload!.replace('202607010000202608010000:719','202607010000202607010015:719')
  .replace('DTM+597:202608010000:203','DTM+597:202607010020:203')
  .replace('DTM+597:202608010000:203','DTM+597:202607010015:203')
  .replace('DTM+354:1:802','DTM+354:15:806').split('\n')
 const close=lines.findIndex(line=>line.startsWith('UNT+'))
 const second=[
  "IDE+24+GRIDEX2607E66002'", "LOC+172+735999260731000007::9'", "LOC+239+TES:SVK:260'",
  "LIN+++8716867000030:::9'", "DTM+324:202607010000202607010015:719'",
  "DTM+597:202607010020:203'", "DTM+354:15:806'", "STS+7++E88::260'", "MEA+AAZ++KWH'",
  "SEQ++1'", "QTY+136:500'", "DTM+597:202607010000:203'", "STS+7++21::260'",
 ]
 lines.splice(close,0,...second)
 lines[close+second.length]=`UNT+${lines.findIndex(line => line.startsWith('UNT+')) - lines.findIndex(line => line.startsWith('UNH+')) + 1}+1'`
 args.message.raw_payload=lines.join('\n')
 args.runtime=runUtiltsRuntimeForMessage(args.message,{canonicalPolicy:args.canonicalPolicy})
 expect(args.runtime.transactionDispositions,JSON.stringify(args.runtime.validation.issues)).toMatchObject([
  {transactionId:'GRIDEX2607E66001',disposition:'accepted'},
  {transactionId:'GRIDEX2607E66002',disposition:'accepted'},
 ])
 const result=await qualifyReceivedUtiltsStructure(args)
 expect(result.runtime.transactionDispositions).toMatchObject([
  {transactionId:'GRIDEX2607E66001',disposition:'internal_review',responseType:'none'},
  {transactionId:'GRIDEX2607E66002',disposition:'accepted',responseType:'positive_aperak'},
 ])
 const items=buildUtiltsTransactionPersistencePayload({messageCode:'E66',transactions:result.runtime.facts.transactions,
  dispositions:result.runtime.transactionDispositions,matches:[]})
 expect(items[0].quantities).toEqual([])
 expect(items[1].quantities.length).toBeGreaterThan(0)
})
it('applicable comparison queries fresh processing knowledge on every retry, never a cached original-receipt proof',async()=>{
 const args=input();args.message.parsed_payload={structuralQualification:{status:'matched'},normalizedMeteringPayload:{structuralQualification:{status:'matched'}}}
 await qualifyReceivedUtiltsStructure(args);vi.setSystemTime(new Date('2026-10-03T09:00:00Z'));await qualifyReceivedUtiltsStructure(args)
 expect(io.rpc.mock.calls.map(([,parameters])=>parameters.p_cutoff)).toEqual(['2026-10-02T09:00:00.000Z','2026-10-03T09:00:00.000Z'])
})
it('ordinary high-resolution energy without meter/register observations needs no source-authority IO',async()=>{
 const args=input(true),result=await qualifyReceivedUtiltsStructure(args)
 expect(result).toMatchObject({hasInternalReview:false,hasNationalMismatch:false,evidence:{status:'not_applicable'}})
 expect(result.runtime).toBe(args.runtime);expect(io.rpc).not.toHaveBeenCalled()
})
it('an incomplete, corrupt or cross-tenant snapshot cannot release applicable readings',async()=>{
 const args=input()
 for(const data of [null,{}, {companyId:ownerId(99),complete:true}, {status:'accepted',sources:[]}]){
  io.rpc.mockImplementation(()=>({abortSignal:async()=>({data,error:null})}))
  expect(await qualifyReceivedUtiltsStructure(args)).toMatchObject({hasInternalReview:true,hasNationalMismatch:false})
 }
})

it.each([['2026-09-23',true],['2026-10-01',true],['2026-09-23',false],['2026-10-01',false]] as const)('unsupported original agency89 stays held on %s, energy exemption %s',async(date,energy)=>{
 const args=input(energy)
 args.message.raw_payload=args.message.raw_payload!.replace('735999260731000007::9','735999260731000007::89').replace('?+0200:406','?+0100:406').replace('202610011811',date.replaceAll('-','')+'1811').replace('QTY+220:11000','QTY+220:10500')
 // The synthetic document is dated 18:11 local (+01:00); receipt follows it.
 args.message.message_received_at=date+'T20:00:00Z'
 args.canonicalPolicy=resolveCanonicalEdielPolicy({family:'UTILTS',messageCode:'E66',direction:'inbound',referenceDate:date,applicationReference:args.message.application_reference,mode:'parse'})
 args.runtime=runUtiltsRuntimeForMessage(args.message,{canonicalPolicy:args.canonicalPolicy})
 expect(args.runtime.transactionDispositions,JSON.stringify(args.runtime.validation.issues)).toMatchObject([{disposition:'accepted'}])
 const result=await qualifyReceivedUtiltsStructure(args)
 expect(result).toMatchObject({hasInternalReview:true,hasNationalMismatch:false,runtime:{transactionDispositions:[{disposition:'internal_review',responseType:'none'}]}})
 expect(result.runtime.ackPlan.utiltsErrCodes).toEqual([])
 const items=buildUtiltsTransactionPersistencePayload({messageCode:'E66',transactions:result.runtime.facts.transactions,dispositions:result.runtime.transactionDispositions,matches:[]})
 expect(items[0].quantities).toEqual([])
 expect(io.rpc).not.toHaveBeenCalled()
})
it.each(['E30-energy','E30-readings','S07'] as const)('qualifies the real %s parser fixture before holding unsupported identity',async shape=>{
 const args=input(!shape.includes('readings')),code=shape==='S07'?'S07':'E30'
 args.message.message_code=code;args.message.application_reference=code==='E30'?'23-MDR-E30-T':'23-DDQ-S07-T'
 args.message.raw_payload=args.message.raw_payload!.replace('?+0200:406','?+0100:406').replace('QTY+220:11000','QTY+220:10500')
  .replace('BGM+E66::260',code==='S07'?'BGM+S07:SVK:260':'BGM+E30::260')
  .replace(/23-DDQ-E66-[ST]/g,args.message.application_reference)
 if(code==='E30')args.message.raw_payload=recountEdifactUnt(args.message.raw_payload.replace("MEA+AAZ++KWH'\n",'')
  .replace("LIN+++8716867000030:::9'\n",'').replace("CCI+++E12::260'\nCAV+E17::260'\n",''))
 args.canonicalPolicy=resolveCanonicalEdielPolicy({family:'UTILTS',messageCode:code,direction:'inbound',referenceDate:'2026-10-01',applicationReference:args.message.application_reference,mode:'parse'})
 args.runtime=runUtiltsRuntimeForMessage(args.message,{canonicalPolicy:args.canonicalPolicy})
 expect(args.runtime.transactionDispositions,JSON.stringify(args.runtime.validation.issues)).toMatchObject([{disposition:'accepted'}])
 args.message.raw_payload=args.message.raw_payload!.replace('735999260731000007::9','735999260731000007::89')
 args.runtime=runUtiltsRuntimeForMessage(args.message,{canonicalPolicy:args.canonicalPolicy})
 expect(await qualifyReceivedUtiltsStructure(args)).toMatchObject({hasInternalReview:true,runtime:{transactionDispositions:[{disposition:'internal_review',responseType:'none'}]}})
})
it('the combined snapshot capture waits past the server bound and still holds the readings on a server error',async()=>{
 // gridex_correction_combined_snapshot_v1 inserts the combined snapshot; a lock wait above 2 s is ordinary.
 let aborted:boolean|null=null
 io.rpc.mockImplementation(()=>({abortSignal:(signal:AbortSignal)=>new Promise(resolve=>{
  const timer=setTimeout(()=>{aborted=false;resolve({data:null,error:{code:'55P03',message:'canceling statement due to lock timeout'}})},2500)
  signal.addEventListener('abort',()=>{clearTimeout(timer);aborted=true;resolve({data:null,error:{message:'AbortError'}})},{once:true})
 })}))
 const result=await qualifyReceivedUtiltsStructure(input())
 expect(aborted).toBe(false)
 expect(result).toMatchObject({hasInternalReview:true,hasNationalMismatch:false,evidence:{snapshotId:null,readsetHash:null},
  runtime:{transactionDispositions:[{disposition:'internal_review',responseType:'none'}]}})
},15000)
