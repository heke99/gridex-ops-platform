import {edifactInterchangeIsoDate,prodatInboundUnhAccepted} from '@/lib/ediel/rulebook/versionSelector'
import {PRODAT_MAX_BYTES} from '@/lib/ediel/prodat/prodatLargeMessage'
import {supabaseService} from '@/lib/supabase/service'
import {assertEdielTenantActor} from '@/lib/ediel/services/authorization'
import {inboundProdatApplicationProcess,isWrongInboundProdatApplicationReference,type InboundProdatApplicationProcess} from '@/lib/ediel/rulebook/prodatInboundApplicationProcess'
import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {validateEdifactEnvelope} from '@/lib/ediel/core/edifactValidation'
import {prodatRegisterGroups} from '@/lib/ediel/prodat/prodatRegisterGroups'
import {hasProdatSubtypeProblem} from '@/lib/ediel/prodat/prodatSubtypeProblem'
import {rejectedOriginalSubtype} from '@/lib/ediel/prodat/rejectedOriginalSubtype'
import {evidenceHash,isEvidenceRecord,isEvidenceUuid} from '@/lib/ediel/utilts/durableSourceDiscovery'
import {parseSourceReceiptInstant} from '@/lib/ediel/utilts/receivedSourceInventory'

export type AssignedProdatHeaderNegativeField='202'|'311'|'223'
export type AssignedProdatHeaderNegative=Readonly<{field:'202'|'223'}>|Readonly<{field:'311';
 originalApplicationReference:string|null;process:InboundProdatApplicationProcess}>
/** Observation selects the protected intake command only. It grants no guide,
 * legal role, operational profile, response or business authority. Field 223
 * covers every message whose installations lack a subtype, carry an unknown one
 * or differ; the database decides which of them can be answered. With one valid
 * subtype beside the faulty ones (NY.02) the original is ordinary instead. */
export function observeAssignedProdatHeaderNegativeField(raw:unknown):AssignedProdatHeaderNegativeField|null {
 return observeAssignedProdatHeaderNegative(raw)?.field??null
}
/** SV.02: fält 311 bär också originalets värde och den process som ger rätt kod.
 * Samma svar som gridex_ediel_header_negative_birth.classify_v1 ger för 311. */
export function observeAssignedProdatHeaderNegative(raw:unknown):AssignedProdatHeaderNegative|null {
 if(typeof raw!=='string'||Buffer.byteLength(raw,'utf8')>PRODAT_MAX_BYTES||!validateEdifactEnvelope(raw).syntaxOk)return null
 return observeSingleObject(raw)??(hasProdatSubtypeProblem(raw)&&!rejectedOriginalSubtype(raw)?{field:'223'}:null)
}
function observeSingleObject(raw:string):AssignedProdatHeaderNegative|null {
 try{
  const wire=tokenizeEdifact(raw),{segments,una}=wire
  const unb=segments.filter(row=>row.tag==='UNB'),unh=segments.filter(row=>row.tag==='UNH'),bgm=segments.filter(row=>row.tag==='BGM')
  if(unb.length!==1||unh.length!==1||bgm.length!==1||!prodatInboundUnhAccepted(segmentComposite(unh[0],2,una),edifactInterchangeIsoDate(segmentComposite(unb[0],4,una)[0])))return null
  const code=segmentComposite(bgm[0],1,una),app=segmentComposite(unb[0],7,una),document=segmentComposite(bgm[0],2,una)
  if(code.length!==1||app.length!==1||document.length!==1||!document[0]||document[0].length>35)return null
  const groups=prodatRegisterGroups(segments,una,code[0]||undefined)
  if(groups.problems.length||groups.groups.length!==1||!groups.groups[0].validRegisterChain
   ||groups.groups[0].registerPosition!==1||groups.groups[0].messageIndex!==0||!groups.groups[0].itemId
   ||segments.indexOf(bgm[0])>=segments.indexOf(groups.groups[0].segments[0]))return null
  const selectors=segments.filter(row=>row.tag==='CCI'&&segmentComposite(row,2,una)[0]?.trim().toUpperCase()==='Z13')
  const absent=[!code[0]?'202':null,!app[0]?'311':null,!selectors.length?'223':null].filter(Boolean)
  if(absent.length>1)return null
  const field=(absent[0]??'311') as AssignedProdatHeaderNegativeField
  if(field==='223')return code[0]==='Z04'&&app[0]==='23-DDQ-PRODAT'?{field}:null
  if(field==='202'&&app[0]!=='23-DDQ-PRODAT'||selectors.length!==1)return null
  const own=groups.groups[0].segments,index=own.indexOf(selectors[0]),cav=own[index+1]
  if(index<0||!cav||cav.tag!=='CAV'||segmentComposite(selectors[0],2,una).join(':')!=='Z13'
   ||own[index+2]?.tag==='CAV')return null
  const reason=segmentComposite(cav,1,una).join(':')
  if(field==='202')return reason==='Z25'?{field}:null
  const process=inboundProdatApplicationProcess(code[0],reason)
  if(!process||app[0]&&!isWrongInboundProdatApplicationReference(app[0],process.applicationReference))return null
  // Samma krav på originalets egen form som databasen ställer innan 311 besvaras.
  const lines=segments.filter(row=>row.tag==='LIN'),line=lines[0],identity=segmentComposite(line,3,una)
  const references=segments.slice(segments.indexOf(line)).filter(row=>row.tag==='RFF'&&segmentComposite(row,1,una)[0]==='LI')
   .map(row=>segmentComposite(row,1,una)[1]??'')
  if(lines.length!==1||segmentComposite(line,1,una).join(':')!=='1'||segmentComposite(line,2,una).join(':')!==''
   ||!/^[0-9]{18}$/.test(identity[0]??'')||!['9','89'].includes(identity[3]??'')
   ||segmentComposite(bgm[0],3,una)[0]!=='9'||segmentComposite(bgm[0],4,una)[0]!=='AB'
   ||references.length!==1||!references[0]||references[0].length>35)return null
  return {field:'311',originalApplicationReference:app[0]||null,process}
 }catch{return null}
}

/** SV.02: mottagaren har inte rollen, eller anvisningen för dagen saknas. Då skapas inget svar.
 * Originalet sparas på vanligt sätt och en handläggare får ärendet. */
export function assignedProdat311Unanswerable(raw:unknown,error:unknown):boolean{
 const message=typeof error==='object'&&error!==null&&'message' in error?String(error.message):''
 return ['assigned_prodat_negative_311_supplier_process_required','assigned_prodat_negative_original_guide_required'].includes(message)
  &&observeAssignedProdatHeaderNegativeField(raw)==='311'
}

/** SQL owns the actual retained assigned mail/parse, current actor, source UUID,
 * receipt clock and one-use negative birth. Caller fields cannot fill a missing
 * APP/reason/code or six-column operational profile. */
export async function createAssignedProdatHeaderNegativeSource(input:{companyId:string;environment:'test'|'production';actorUserId:string;
 inboundEmailMessageId:string;parseResultId:string;rawPayload:string}):Promise<string|null> {
 const companyId=input.companyId,actorUserId=input.actorUserId
 let principal:{environment:'test'|'production';mailId:string;parseId:string;raw:string}|null=null,captureError:unknown
 try{principal={environment:input.environment,mailId:input.inboundEmailMessageId,parseId:input.parseResultId,raw:input.rawPayload}}
 catch(error){captureError=error}
 await assertEdielTenantActor({companyId,actorUserId,permission:'communication.write'})
 if(!principal)throw captureError
 const {environment,mailId,parseId,raw}=principal,field=observeAssignedProdatHeaderNegativeField(raw)
 if(!field)return null
 if(!isEvidenceUuid(companyId)||!isEvidenceUuid(actorUserId)||!isEvidenceUuid(mailId)||!isEvidenceUuid(parseId)
  ||!['test','production'].includes(environment))throw Error('ediel_assigned_header_negative_scope_required')
 const hash=evidenceHash(raw)
 const rpc=supabaseService.rpc.bind(supabaseService) as unknown as (name:string,args:Record<string,unknown>)=>PromiseLike<{data:unknown;error:unknown}>
 const {data,error}=await rpc('ediel_create_assigned_prodat_header_negative_v1',{p_company_id:companyId,p_environment:environment,
  p_actor_user_id:actorUserId,p_inbound_email_message_id:mailId,p_parse_result_id:parseId,p_expected_raw_payload:raw,p_expected_payload_hash:hash})
 if(error)throw error
 if(!isEvidenceRecord(data)||data.version!==1||data.disposition!=='assigned_header_negative'||data.permanentNegative!==true
  ||data.authorizesBusinessEffect!==false||data.companyId!==companyId||data.environment!==environment||!isEvidenceUuid(data.sourceMessageId)
  ||data.sourcePayloadHash!==hash||data.inboundEmailMessageId!==mailId||data.parseResultId!==parseId||data.fieldCode!==field
  ||parseSourceReceiptInstant(data.sourceReceivedAt)===null)throw Error('ediel_assigned_header_negative_birth_required')
 return data.sourceMessageId
}
