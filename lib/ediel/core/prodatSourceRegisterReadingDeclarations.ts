import { prodatInboundUnhAccepted } from '@/lib/ediel/rulebook/versionSelector'
import { registeredProdatGuide } from '@/lib/ediel/rulebook/prodatRulePackEdition'
import type {EdielMessageRow} from '@/lib/ediel/types'
import type {CanonicalEdielPolicy,ProdatDependentConditionFacts} from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import {prodatRegisterGroups} from '@/lib/ediel/prodat/prodatRegisterGroups'
import {prodatRegisterReadingMarket,prodatRegisterReadingState,prodatRegisterReadingSubtype} from '@/lib/ediel/prodat/prodatRegisterReadings'
import {parseSourceReceiptInstant} from '@/lib/ediel/utilts/receivedSourceInventory'
import {tokenizeEdifact,segmentComposite} from './edifactTokenizer'
import {sourceQualifiedProdatBilateralCapability,type SourceQualifiedProdatBilateralCapability} from './prodatBilateralSourceCapability'

type Wire=ReturnType<typeof tokenizeEdifact>
type Grouped=ReturnType<typeof prodatRegisterGroups>
const has259=(tokens:Wire['segments'],una:Wire['una'])=>tokens.some(token=>token.tag==='CCI'&&segmentComposite(token,2,una)[0]?.trim().toUpperCase()==='Z16')

// The supplier process group. Both readers below require the policy to carry it.
const SUPPLIER_REFERENCE='23-DDQ-PRODAT'

/** One object's own declaration in a received Z04A/Z04D or bilateral start.
 * In Z04A/Z04D field 259 is left out exactly when no readings follow, so its
 * complete absence declares FALSE. A misplaced or malformed value stays unknown. */
function ownDeclaration(input:{group:Grouped['groups'][number]|undefined;grouped:Grouped;wire:Wire;subtype:string;header259:boolean;electricity:boolean}):boolean|null{
 const {group,grouped,wire,subtype}=input
 if(!group||!input.electricity||input.header259||prodatRegisterReadingSubtype('Z04',group.segments,wire.una)!==subtype)return null
 const siblings=grouped.groups.filter(row=>row.messageIndex===0&&row.itemId===group.itemId&&row.identityAgency===group.identityAgency)
 // Every occurrence remains source-local. A later malformed/duplicated value
 // cannot hide behind a valid first register or another object's declaration.
 if(siblings.some(row=>!row.validRegisterChain||prodatRegisterReadingState('259',row.segments,wire.una).malformed))return null
 const state=prodatRegisterReadingState('259',group.segments,wire.una)
 if(state.present)return !state.malformed&&state.value?true:null
 return ['A','D'].includes(subtype)&&!siblings.some(row=>has259(row.segments,wire.una))?false:null
}

/** NY.19, NY.60: a received Z04A or Z04D is validated from its own original with
 * or without an archived ground. Never a ground, inventory or execution right.
 * A sole object without a usable 209 has no key; its declaration is the message's. */
export function sourceProdatSupplyNoticeReadingDeclarations(input:{message:EdielMessageRow;policy:CanonicalEdielPolicy})
 :Pick<ProdatDependentConditionFacts,'registerObjects'|'meterReadingsSentInUtilts'>|null{
 const {message,policy}=input,subtype=policy.subtype??''
 if(message.direction!=='inbound'||message.message_code!=='Z04'||!message.raw_payload||policy.family!=='PRODAT'||policy.code!=='Z04'
  ||policy.direction!=='inbound'||!['A','D'].includes(subtype)
  ||policy.applicationReference!==SUPPLIER_REFERENCE)return null
 const wire=tokenizeEdifact(message.raw_payload),firstLine=wire.segments.findIndex(token=>token.tag==='LIN')
 if(firstLine<0||wire.segments.filter(token=>token.tag==='UNH').length!==1)return null
 const grouped=prodatRegisterGroups(wire.segments,wire.una,'Z04')
 const header259=has259(wire.segments.slice(0,firstLine),wire.una),electricity=prodatRegisterReadingMarket(wire.segments,wire.una)==='electricity'
 const declared=(group:Grouped['groups'][number])=>ownDeclaration({group,grouped,wire,subtype,header259,electricity})
 const first=grouped.groups.filter(group=>group.firstLineIndex===group.lineIndex&&group.itemId&&['9','89'].includes(group.identityAgency??''))
 if(!first.length)return grouped.groups.length===1?{meterReadingsSentInUtilts:declared(grouped.groups[0])}:null
 if(new Set(first.map(group=>JSON.stringify([group.itemId,group.identityAgency]))).size!==first.length)return null
 return {registerObjects:first.map(group=>({meteringPointId:group.itemId!,identityAgency:group.identityAgency as '9'|'89',meterReadingsSentInUtilts:declared(group)}))}
}

/** P26.A r3 p20: own supplied259 declares that UTILTS readings will follow.
 * This is an incoming declaration, never independent register inventory or
 * evidence that a UTILTS message has already been received. */
export function sourceProdatRegisterReadingDeclarations(input:{
 message:EdielMessageRow;qualification?:SourceQualifiedProdatBilateralCapability|null;policy:CanonicalEdielPolicy;admissionAt?:string|Date
}):ProdatDependentConditionFacts['registerObjects']|null{
 const {message,policy}=input,qualification=sourceQualifiedProdatBilateralCapability(message,input.qualification)
 const regulated=qualification?.owner==='immutable-regulated-supply-ground-v1'&&['A','D'].includes(qualification.subtype)
 const bilateralStart=qualification?.owner==='immutable-bilateral-prodat-profile-v1'&&qualification.subtype==='H'
  &&qualification.objects.every(own=>own.process==='normal_start_h')
 if(!qualification||!(regulated||bilateralStart)
  ||message.message_code!=='Z04'||policy.family!=='PRODAT'||policy.code!=='Z04'||policy.subtype!==qualification.subtype)return null
 const explicit=input.admissionAt instanceof Date?input.admissionAt.toISOString():input.admissionAt
 if(explicit!==undefined&&explicit!==''&&parseSourceReceiptInstant(explicit)!==parseSourceReceiptInstant(message.message_received_at))throw Error('prodat_source_readings_admission_clock_mismatch')
 if(!registeredProdatGuide(policy.guide,policy.associationAssignedCode)
  ||policy.guide.fieldMatrixStatus!=='certified'||policy.direction!=='inbound'||policy.applicationReference!==SUPPLIER_REFERENCE)throw Error('prodat_source_readings_guide_unqualified')
 const wire=tokenizeEdifact(message.raw_payload!),headers=wire.segments.filter(token=>token.tag==='UNH'),interchanges=wire.segments.filter(token=>token.tag==='UNB'),documents=wire.segments.filter(token=>token.tag==='BGM')
 const identity=headers.length===1?segmentComposite(headers[0],2,wire.una):[]
 const application=interchanges.length===1?segmentComposite(interchanges[0],7,wire.una):[]
 // A supplied canonical projection cannot replace the original association,
 // application reference or function when qualifying physical declarations.
 if(!prodatInboundUnhAccepted(identity.slice(0,5),policy.referenceDate)||identity[4]!==policy.associationAssignedCode||identity.slice(5).some(value=>value!=='')
  ||application.length!==1||application[0]!=='23-DDQ-PRODAT'||documents.length!==1||segmentComposite(documents[0],1,wire.una)[0]!=='Z04')throw Error('prodat_source_readings_wire_guide_unqualified')
 const grouped=prodatRegisterGroups(wire.segments,wire.una,'Z04')
 const first=grouped.groups.filter(group=>group.firstLineIndex===group.lineIndex),firstLine=wire.segments.findIndex(token=>token.tag==='LIN')
 const header259=has259(wire.segments.slice(0,firstLine),wire.una)
 const electricity=prodatRegisterReadingMarket(wire.segments,wire.una)==='electricity'
 return qualification.objects.map(own=>{
  const group=first.find(row=>row.messageIndex===0&&row.itemId===own.objectId&&row.identityAgency===own.identityAgency&&row.lineIndex===own.firstLineIndex)
  return {meteringPointId:own.objectId,identityAgency:own.identityAgency,
   meterReadingsSentInUtilts:ownDeclaration({group,grouped,wire,subtype:qualification.subtype,header259,electricity})}
 })
}
