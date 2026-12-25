import {edifactInterchangeIsoDate,prodatInboundUnhAccepted} from '@/lib/ediel/rulebook/versionSelector'
import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {validateEdifactEnvelope} from '@/lib/ediel/core/edifactValidation'
import {prodatCharacteristicValues} from '@/lib/ediel/prodat/prodatCharacteristicFields'
import {findProdatSubtypeRule,PRODAT_SUBTYPE_RULES} from '@/lib/ediel/rulebook/prodatSubtypeRegistry'
import {PRODAT_CANONICAL_PROFILES} from '@/lib/ediel/rulebook/prodatRulebook'

/** Field 223: true when an installation lacks a subtype, has one the message code does not allow or has several, or when
 * the installations differ. Such a message has no single rule profile. It only selects how the original is stored and
 * read; the database makes the same choice from the original (classify_subtypes_v1) and decides what can be answered. */
export function hasProdatSubtypeProblem(raw:unknown):boolean{
 if(typeof raw!=='string'||!raw.includes('PRODAT')||!validateEdifactEnvelope(raw).syntaxOk)return false
 try{
  const {segments,una}=tokenizeEdifact(raw),one=(tag:string)=>{const own=segments.filter(row=>row.tag===tag);return own.length===1?own[0]:null}
  const unh=one('UNH'),bgm=one('BGM'),unb=one('UNB')
  if(!unb||!unh||!bgm||!prodatInboundUnhAccepted(segmentComposite(unh,2,una),edifactInterchangeIsoDate(segmentComposite(unb,4,una)[0])))return false
  const code=segmentComposite(bgm,1,una)[0]
  if(!PRODAT_CANONICAL_PROFILES.some(profile=>profile.direction==='portal_to_actor'&&profile.messageCode===code)
   ||!PRODAT_SUBTYPE_RULES.some(rule=>rule.allowedMessageCodes.some(allowed=>allowed===code)))return false
  const seen=new Set<string>(),installations:string[][]=[]
  let own:string[]|null=null
  for(const [index,row] of segments.entries()){
   if(row.tag==='UNT')break
   if(row.tag==='LIN'){
    const id=segmentComposite(row,3,una),key=id[0]?JSON.stringify([id[0],id[3]??null]):null
    if(key!==null&&seen.has(key)){own=null;continue}
    if(key!==null)seen.add(key)
    own=[];installations.push(own)
   }else if(own&&row.tag==='CCI'&&segmentComposite(row,2,una)[0]?.trim().toUpperCase()==='Z13'){
    let next=index+1
    if(segments[next]?.tag!=='CAV')own.push('')
    for(;segments[next]?.tag==='CAV';next++)own.push(segmentComposite(segments[next],1,una)[0]??'')
   }
  }
  const known=(value:string)=>{const rule=findProdatSubtypeRule(value,code as Parameters<typeof findProdatSubtypeRule>[1])
   return rule?.transactionReasonCode===value&&rule.allowedMessageCodes.some(allowed=>allowed===code)}
  return installations.length>0&&(installations.some(values=>values.length!==1||!known(values[0]))||new Set(installations.map(([value])=>value)).size>1)
 }catch{return false}
}

/** The subtype (223) that selects the rules of the message: the first readable one, unless it is unknown for the code and
 * exactly one valid subtype stands beside it. The unknown one is then rejected on its own installation (NY.02). */
export function prodatMessageSubtype(segments:Parameters<typeof prodatCharacteristicValues>[1],una:Parameters<typeof prodatCharacteristicValues>[2],code:string|null):string|null{
 const values=[...new Set(prodatCharacteristicValues('223',segments,una).map(value=>value.toUpperCase()))]
 const known=values.length>1?values.filter(value=>findProdatSubtypeRule(value,code as Parameters<typeof findProdatSubtypeRule>[1])?.allowedMessageCodes.some(allowed=>allowed===code)):[]
 return (known.length===1?known[0]:values[0])??null
}
