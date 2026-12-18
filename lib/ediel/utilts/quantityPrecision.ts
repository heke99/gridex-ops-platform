import {segmentElementCount,segmentComposite,segmentUntrimmedRaw,tokenizeEdifact,type EdifactTokenizedSegment} from '@/lib/ediel/core/edifactTokenizer'
import type {EdifactServiceStringAdvice} from '@/lib/ediel/core/una'
import type {UtiltsValidationIssue} from '@/lib/ediel/utiltsEngine.part-1'
import {type CanonicalUtiltsTransaction, canonicalUtiltsTransactions, isUtiltsE5SE5A, inUtiltsHeaderSlot, utiltsHeaderDtm} from './canonicalObservationScope'
import {utiltsE30StandardEnergyUnit,utiltsPhysicalQuantityUnit} from './quantityUnitScope'
import {utiltsMonetaryCodeGuideViolations} from './monetaryCodeGuide'
import { isStaticUtiltsApplicationReferenceAllowed } from '@/lib/ediel/rulebook/utiltsApplicationReference'
import { selectUtiltsFieldRules, type UtiltsFieldMatrixPolicy } from './fieldMatrixProjection'

type DecimalPolicy = UtiltsFieldMatrixPolicy & { applicationReference?: string | null }
export const MISSING_PEAK_REVIEW = 'UTILTS_MISSING_PEAK_REVIEW'

/** U 25.A-5 p.127 permits literal NULL. Pages 60 and 97 do not
 * establish its quality for a peak. Keep it out of automatic decisions. */
export function missingPeakReviews(segments:readonly EdifactTokenizedSegment[], una:EdifactServiceStringAdvice, policy?:DecimalPolicy) {
  const reviews = new Map<number,string>()
  if (policy?.direction !== 'inbound' || policy.code !== 'E66' || !policy.applicationReference ||
      !segments.some(s => s.tag === 'QTY' && s.raw.includes('NULL'))) return reviews
  const headers = segments.filter(s => s.tag === 'UNH')
  const envelopes = segments.filter(s => s.tag === 'UNB')
  const bodies = segments.filter(s => s.tag === 'BGM')
  if (headers.length !== 1 || envelopes.length !== 1 || bodies.length !== 1 ||
      !isUtiltsE5SE5A(headers[0],una) || segmentComposite(bodies[0],1,una)[0] !== 'E66' ||
      segmentComposite(envelopes[0],7,una)[0] !== policy.applicationReference ||
      !isStaticUtiltsApplicationReferenceAllowed({ messageCode: 'E66', applicationReference: policy.applicationReference }) ||
      !selectUtiltsFieldRules(policy).some(row => row.fieldNo === '521' && row.requirement === 'D')) return reviews
  const txs = canonicalUtiltsTransactions(segments.slice(segments.indexOf(headers[0])),una,0)
  const counts = new Map<string,number>()
  for (const {transactionId: id} of txs) if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  for (const tx of txs) {
    if (!tx.transactionId || counts.get(tx.transactionId) !== 1 || tx.identityQualifier !== '24') continue
    const quantities = tx.observations.flatMap(obs => obs.quantities)
    if (!quantities.some(q => q.qualifier === '42' && q.value === 'NULL') ||
        quantities.length !== tx.segments.filter(segment => segment.tag === 'QTY').length ||
        !quantities.every(q => q.qualifier === '136' ||
          (q.qualifier === '42' && q.components.length === 2 && segmentElementCount(q,una) === 1))) continue
    reviews.set(tx.transactionIndex,tx.transactionId)
  }
  return reviews
}

export type UtiltsDecimalGuideViolation={code:string;field:string;description:string;transactionId:string|null;missing:boolean;occurrence:{segmentIndex:number;elementIndex:number;componentIndex:number}}
function decimals(value:string,una:EdifactServiceStringAdvice):number|null {
  const mark=una.decimalMark
  if(!['.',','].includes(mark) || !new RegExp(`^-?[0-9]+(?:\\${mark}[0-9]+)?$`).test(value)) return null
  return value.includes(mark) ? value.length-value.indexOf(mark)-1 : 0
}

// U §3.6.4 and D3. Inspect the literal scale before normalization.
// Follow the existing functional check for 1:805. Individual 60:806
// energy, meter-specific high resolution and peak power have no such cap.
// Local hold only. The runtime owns guide eligibility and any response.
export function e66PrecisionHolds(tx: CanonicalUtiltsTransaction, una: EdifactServiceStringAdvice) {
  const held = new Map<number, 'excess_scale' | 'meter_review'>()
  const resolution = utiltsHeaderDtm(tx, '354', una)
  const monthly = resolution?.value === '1' && resolution.format === '802'
  const annual = resolution?.value === '1' && resolution.format === '801'
  const short = (resolution?.value === '15' && resolution.format === '806')
    || (resolution?.value === '1' && resolution.format === '805')
  if (!monthly && !annual && !short) return held
  const stop = tx.observations[0]?.segmentIndex ?? Infinity
  const units = tx.segments.filter(segment => segment.tag === 'MEA' && segment.index < stop)
  const kwh = units.length === 1 && inUtiltsHeaderSlot(tx, units[0]) &&
    segmentComposite(units[0], 1, una)[0] === 'AAZ' && segmentComposite(units[0], 3, una)[0] === 'KWH'
  for (const obs of tx.observations) {
    for (const qty of obs.quantities) {
      if (!qty.value || qty.value === 'NULL') continue
      const energy = qty.qualifier === '136' && kwh && utiltsPhysicalQuantityUnit(tx, obs, qty, una) === 'KWH'
      const reading = qty.qualifier === '220' && (monthly || annual)
      if (!energy && !reading) continue
      const count = decimals(qty.value, una)
      if (count === null || count <= (short ? 3 : 0)) continue
      // U pp.36,132 explicitly cover annual energy. An annual period
      // alone does not establish a monthly meter. Hold for review so
      // replay cannot bypass the existing E51 decision for this case.
      held.set(qty.segmentIndex, reading && annual ? 'meter_review' : 'excess_scale')
    }
  }
  return held
}

/** U p36 and SG8/MOA p92, SG10/PRI p93. These are own supplied fields,
 * never a required monetary branch or a functional energy precision decision. */
export function utiltsDecimalGuideViolations(segments:readonly EdifactTokenizedSegment[],una:EdifactServiceStringAdvice,policy?:DecimalPolicy):UtiltsDecimalGuideViolation[] {
  const start=segments.findIndex(segment=>segment.tag==='UNH')
  const issues:UtiltsDecimalGuideViolation[]=[]
  if(start<0) return issues
  const reviews = missingPeakReviews(segments,una,policy)
  for(const transaction of canonicalUtiltsTransactions(segments.slice(start),una,0)) for(const observation of transaction.observations) {
    const report=(field:string,value:string|undefined,maximum:number|null,length:number,segmentIndex:number)=>{
      if(value==='NULL' && ['515','516','517'].includes(field)) return
      const count=value ? decimals(value,una) : null
      if(count!==null && value!.length<=length && (maximum===null || count<=maximum)) return
      issues.push({code:'UTILTS_DECIMAL_FIELD_INVALID',field,description:`Eget fält ${field} kräver ett ursprungligt decimaltal${maximum===null ? '' : ` med högst ${maximum} decimaler`} enligt U §3.6.4.`,transactionId:transaction.transactionId,missing:!value,occurrence:{segmentIndex,elementIndex:1,componentIndex:1}})
    }
    for(const quantity of observation.quantities) {
      const field=quantity.qualifier==='135' ? '515' : quantity.qualifier==='136' ? '516' : quantity.qualifier==='220' ? '517' : quantity.qualifier==='42' ? '521' : null
      if (field === '521' && quantity.value === 'NULL' && reviews.has(transaction.transactionIndex)) continue
      if(field) report(field,quantity.value ?? undefined,null,35,quantity.segmentIndex)
    }
    for(const segment of observation.segments) {
      const parts=segmentComposite(segment,1,una)
      if(segment.tag==='MOA' && parts[0]==='9') report('522',parts[1],2,35,segment.index)
      if(segment.tag==='PRI' && parts[0]==='CAL') report('523',parts[1],6,15,segment.index)
    }
  }
  return issues
}

export function utiltsDecimalGuideIssues(raw:string,policy?:DecimalPolicy):UtiltsValidationIssue[] {
  const wire=tokenizeEdifact(raw)
  return [...utiltsDecimalGuideViolations(wire.segments,wire.una,policy),...utiltsMonetaryCodeGuideViolations(wire.segments,wire.una)].map(issue=>({severity:'error',kind:'application',code:issue.code,title:issue.code==='UTILTS_MONETARY_CODE_INVALID' ? 'Fel kod eller valuta för belopp/pris' : 'Felaktigt numeriskt fält',description:issue.description,
    aperakErcCode:issue.missing ? '41' : '42',aperakFieldCode:issue.field,aperakText:issue.missing ? 'MANDATORY FIELD MISSING' : 'INCORRECT DATA',
    aperakInvalidOccurrence:issue.occurrence,
    referenceQualifier:issue.transactionId ? 'ACW' : null,referenceNumber:issue.transactionId,lineItemReference:issue.transactionId}))
}

/** Frozen CV-U-FN-DEC, authentic U §3.6.4 / appendix2 p132: decimal
 * precision is functional E51 only after this whole own IDE passed the guide.
 * No unqualified metadata asserts a bilateral exception or meter resolution. */
export function utiltsPrecisionFunctionalIssues(raw:string,eligible:ReadonlySet<string>):UtiltsValidationIssue[] {
  const wire=tokenizeEdifact(raw),start=wire.segments.findIndex(segment=>segment.tag==='UNH')
  const code=segmentComposite(wire.segments.find(segment=>segment.tag==='BGM'),1,wire.una)[0]
  const issues:UtiltsValidationIssue[]=[]
  if(start<0) return issues
  for(const transaction of canonicalUtiltsTransactions(wire.segments.slice(start),wire.una,0)) {
    if(!transaction.transactionId || !eligible.has(transaction.transactionId)) continue
    const header=transaction.segments.filter(segment=>segment.index<(transaction.observations[0]?.segmentIndex ?? Infinity))
    const resolutions=header.filter(segment=>segment.tag==='DTM' && segmentComposite(segment,1,wire.una)[0]==='354')
    const [,resolution,format]=resolutions.length===1 ? segmentComposite(resolutions[0],1,wire.una) : []
    const monthly=['801','802'].includes(format) && resolution==='1'
    const short=(format==='806' && resolution==='15') || (format==='805' && resolution==='1')
    const products=header.filter(segment=>segment.tag==='LIN').map(segment=>segmentComposite(segment,3,wire.una)[0])
    const report=(errorCode:'E51'|'E73',description:string)=>issues.push({severity:'error',kind:'functional',code:errorCode==='E51' ? 'UTILTS_QUANTITY_PRECISION_INVALID' : 'UTILTS_STANDARD_ENERGY_UNIT_REQUIRED',title:errorCode==='E51' ? 'Fel decimalprecision' : 'Fel energienhet',description,utiltsErrCode:errorCode,
      referenceQualifier:'TN',referenceNumber:transaction.transactionId,lineItemReference:transaction.transactionId})
    for(const observation of transaction.observations) for(const quantity of observation.quantities) {
      if(!quantity.value || quantity.value==='NULL') continue
      const unit=code==='E30' ? utiltsE30StandardEnergyUnit(transaction,quantity,wire.una) : utiltsPhysicalQuantityUnit(transaction,observation,quantity,wire.una)
      const energy=['135','136'].includes(quantity.qualifier ?? '')
      if(energy && products.length===1 && products[0]==='8716867000030' && unit && unit!=='KWH') {
        report('E73','Aktiv energi ska enligt U §3.6.4 skickas i kWh; annan enhet kräver ett autentiskt tillämpligt undantagsunderlag.');continue
      }
      const maximum=unit==='P1' ? 3 : quantity.qualifier==='220' && monthly ? 0 : energy && unit==='KWH' ? monthly ? 0 : short ? 3 : null : null
      const count=decimals(quantity.value,wire.una)
      if(maximum!==null && count!==null && count>maximum) report('E51',`Egen kvantitet ${quantity.qualifier} har ${count} decimaler; U §3.6.4 och bilaga2 tillåter högst ${maximum} för egen upplösning ${resolution}:${format}.`)
    }
  }
  return issues
}

export type E31HourlyPrecisionReview = {
  transactionIndex: number
  transactionId: string | null
  observationIndex: number
  sequence: string | null
  segmentIndex: number
  field: '516'
  decimalCount: number
  exceedsStandardPrecision: boolean
}

/** One source-qualified E31 IDE. U pp.36,61,82,125 specify the standard
 * precision for hourly aggregated energy. The E51 row on p.132 explicitly
 * lists quarterly aggregates. Report hourly evidence without inferring the
 * agreement, changing the original, or deciding an acknowledgement. */
export function reviewE31HourlyPrecision(
  segments: readonly EdifactTokenizedSegment[],
  transactionIndex: number,
  una: EdifactServiceStringAdvice,
): E31HourlyPrecisionReview[] {
  const transactions = canonicalUtiltsTransactions(segments, una, 0)
  if (transactions.length !== 1) return []
  const [tx] = transactions
  const resolution = utiltsHeaderDtm(tx, '354', una)
  if (resolution?.value !== '60' || resolution.format !== '806') return []
  const units = tx.segments.filter(s => s.tag === 'MEA')
  if (units.length !== 1) return []
  const [mea] = units
  if (!inUtiltsHeaderSlot(tx, mea) || segmentUntrimmedRaw(mea).trimStart() !== mea.raw) return []
  if (mea.elements.length !== 4 || mea.elements[1] !== 'AAZ' || mea.elements[2] || mea.elements[3] !== 'KWH') return []

  const rows: E31HourlyPrecisionReview[] = []
  for (const obs of tx.observations) {
    for (const qty of obs.quantities) {
      if (qty.qualifier !== '136' || qty.components.length !== 2 || segmentElementCount(qty, una) !== 1) continue
      if (!qty.value || qty.value.length > 35) continue
      const decimalCount = decimals(qty.value, una)
      if (decimalCount === null) continue
      rows.push({
        transactionIndex,
        transactionId: tx.transactionId,
        observationIndex: obs.observationIndex,
        sequence: obs.observationId,
        segmentIndex: qty.segmentIndex,
        field: '516',
        decimalCount,
        exceedsStandardPrecision: decimalCount > 3,
      })
    }
  }
  return rows
}
