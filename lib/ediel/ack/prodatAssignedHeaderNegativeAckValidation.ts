import {commonHeaderOriginalSource,commonHeaderRejectionField,commonHeaderRejectionFields,commonHeaderReplyApplicationReference,prodatCommonHeaderRejectionQualification,
 type ProdatCommonHeaderRejectionEvidence} from './prodatCommonHeaderRejectionAuthority'
import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {validateEdifactEnvelope} from '@/lib/ediel/core/edifactValidation'
import {stockholmBusinessDate} from '@/lib/ediel/core/executionContext'
import {resolveCanonicalEdielPolicy} from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import {frozenEdielGuideMatchesRegistered} from '@/lib/ediel/rulebook/guideRegistry'
import {validateCanonicalAckGuide} from '@/lib/ediel/rulebook/ackGuidePolicy'
import {prodatRegisterGroups} from '@/lib/ediel/prodat/prodatRegisterGroups'
import type {RulebookValidationInput,RulebookValidationResult} from '@/lib/ediel/rulebook/validator'

/** Extension for independently source-owned negative 311/223 and wrong recipient 208 (SV.11) only. The legacy
 * field202 validator keeps its existing guide and scope checks unchanged. */
export function qualifyAssignedProdatHeaderNegativeAck(input:RulebookValidationInput,result:RulebookValidationResult,
 supplied:ProdatCommonHeaderRejectionEvidence|null):RulebookValidationResult|null{
 const field=supplied?commonHeaderRejectionField(supplied):null
 if(!field||field.fieldCode==='202')return null
 const unavailable=()=>({...result,ok:false,blocking:true,rulePackSnapshot:null,issues:[...result.issues,{
  severity:'error' as const,blocking:true,code:'CANONICAL_COMMON_HEADER_NEGATIVE_SCOPE_INVALID',title:'Negativ nationell originalomfattning avviker',
  description:'Negativ 311/223/208 kräver sitt privata faktiska original, frysta P-anvisning och exakta fysiska fel.'}]})
 const evidence=supplied?prodatCommonHeaderRejectionQualification({evidence:supplied,companyId:input.companyId??'',environment:supplied.environment}):null
 if(!evidence||input.environment!==evidence.environment||input.direction!=='outbound'||input.mode!=='send'||result.family!=='APERAK'
  ||!input.rawPayload||!result.parsed||(field.fieldCode==='208'?evidence.basis!=='legal_receiver_unknown':field.fieldCode!=='311'&&field.fieldCode!=='223'&&field.ercCode!=='41'))return unavailable()
 const source=commonHeaderOriginalSource(evidence)
 if(!source?.raw_payload||source.company_id!==(field.fieldCode==='208'?null:evidence.companyId))return unavailable()
 const referenceDate=stockholmBusinessDate(new Date(evidence.sourceReceivedAt))
 const template=resolveCanonicalEdielPolicy({family:'APERAK',messageCode:'APERAK',direction:'outbound',
  referenceDate,associationAssignedCode:evidence.guide.associationAssignedCode,
  applicationReference:commonHeaderReplyApplicationReference(evidence),mode:'parse'})
 if(!frozenEdielGuideMatchesRegistered({...template.guide,family:'PRODAT'},evidence.guide,referenceDate))return unavailable()
 const policy=Object.freeze({...template,guide:evidence.guide}),wire=tokenizeEdifact(input.rawPayload)
 const all=(tag:string)=>wire.segments.filter(row=>row.tag===tag),errors=all('ERC'),texts=all('FTX'),bgms=all('BGM')
 const same=(a:readonly string[],b:readonly string[])=>JSON.stringify(a)===JSON.stringify(b)
 const fields=commonHeaderRejectionFields(evidence)
 let exact=fields.length>0&&errors.length===fields.length&&texts.length===fields.length&&bgms.length===1&&segmentComposite(bgms[0],3,wire.una)[0]===(field.fieldCode==='223'?'34':'27')
  &&fields.every((own,index)=>same(segmentComposite(errors[index],1,wire.una),[own.ercCode,'','260'])&&same(segmentComposite(texts[index],3,wire.una),[own.fieldCode,'','260'])
   &&same(segmentComposite(texts[index],4,wire.una),[own.text]))
 if(field.fieldCode==='223'){
  const original=tokenizeEdifact(source.raw_payload),groups=prodatRegisterGroups(original.segments,original.una).groups.filter(group=>group.registerPosition===1)
  const refs=(tokens:typeof original.segments,una:typeof original.una,qualifier:string)=>
   tokens.filter(row=>row.tag==='RFF'&&segmentComposite(row,1,una)[0]===qualifier).map(row=>segmentComposite(row,1,una))
  // Each error group ends where the next one starts and names one installation of the original.
  exact=exact&&fields.every((field,index)=>{
   const group=wire.segments.slice(wire.segments.indexOf(errors[index]),index+1<errors.length?wire.segments.indexOf(errors[index+1]):undefined)
   const li=refs(group,wire.una,'LI'),z07=refs(group,wire.una,'Z07'),own=groups.filter(row=>row.itemId&&same(z07[0]??[],['Z07',row.itemId]))
   const actualLi=own.length===1&&own[0].validRegisterChain?refs(own[0].segments,original.una,'LI'):[]
   return group.includes(texts[index])&&li.length===1&&z07.length===1&&actualLi.length===1&&actualLi[0].length===2&&Boolean(actualLi[0][1])&&same(li[0],actualLi[0])
    &&(!field.ownOccurrence||field.ownOccurrence.lineItemReference===li[0][1]&&field.ownOccurrence.objectId===z07[0][1])
  })
 }
 if(!exact)return unavailable()
 const syntax=validateEdifactEnvelope(input.rawPayload).issues.map(entry=>({severity:entry.severity,blocking:entry.severity==='error',
  code:entry.code,title:'EDIFACT-kuvert',description:entry.message}))
 const guide=validateCanonicalAckGuide({policy,rawPayload:input.rawPayload,rawSegments:result.parsed.rawSegments,una:result.parsed.una,
  sourceRawPayload:source.raw_payload,commonHeaderOriginal:evidence})
 const issues=[...result.issues,...syntax,...guide],blocking=issues.some(entry=>entry.blocking||entry.severity==='error')
 return {...result,ok:!blocking,blocking,issues,canonicalPolicy:policy,fieldRuleSource:'common_header_source',rulePackSnapshot:null,
  prodatCommonHeaderRejectionEvidence:evidence}
}
