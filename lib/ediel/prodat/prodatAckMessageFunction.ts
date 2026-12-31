import {observeAssignedProdatHeaderNegativeField} from '@/lib/inbound-mail/prodatAssignedHeaderRejectionIntake'
import {qualifiedReceivedProdatHeaderRejectionErrors} from './receivedProdatHeaderRejection'
import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {isolatedSequenceSource,prodatRegisterGroups,prodatRegisterMessageSegments,type ProdatRegisterGroup} from './prodatRegisterGroups'
import {isQualifiedProdatApplicationError,rejectsWholeProdat} from './prodatDiagnosticProjection'
import {prodatErrorOccurrence,validProdatWireDiagnostic} from './prodatFieldDiagnostic'
import {isListedProdatDocumentCode,prodatDocumentValue} from './prodatDocumentFields'
import {PRODAT_GREY_FIELDS} from './prodatGreyFields'
import {prodatHeaderFieldRejection} from './prodatHeaderDateRejection'
import {prodatEndUserWireSubtype} from '@/lib/ediel/rulebook/prodatEndUserPolicy'
import {prodatIdentityOmissionCases,isProdatIdentityOmissionScope} from './prodatIdentityOmissionScope'
import {hasProdatRejectedIdentityDiagnostic} from './prodatRejectedIdentityScope'
import type {ProdatAckObjectScope} from '@/lib/ediel/ack/sourceCorrelation'
import type {AperakEngineApplicationError,AperakEngineOutcome} from '@/lib/ediel/aperakEngine'

/** R5.22 (P26.A annex 4, P-17): LIN/314 must be 1, 2, 3, ... through the message. A skipped,
 * repeated, reversed or late starting number rejects the entire PRODAT. Requires both the original
 * physical defect and its source-qualified error; a caller-supplied field number alone grants
 * nothing. The answer and the inbound consumer use this same check. */
export function prodatSequenceRejection(params:{
 sourceWire:ReturnType<typeof tokenizeEdifact>|null;messageCode?:string|null
 errors?:readonly AperakEngineApplicationError[]|null
}):{defect:boolean;qualified:boolean}{
 const {sourceWire}=params
 if(!sourceWire)return {defect:false,qualified:false}
 const owner=prodatRegisterGroups(prodatRegisterMessageSegments(sourceWire.segments,sourceWire.una),sourceWire.una,params.messageCode)
 const problems=owner.problems.filter(problem=>problem.fieldNumber==='314'&&problem.reason==='global_sequence_must_increment_from_one')
 if(!problems.length)return {defect:false,qualified:false}
 const unh=sourceWire.segments.find(token=>token.tag==='UNH')
 const messageReference=unh?segmentComposite(unh,1,sourceWire.una)[0]||null:null
 return {defect:true,qualified:problems.every(problem=>params.errors?.some(error=>{
  const group=owner.groups.find(row=>row.lineIndex===problem.lineIndex),occurrence=error.prodatOccurrence
  return Boolean(group&&error.fieldCode==='314'&&
   validProdatWireDiagnostic(error.prodatFieldDiagnostic)&&error.prodatFieldDiagnostic.kind==='field'&&
   error.prodatFieldDiagnostic.fieldNumber==='314'&&isQualifiedProdatApplicationError(error)&&
   occurrence?.scope==='register'&&occurrence.lineIndex===group.lineIndex&&
   occurrence.lineNumber===group.lineNumber&&occurrence.registerPosition===group.registerPosition&&
   occurrence.objectId===group.itemId&&occurrence.identityAgency===group.identityAgency&&
   occurrence.messageReference===messageReference)
 }))}
}

/** 40/103 or 40/110 for the message itself. Every error of the answer then belongs to the header, so no installation is named. */
export function prodatWholeMessageRejection(params:{sourceWire:ReturnType<typeof tokenizeEdifact>|null;errors?:readonly AperakEngineApplicationError[]|null}):boolean{
 const {sourceWire,errors}=params
 if(!sourceWire||!errors?.some(error=>rejectsWholeProdat(error.prodatFieldDiagnostic)))return false
 const unh=sourceWire.segments.find(token=>token.tag==='UNH')
 const messageReference=unh?segmentComposite(unh,1,sourceWire.una)[0]||null:null
 return errors.every(error=>error.prodatOccurrence?.scope==='header'&&error.prodatOccurrence.messageReference===messageReference&&isQualifiedProdatApplicationError(error))
}

/** True when every installation lacks its own metering point (209) or case reference (226) and has a qualified error for it.
 * No line can then be matched with an earlier message, and the answer needs no such match. */
export function prodatUnidentifiedRejection(params:{
 sourceWire:ReturnType<typeof tokenizeEdifact>|null;messageCode?:string|null;errors?:readonly AperakEngineApplicationError[]|null
}):boolean{
 const {sourceWire,errors}=params
 if(!sourceWire||!errors?.length||!errors.every(isQualifiedProdatApplicationError))return false
 const {groups}=prodatRegisterGroups(prodatRegisterMessageSegments(sourceWire.segments,sourceWire.una),sourceWire.una,params.messageCode)
 const owners=groups.filter(group=>group.registerPosition===1)
 return owners.length>0&&owners.every(group=>{
  const references=group.segments.filter(token=>token.tag==='RFF'&&segmentComposite(token,1,sourceWire.una)[0]==='LI')
  const missing=[...(group.itemId?[]:['209']),...(references.some(token=>segmentComposite(token,1,sourceWire.una)[1]?.trim())?[]:['226'])]
  return missing.some(field=>errors.some(error=>error.fieldCode===field&&error.prodatOccurrence?.lineIndex===group.lineIndex))
 })
}

/** True when the metering point and case reference together belong to exactly one installation of
 * the original, as its first LIN states them. The answer guide and the database match an answer the
 * same way: on the case reference, or on the metering point when the original has none. */
export function identifiesOneProdatObject(groups:readonly ProdatRegisterGroup[],una:ReturnType<typeof tokenizeEdifact>['una'],
 objectId:string|null,lineItemReference:string|null):boolean{
 const matches=groups.filter(group=>group.registerPosition===1).map(group=>({objectId:group.itemId,
  references:group.segments.filter(segment=>segment.tag==='RFF'&&segmentComposite(segment,1,una)[0]==='LI').map(segment=>segmentComposite(segment,1,una)[1]||null)}))
  .filter(own=>lineItemReference!==null?own.references.includes(lineItemReference):own.objectId===objectId)
 return matches.length===1&&matches[0].objectId===objectId&&matches[0].references.length===(lineItemReference===null?0:1)
}

/** The existing source-owned P27/P34 selector and qualification, shared by
 * fresh rendering and operational preparation. No guide/clock/registry choice.
 * Protected existing originals must be read before invoking this fresh check. */
export function resolveProdatAckMessageFunction(params:{
 sourceWire:ReturnType<typeof tokenizeEdifact>|null;hasProdatWire:boolean
 messageCode?:string|null;outcome:AperakEngineOutcome
 applicationErrors?:readonly AperakEngineApplicationError[]|null
}):'27'|'34'{
 const {sourceWire,hasProdatWire}=params
  // R5.22, GR.01–GR.22: no caller, manual or automatic, may name a grey field in a rejection.
  if (hasProdatWire && params.applicationErrors?.some(error => ['41', '42'].includes(String(error.ercCode)) && PRODAT_GREY_FIELDS.has(String(error.fieldCode)))) {
    throw new Error('aperak_prodat_grey_field_rejection_forbidden')
  }
  // A negative response for a processed object's other field remains BGM 34.
  const sequence = prodatSequenceRejection({sourceWire, messageCode: params.messageCode, errors: params.applicationErrors})
  // P26.A §2.2 and §3.3: source-owned invalid 202 or missing/invalid 313/205/206 in the actual
  // header rejects the entire message. The inbound consumer uses this same
  // qualification before entering any case or business writer.
  const missing311=sourceWire&&observeAssignedProdatHeaderNegativeField(sourceWire.una.raw+sourceWire.segments.map(row=>row.raw).join(sourceWire.una.segmentTerminator)+sourceWire.una.segmentTerminator)==='311'
  const header311=Boolean(missing311&&params.outcome==='negative'&&qualifiedReceivedProdatHeaderRejectionErrors(
    sourceWire!.una.raw+sourceWire!.segments.map(row=>row.raw).join(sourceWire!.una.segmentTerminator)+sourceWire!.una.segmentTerminator,params.applicationErrors))
  if(missing311&&!header311)throw new Error('aperak_prodat_header_311_response_unqualified')
  const header202=hasProdatWire ? prodatHeaderFieldRejection({field:'202',sourceWire,errors:params.applicationErrors}) : null
  const header313=hasProdatWire ? prodatHeaderFieldRejection({field:'313',sourceWire,errors:params.applicationErrors}) : null
  const header205=hasProdatWire ? prodatHeaderFieldRejection({field:'205',sourceWire,errors:params.applicationErrors}) : null
  const header206=hasProdatWire ? prodatHeaderFieldRejection({field:'206',sourceWire,errors:params.applicationErrors}) : null
  if (header202 && (header202.defect || header202.hasHeaderError) &&
    (params.outcome !== 'negative' || !header202.qualified)) {
    throw new Error('aperak_prodat_header_202_response_unqualified')
  }
  if (header313 && (header313.defect || header313.hasHeaderError) &&
    (params.outcome !== 'negative' || !header313.qualified)) {
    throw new Error('aperak_prodat_header_313_response_unqualified')
  }
  if (header205 && (header205.defect || header205.hasHeaderError) &&
    (params.outcome !== 'negative' || !header205.qualified)) {
    throw new Error('aperak_prodat_header_205_response_unqualified')
  }
  if (header206 && (header206.defect || header206.hasHeaderError) &&
    (params.outcome !== 'negative' || !header206.qualified)) {
    throw new Error('aperak_prodat_header_206_response_unqualified')
  }
  // Without a known message name (202) no LIN rule of that message has been run, so no 314 error
  // can exist. The qualified 202 error above already rejects the whole message.
  const unknownMessage = Boolean(header202?.qualified && sourceWire && !isListedProdatDocumentCode(prodatDocumentValue('202',sourceWire.segments,sourceWire.una)))
  const whole = hasProdatWire && params.outcome === 'negative' && prodatWholeMessageRejection({sourceWire,errors:params.applicationErrors})
  if (sequence.defect && !unknownMessage && !whole && (params.outcome !== 'negative' || !sequence.qualified)) throw new Error('aperak_prodat_sequence_response_unqualified')
  return whole || sequence.defect || header311 || header202?.qualified || header313?.qualified || header205?.qualified || header206?.qualified ? '27' : '34'
}

// R44.3 Z14N excludes both 209 and 258. A positive object response may
// reference its unique LI, never a manufactured identity or inherited row.
function isolatedZ14NReference(group: ProdatRegisterGroup): boolean {
  const source = isolatedSequenceSource(group)
  if (!source) return false
  const {tokens, una} = source
  const headers = tokens.filter(token => token.tag === 'UNH')
  const messages = tokens.filter(token => token.tag === 'BGM')
  const lin = group.segments[0]
  if (headers.length !== 1 || messages.length !== 1 ||
      headers[0].index >= messages[0].index || messages[0].index >= lin.index ||
      segmentComposite(headers[0], 2, una)[0] !== 'PRODAT' ||
      segmentComposite(messages[0], 1, una)[0] !== 'Z14' ||
      segmentComposite(lin, 3, una).length !== 1) return false
  const references = group.segments.filter(token =>
    token.tag === 'RFF' && segmentComposite(token, 1, una)[0] === 'LI')
  if (references.length !== 1 || !segmentComposite(references[0], 1, una)[1]?.trim()) return false
  const li = segmentComposite(references[0], 1, una)[1]
  if (tokens.filter(token => token.tag === 'RFF' && segmentComposite(token, 1, una)[0] === 'LI' &&
      segmentComposite(token, 1, una)[1] === li).length !== 1) return false
  const reason = group.segments.findIndex(token =>
    token.tag === 'CCI' && segmentComposite(token, 2, una)[0] === 'Z13')
  return reason >= 0 && segmentComposite(group.segments[reason + 1], 1, una)[0] === 'Z96' &&
    prodatEndUserWireSubtype('Z14', group.segments, una) === 'N' &&
    prodatIdentityOmissionCases().some(entry => entry.messageCode === 'Z14' && entry.transactionReason === 'Z96')
}

/** Selected positive objects are named by their actual first LIN token index,
 * never by parsed cache/array ordinal or a later register's reference. */
export function selectProdatAckFirstRegisterGroups(groups:readonly ProdatRegisterGroup[],indices?:readonly number[],outcome:AperakEngineOutcome='positive'):ProdatRegisterGroup[]{
 const first=groups.filter(group=>group.registerPosition===1)
 if(indices===undefined)return first
 if(!indices.length||indices.some(index=>!Number.isInteger(index)||index<0)||new Set(indices).size!==indices.length)throw new Error('aperak_prodat_selected_scope_invalid')
 const selected=first.filter(group=>indices.includes(group.segments[0].index))
 if(selected.length!==indices.length||selected.some(group=>!group.validRegisterChain && (outcome !== 'positive' || !isolatedZ14NReference(group))))throw new Error('aperak_prodat_selected_scope_invalid')
 return selected
}

/** Physical first-register LI identities used by the same P34 renderer. A
 * diagnostic can select a subset only after its complete own tuple matches
 * this source. Rejected siblings cannot supply or suppress its own LI. */
export function prodatAckObjectScopes(params:{
 sourceWire:ReturnType<typeof tokenizeEdifact>;messageCode?:string|null
 outcome:AperakEngineOutcome;applicationErrors?:readonly AperakEngineApplicationError[]|null
 relatedTransactionReference?:string|null;prodatAcknowledgementLineIndices?:readonly number[]
}):ProdatAckObjectScope[]{
 const {sourceWire}=params
 const message=prodatRegisterMessageSegments(sourceWire.segments,sourceWire.una)
 const bgm=message.find(segment=>segment.tag==='BGM')
 const sourceCode=bgm?segmentComposite(bgm,1,sourceWire.una)[0]:''
 const owner=prodatRegisterGroups(message,sourceWire.una,params.messageCode)
 const first=owner.groups.filter(group=>group.registerPosition===1)
 const occurrences=first.map(group=>prodatErrorOccurrence({rawSegments:sourceWire.segments.map(token=>token.raw),una:sourceWire.una,code:params.messageCode},group.segments.map(token=>token.raw),'object',group.lineIndex))
 const all=occurrences.map(own=>own?.lineItemReference)
 const uniqueOwn=(ref:string|null|undefined)=>Boolean(ref&&all.filter(candidate=>candidate===ref).length===1)
 const scopeFor=(group:ProdatRegisterGroup):ProdatAckObjectScope=>({objectId:group.itemId,identityAgency:group.identityAgency,firstLineIndex:group.segments[0].index,lineItemReference:occurrences[first.indexOf(group)]?.lineItemReference??null})
 if(params.relatedTransactionReference){
  if(!uniqueOwn(params.relatedTransactionReference))throw new Error('aperak_prodat_requested_scope_unqualified')
  return [scopeFor(first[all.indexOf(params.relatedTransactionReference)])]
 }
 if(params.outcome==='negative'&&params.applicationErrors?.length){
  const scoped=params.applicationErrors.filter(error=>error.prodatOccurrence?.scope!=='header')
  if(!scoped.length)return []
  const references=scoped.map(error=>{
   // A complete mixed reply carries ERC 100 for each committed own sibling:
   // exactly its own first LIN by unique LI and object identity.
   if(error.ercCode==='100'&&!error.prodatOccurrence){
    const index=error.lineItemReference&&uniqueOwn(error.lineItemReference)?all.indexOf(error.lineItemReference):-1
    const own=index<0?undefined:first[index]
    if(!own||(own.itemId??null)!==(error.referenceNumber??null))throw new Error('aperak_prodat_requested_scope_unqualified')
    return scopeFor(own)
   }
   if(!isQualifiedProdatApplicationError(error))throw new Error('aperak_prodat_requested_scope_unqualified')
   const own=error.prodatOccurrence!
   const actual=prodatErrorOccurrence({rawSegments:sourceWire.segments.map(token=>token.raw),una:sourceWire.una,code:params.messageCode},[],own.scope,own.lineIndex??undefined)
   if(!actual||!(['scope','messageReference','lineIndex','lineNumber','registerPosition','objectId','identityAgency','lineItemReference'] as const).every(key=>own[key]===actual[key])
    )throw new Error('aperak_prodat_requested_scope_unqualified')
   const group=owner.groups.find(group=>group.lineIndex===actual.lineIndex)
   const firstGroup=group?.validRegisterChain&&group.firstLineIndex!==null?owner.groups.find(candidate=>candidate.lineIndex===group.firstLineIndex):group
   // Field209's sole matrix/subtype owner may permit an absent identity.
   // Such a negative scope is still its actual first LIN and unique own LI;
   // two absent identities never become one global null object or fake Z07.
   // Required invalid Z05 identities need their separate typed209 rejection.
   const qualifiedIdentity=firstGroup&&(firstGroup.itemId
    ?first.filter(candidate=>candidate.itemId===firstGroup.itemId&&candidate.identityAgency===firstGroup.identityAgency).length===1
    :(isProdatIdentityOmissionScope(sourceCode,firstGroup,sourceWire.una)
      // Its other errors are named through the same own reference when the missing installation itself is rejected.
      || params.applicationErrors!.some(candidate=>candidate.prodatOccurrence?.lineIndex===firstGroup.lineIndex&&hasProdatRejectedIdentityDiagnostic({code: sourceCode, group: firstGroup,
        rawSegments: sourceWire.segments.map(token=>token.raw), una: sourceWire.una}, candidate.prodatFieldDiagnostic)))&&uniqueOwn(actual.lineItemReference))
   if(!firstGroup||firstGroup.registerPosition!==1||!qualifiedIdentity
    ||(actual.lineItemReference?!uniqueOwn(actual.lineItemReference):actual.ownReferences?.lineItemReference.kind!=='absent'))throw new Error('aperak_prodat_requested_scope_unqualified')
   return scopeFor(firstGroup)
  })
  return references.filter((scope,index)=>references.findIndex(own=>own.firstLineIndex===scope.firstLineIndex)===index)
 }
 const selected=selectProdatAckFirstRegisterGroups(owner.groups,params.prodatAcknowledgementLineIndices,params.outcome)
 const references=selected.map(group=>all[first.indexOf(group)])
 if(!references.length||references.some(ref=>!uniqueOwn(ref)))throw new Error('aperak_prodat_own_line_reference_required')
 return selected.map(scopeFor)
}

/** The errors whose own installation an answer can name. Everything is returned as it is when all of them can, when an error
 * belongs to the header or to the LIN sequence of the whole message (314), or when none can. An installation keeps all its errors or none: half an answer is not an answer. */
export function nameableProdatErrors<T extends AperakEngineApplicationError>(source:{raw_payload?:string|null;message_code?:string|null},errors:readonly T[]|null|undefined):readonly T[]|null|undefined{
 const sourceWire=source.raw_payload?tokenizeEdifact(source.raw_payload):null,unh=sourceWire?.segments.find(token=>token.tag==='UNH')
 if(!sourceWire||!unh||segmentComposite(unh,2,sourceWire.una)[0]!=='PRODAT'||!errors?.length||errors.some(error=>error.prodatOccurrence?.scope==='header')
  ||prodatSequenceRejection({sourceWire,messageCode:source.message_code,errors}).defect)return errors
 const nameable=(applicationErrors:readonly T[])=>{try{return prodatAckObjectScopes({sourceWire,messageCode:source.message_code,outcome:'negative',applicationErrors}).length>0}catch{return false}}
 if(nameable(errors))return errors
 const line=(error:T)=>error.prodatOccurrence?.lineIndex??null,rows=Map.groupBy(errors,line)
 const named=[...rows.values()].filter(own=>nameable(own)).flat()
 return named.length?errors.filter(error=>named.includes(error)):errors
}

/** The installations of the original, as LIN positions, that an answer for the given first lines leaves open. */
export function otherProdatObjectLineIndices(sourceWire:ReturnType<typeof tokenizeEdifact>,messageCode:string|null|undefined,answeredFirstLineIndices:readonly (number|null)[]):number[]{
 return prodatRegisterGroups(prodatRegisterMessageSegments(sourceWire.segments,sourceWire.una),sourceWire.una,messageCode).groups
  .filter(group=>group.registerPosition===1&&!answeredFirstLineIndices.includes(group.segments[0].index)).map(group=>group.lineIndex)
}

/** Compatibility reference projection. Missing original LI remains an explicit
 * source object tuple in prodatAckObjectScopes; it is never an invented alias. */
export function prodatAckObjectReferences(params:Parameters<typeof prodatAckObjectScopes>[0]):string[]{
 return prodatAckObjectScopes(params).flatMap(scope=>scope.lineItemReference?[scope.lineItemReference]:[])
}
