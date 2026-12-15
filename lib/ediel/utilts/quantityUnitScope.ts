import {segmentComposite,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import type {EdifactServiceStringAdvice} from '@/lib/ediel/core/una'
import type {CanonicalUtiltsObservation,CanonicalUtiltsQuantity,CanonicalUtiltsTransaction} from './canonicalObservationScope'
import {canonicalUtiltsTransactions,inUtiltsHeaderSlot,isUtiltsE5SE5A} from './canonicalObservationScope'
import {selectUtiltsFieldRules,type UtiltsFieldMatrixPolicy} from './fieldMatrixProjection'
import type {UtiltsValidationIssue} from '@/lib/ediel/utiltsEngine.part-1'
import {getUtiltsFieldRequirement} from '@/lib/ediel/utilts/utiltsFaltPlacering'

/** U p36 standard energy units; p85 excludes SG5/MEA in E30. Never infer
 * reading/power units, unsupported resolutions or a bilateral exception. */
export function utiltsE30StandardEnergyUnit(transaction:CanonicalUtiltsTransaction,quantity:CanonicalUtiltsQuantity,una:EdifactServiceStringAdvice):'KWH' | null {
  const stop=transaction.observations[0]?.segmentIndex ?? Number.POSITIVE_INFINITY
  const header=transaction.segments.filter(segment=>segment.index<stop)
  if(quantity.qualifier!=='136' || quantity.components[2] || header.some(segment=>segment.tag==='MEA')) return null
  const resolutions=header.filter(segment=>segment.tag==='DTM' && segmentComposite(segment,1,una)[0]==='354')
  if(resolutions.length!==1) return null
  const [,value,format]=segmentComposite(resolutions[0],1,una)
  return (value==='15' && format==='806') || (value==='1' && ['801','802'].includes(format)) ? 'KWH' : null
}

export function utiltsMissingQuantityHasOwnQuality(observation:CanonicalUtiltsObservation,quantity:CanonicalUtiltsQuantity,una:EdifactServiceStringAdvice):boolean {
  const next=observation.quantities.find(candidate=>candidate.segmentIndex>quantity.segmentIndex)?.segmentIndex ?? Number.POSITIVE_INFINITY
  return observation.segments.some(segment=>segment.index>quantity.segmentIndex && segment.index<next && segment.tag==='STS'
    && segmentComposite(segment,1,una)[0]==='8' && segmentComposite(segment,2,una)[0]==='46')
}

/** U field264: SG5/MEA+AAZ applies to the entire own IDE, before SG8/SEQ.
 * A supplied local unit may not quietly override it or borrow a sibling unit. */
export function utiltsPhysicalQuantityUnit(transaction:CanonicalUtiltsTransaction,observation:CanonicalUtiltsObservation | null,quantity:CanonicalUtiltsQuantity,una:EdifactServiceStringAdvice):string | null {
  const stop=transaction.observations[0]?.segmentIndex ?? Number.POSITIVE_INFINITY
  const header=transaction.segments.filter(segment=>segment.tag==='MEA' && segment.index<stop)
  if(header.length!==1 || segmentComposite(header[0],1,una)[0]!=='AAZ') return null
  const unit=segmentComposite(header[0],3,una)[0]
  if(!unit || unit!==unit.trim()) return null
  // U p95 marks QTY/C186/6411 N, even if its supplied unit matches SG5.
  if(quantity.components[2]) return null
  const local=observation?.segments.filter(segment=>segment.tag==='MEA') ?? []
  if(local.some(segment=>segmentComposite(segment,1,una)[0]!=='AAZ' || segmentComposite(segment,3,una)[0]!==unit)) return null
  return unit
}

const UTILTS_POWER_UNITS=new Set(['KWT','MAW'])

type UnitProduct = typeof import('./registerKontroll').s05UnitProduct

// U 53, 57, 85 and TSP20260928 rows 2 and 58 (process C, product N, exception AR).
// A price per energy unit needs its own SG5/MEA even alongside an amount.
// The S05 catalogue exception does not qualify other S01 products.
function qualifiedS05Product(tx:CanonicalUtiltsTransaction,una:EdifactServiceStringAdvice,product:UnitProduct,application:string) {
  if(tx.identityQualifier!=='24' || !tx.transactionId?.trim()) return null
  const lines=tx.segments.filter(s=>s.tag==='LIN')
  const products=tx.segments.filter(s=>s.tag==='PIA')
  if(lines.length!==1 || products.length!==1 || !inUtiltsHeaderSlot(tx,lines[0]) || !inUtiltsHeaderSlot(tx,products[0])) return null
  const [id,,,agency]=segmentComposite(lines[0],3,una)
  if(id!=='8716867000030' || agency!=='9') return null
  const code=product(tx,una)
  if(code==='5031' && (application==='23-DDQ-S05-S' || application==='23-DDQ-S05-A06')) return code
  if(code==='M346Q' && (application==='23-DDQ-S05-S' || application==='23-DDQ-S05-A05')) return code
  return null
}

export function utiltsQuantityUnitGuideIssues(
  raw:string,policy?:UtiltsFieldMatrixPolicy & {applicationReference?:string|null},s05UnitProduct?:UnitProduct,
  ruleCodes?:typeof import('./registerKontroll').utiltsRegelKoder,
):UtiltsValidationIssue[] {
  const wire=tokenizeEdifact(raw),start=wire.segments.findIndex(segment=>segment.tag==='UNH')
  if(start<0) return []
  const bgm=wire.segments.find(segment=>segment.tag==='BGM')
  const code=segmentComposite(bgm,1,wire.una)[0]
  const unitRequirement=getUtiltsFieldRequirement(code,'264','unit')
  const s05Application=code==='S05' && policy?.code===code && policy.direction==='inbound'
    && policy.applicationReference && s05UnitProduct
    && segmentComposite(wire.segments.find(s=>s.tag==='UNB'),7,wire.una)[0]===policy.applicationReference
    && isUtiltsE5SE5A(wire.segments[start],wire.una)
    && selectUtiltsFieldRules(policy).some(row=>row.fieldNo==='264' && row.requirement==='D')
    ? policy.applicationReference : null
  const allowedUnits=s05Application && policy && ruleCodes
    ? ruleCodes('UTILTS-MOTT-264-KOD',policy.referenceDate+'T12:00:00Z') : []
  // U pp.97,121,128. In SG11 C601/9015 is 8. SG5/STS+7 is a separate field.
  const checkEnergyQuality = code === 'E66' && policy?.code === code && policy.direction === 'inbound'
    && selectUtiltsFieldRules(policy).some(row=>row.fieldNo==='520')
  const issues:UtiltsValidationIssue[]=[]
  for(const transaction of canonicalUtiltsTransactions(wire.segments.slice(start),wire.una,0)) {
    const stop=transaction.observations[0]?.segmentIndex ?? Number.POSITIVE_INFINITY
    const headerMea=transaction.segments.filter(segment=>segment.tag==='MEA' && segment.index<stop),hasHeader=headerMea.length>0
    const product=s05Application && s05UnitProduct
      ? qualifiedS05Product(transaction,wire.una,s05UnitProduct,s05Application) : null
    const required=unitRequirement==='R' || (unitRequirement==='D' && (
      transaction.observations.some(observation=>observation.quantities.length>0)
      || (product==='5031' && transaction.observations.some(o=>o.segments.some(s=>s.tag==='PRI')))))
    const report=(issueCode:string,field:string,description:string,missing=false,occurrence?:UtiltsValidationIssue['aperakInvalidOccurrence'])=>issues.push({severity:'error',kind:'application',code:issueCode,title:'Felaktig kvantitetsscope',description,
      ...(occurrence ? {aperakInvalidOccurrence:occurrence} : {}),
      aperakErcCode:missing ? '41' : '42',aperakFieldCode:field,aperakText:missing ? 'MANDATORY FIELD MISSING' : 'INCORRECT DATA',referenceQualifier:transaction.transactionId ? 'ACW' : null,referenceNumber:transaction.transactionId,lineItemReference:transaction.transactionId})
    // U field521 (SG11 QTY+42, maximum demand) is power in kW. Its own IDE's
    // field264 must declare a power unit; a kW value must never be stored
    // under an energy (or other) transaction unit such as KWH.
    const declaredUnit=headerMea.length===1 && segmentComposite(headerMea[0],1,wire.una)[0]==='AAZ' ? segmentComposite(headerMea[0],3,wire.una)[0] : null
    const power=transaction.observations.flatMap(observation=>observation.quantities).find(quantity=>quantity.qualifier==='42')
    if(power && declaredUnit && !UTILTS_POWER_UNITS.has(declaredUnit)) report('UTILTS_POWER_QUANTITY_UNIT_INVALID','264','Effekt (QTY+42, fält521) anges i kW och kräver egen transaktion med effektenhet i SG5/MEA; den får inte lagras under energienheten.',false,{segmentIndex:headerMea[0].index,elementIndex:3,componentIndex:0})
    for(const observation of transaction.observations) for(const quantity of observation.quantities) {
      // U 25-A-5 p97 §3.9: SG11 carries `STS Status 1 D` (Swedish max one
      // repetition). A second STS+8 quality (field520), identical or not, is wrong
      // content; other STS categories are owned by their own field checks.
      const next=observation.quantities.find(candidate=>candidate.segmentIndex>quantity.segmentIndex)?.segmentIndex ?? Number.POSITIVE_INFINITY
      const energyQuality = checkEnergyQuality && quantity.qualifier === '136'
      const statuses=observation.segments.filter(segment=>segment.tag==='STS' && segment.index>quantity.segmentIndex && segment.index<next
        && (energyQuality || segmentComposite(segment,1,wire.una)[0]==='8'))
      if(statuses.length>1) report('UTILTS_QUANTITY_STATUS_REPEATED','520','SG11/QTY får ha högst en STS enligt svenska segmentregler (U s97 §3.9).',false,{segmentIndex:statuses[1].index,elementIndex:1,componentIndex:0})
      if(quantity.components[2]) report('UTILTS_QUANTITY_UNIT_NOT_USED','QTY/C186/6411','QTY/C186/6411 används inte enligt U s95; enheten får inte välja eller ändra transaktionens mått.',false,{segmentIndex:quantity.segmentIndex,elementIndex:1,componentIndex:2})
      if(energyQuality && statuses.length===1) {
        const [quality] = statuses
        const category = segmentComposite(quality,1,wire.una)[0]
        const value = segmentComposite(quality,2,wire.una)[0]
        if (category !== '8' || !['21','46','56','113','125'].includes(value)) {
          const elementIndex = category !== '8' ? 1 : 2
          const missing = elementIndex === 1 ? !category : !value
          report('UTILTS_QUANTITY_QUALITY_INVALID','520','SG11/STS kräver kod 8 och giltig kvantitetskvalitet enligt U s128.',missing,
            missing ? undefined : {segmentIndex:quality.index,elementIndex,componentIndex:0})
          continue
        }
      }
      if(quantity.value==='NULL' && (quantity.qualifier==='136' || (quantity.qualifier==='135' && code==='S02') || (quantity.qualifier==='220' && code==='E30')) && !utiltsMissingQuantityHasOwnQuality(observation,quantity,wire.una)) {
        report('UTILTS_MISSING_QUANTITY_QUALITY_REQUIRED','520','Saknad energi eller E30-mätarställning med NULL kräver egen efterföljande STS+8+46 enligt U s95.',true)
      }
    }
    if(code==='E30' && hasHeader) {report('UTILTS_E30_UNIT_NOT_USED','264','SG5/MEA används inte i E30 enligt U s85.');continue}
    const unit=headerMea.length===1 ? segmentComposite(headerMea[0],3,wire.una)[0] : null
    const localMismatch=transaction.observations.flatMap(observation=>observation.segments).find(segment=>segment.tag==='MEA' && (segmentComposite(segment,1,wire.una)[0]!=='AAZ' || segmentComposite(segment,3,wire.una)[0]!==unit))
    const invalid=headerMea.length!==1 || segmentComposite(headerMea[0],1,wire.una)[0]!=='AAZ' || !unit || Boolean(localMismatch)
    // U p126, 6411. Do not turn the discrepancy for CEL/SEC on p85
    // into an external rejection. E73 is a separate master-data comparison.
    if(product && unit && !invalid && !power && inUtiltsHeaderSlot(transaction,headerMea[0])
      && allowedUnits.length && !allowedUnits.includes(unit) && unit!=='CEL' && unit!=='SEC') {
      report('UTILTS_QUANTITY_UNIT_SCOPE_INVALID','264','Enheten i egen SG5/MEA finns inte i kodlistan för fält 264.',
        false,{segmentIndex:headerMea[0].index,elementIndex:3,componentIndex:0})
    }
    if(!required && !hasHeader) continue
    const missing=!hasHeader || !unit || !segmentComposite(headerMea[0],1,wire.una)[0]
    if(!hasHeader || invalid) issues.push({severity:'error',kind:'application',code:missing ? 'UTILTS_TRANSACTION_UNIT_SCOPE_MISSING' : 'UTILTS_QUANTITY_UNIT_SCOPE_INVALID',
      title:'Felaktig enhetsscope',description:'Enheten i fält264 ska komma från egen SG5/MEA före SEQ och gälla hela transaktionen.',
      aperakErcCode:missing ? '41' : '42',aperakFieldCode:'264',aperakText:missing ? 'MANDATORY FIELD MISSING' : 'INCORRECT DATA',
      ...(localMismatch || headerMea[0] ? {aperakInvalidOccurrence:{segmentIndex:(localMismatch ?? headerMea[0]).index,elementIndex:segmentComposite(localMismatch ?? headerMea[0],1,wire.una)[0]!=='AAZ' ? 1 : 3,componentIndex:0}} : {}),
      referenceQualifier:transaction.transactionId ? 'ACW' : null,referenceNumber:transaction.transactionId,lineItemReference:transaction.transactionId})
  }
  return issues
}
