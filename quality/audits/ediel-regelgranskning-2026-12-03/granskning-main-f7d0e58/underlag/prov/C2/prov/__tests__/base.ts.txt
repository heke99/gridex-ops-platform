import { renderProdat } from '@/lib/ediel/prodat/engine'
import { prodatMessageTypeToken } from '@/lib/ediel/prodat/registry'
import { EdifactEnvelopeCodec } from '@/lib/ediel/core/edifactEnvelopeCodec'
import { productionContractDateContext } from '@/lib/ediel/production/contractSource'
import {validateRulebookMessage} from '@/lib/ediel/rulebook/validator'
export const V='E2SE6A'
export const ENV='test'
const uuid=(n:number)=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
export const companyId=uuid(1)
export function wrap(segments:string[]){return EdifactEnvelopeCodec.encode({sender:'21660',receiver:'54321',senderSubAddress:null,receiverSubAddress:null,interchangeReference:'ICREF1',applicationReference:'23-DDQ-PRODAT',environment:ENV as any,acknowledgementRequest:true,messages:[{messageReference:'M1',messageTypeToken:prodatMessageTypeToken(V),businessSegments:segments}]})}
const common={senderEdielId:'21660',receiverEdielId:'54321',legalSenderId:'21660',legalReceiverId:'54321',meterPointId:'735999999999999999',meterPointIdAgency:'9',gridAreaId:'TES',customerName:''}
const route:any={companyId,environment:ENV,actor:{actor:{id:uuid(13)},tenantIdentity:{legalActorId:uuid(7)},legalActorEdielId:'21660',marketRoles:['electricity_supplier']},senderEdielId:'21660',receiverEdielId:'54321',senderSubAddress:null,receiverSubAddress:null,receiverMessageSubAddress:null,applicationReference:'23-DDQ-PRODAT',route:{id:uuid(12)},routeRuntime:{route_profile_id:uuid(11)},mailbox:null,receiverEmail:'<e-post>'}
export const Z08H_SEGS="BGM+Z08+DOC1+9+AB'DTM+137:202612071100:203'DTM+ZZZ:1:805'NAD+FR+21660:160:SVK+++++++SE'NAD+DO+54321:160:SVK+++++++SE'LIN+1++735999999999999999:::9'DTM+93:202612080000:203'CCI++Z13'CAV+Z25'RFF+LI:PROV-Z08-CASE-1'RFF+Z05:TES'NAD+UD+PROVKUND1::89++PROVKUND+PROVVAG 1+PROVORT++29037+SE'NAD+Z02+14444:160:SVK".split("'")
export type Built={segments:string[],diagnostics:any,dateEventContext?:any,kind:string}
export function build(kind:string,over:any={},gen=new Date('2026-12-07T10:00:00Z')):Built{
 const base={mode:ENV as any,generatedAt:gen,actor:{senderEdielId:'21660',receiverEdielId:'54321'},route:{applicationReference:'23-DDQ-PRODAT'},version:{selectedVersion:V,messageTypeToken:prodatMessageTypeToken(V)}}
 let input:any,dateEventContext:any
 if(kind==='Z08H')return {segments:[...Z08H_SEGS],diagnostics:null,kind}
 if(kind==='Z09B')input={...base,code:'Z09',variant:'B',context:{...common,code:'Z09',bgmReference:'DOC1',transactionReference:'PROV-Z09B-LI-1',reasonForTransaction:'Z27',balanceResponsibleId:'14444',validityStartDate:'2027-02-01T00:00:00+01:00',dependentConditionFacts:{market:'electricity'},...over}}
 else if(kind==='Z09D:start'||kind==='Z09D:slut'){
  const signed=kind==='Z09D:start'
  const basis:any={status:'authorized',companyId,environment:ENV,eventId:uuid(2),customerId:uuid(5),siteId:uuid(22),meteringPointId:uuid(6),legalActorId:uuid(7),legalSenderId:'21660',legalReceiverId:'54321',brpEdielId:'14444',pointId:'735999999999999999',identityAgency:'9',gridArea:'TES',sourceReference:'SYNTHETIC',sourceVersion:'fixture-1',sourceDigest:'b'.repeat(64),eventKind:signed?'signed':'ceased',contractId:uuid(40),contractReference:'SYN-CONTRACT',contractRevision:'fixture-1',boundaryAt:'2026-12-10T00:00:00+01:00'}
  dateEventContext=productionContractDateContext(basis,route)
  const facts={market:'electricity',dateEventSource:dateEventContext.source,dateEventObjects:dateEventContext.objects}
  input={...base,code:'Z09',variant:'D',context:{...common,code:'Z09',bgmReference:'DOC1',transactionReference:'PROV-Z09D-LI-1',reasonForTransaction:'Z70',balanceResponsibleId:'14444',contractStartDate:signed?basis.boundaryAt:null,contractEndDate:signed?null:basis.boundaryAt,dependentConditionFacts:facts,...over}}
 }
 else if(kind==='Z09F'||kind==='Z09G')input={...base,code:'Z09',variant:kind.slice(3),context:{...common,code:'Z09',bgmReference:'DOC1',transactionReference:'PROV-Z09FG-LI-1',reasonForTransaction:kind==='Z09F'?'E64':'E32',meteringMethod:kind==='Z09F'?'Z04':'Z03',balanceResponsibleId:'14444',validityStartDate:'2026-12-10T00:00:00+01:00',dependentConditionFacts:{market:'electricity'},...over}}
 const r=renderProdat(input)
 return {segments:r.segments as string[],diagnostics:r.diagnostics,dateEventContext,kind}
}
export function send(b:Built,raw:string,withDiag=false){
 const code=b.kind.slice(0,3)
 return validateRulebookMessage({family:'PRODAT',code,direction:'outbound',rawPayload:raw,mode:'send',businessDate:'2026-12-07',admissionAt:'2026-12-07T10:00:00Z',environment:ENV,companyId,applicationReference:'23-DDQ-PRODAT',parsedPayload:withDiag&&b.diagnostics?{prodatEngine:b.diagnostics}:null,dateEventContext:b.dateEventContext,dateEventRow:{company_id:companyId,environment:ENV,direction:'outbound',message_code:code,sender_ediel_id:'21660',receiver_ediel_id:'54321',sender_sub_address:null,receiver_sub_address:null,application_reference:'23-DDQ-PRODAT',transport_type:'smtp',receiver_email:'<e-post>',communication_route_id:uuid(12),route_profile_id:uuid(11),mailbox:null}} as any)
}
