import {supportedUtiltsConsumptionIdentity} from './consumptionIdentity'
import {singleMessage,legalParty} from './receivedStructuralSources'
import {invalidE66Reference,qualifiedE66Extensions,utiltsHeaderDtm} from './canonicalObservationScope'
import {reviewS07Observations,unresolvedE66ReadingMeter} from './e66ReadingReview'
import {segmentComposite,tokenizeEdifact,type EdifactTokenizedSegment} from '@/lib/ediel/core/edifactTokenizer'
import {localEdifactDateTimeToUtc,type EdifactTimezoneOffset} from './timezone'
import {selectStructuralSources,type StructuralVersion,type SelectedStructure} from '@/lib/ediel/sources/structuralSourceSelection'
import {parseSourceReceiptInstant} from './receivedSourceInventory'
import type {ClosureVersion,ScopedClosureBlocker,ClosureProvenance} from '@/lib/ediel/sources/closureSelection'
import type {StructuralCoverage} from '@/lib/ediel/sources/structuralSourceSelection'
import type {CorrectionContextBlockerV1} from '@/lib/ediel/sources/correctionContextImpact'

export type StructuralComparisonInput={raw:string;transactionIndex:number;cutoffAt:string;ledgerStartedAt:string;readComplete:boolean;unresolvedSources:boolean;versions:readonly StructuralVersion[];closures?:readonly ClosureVersion[];closureBlockers?:readonly ScopedClosureBlocker[];
  correctionContextBlockers?:readonly CorrectionContextBlockerV1[];ignoredEnergyTimestamps?:ReadonlySet<number>;companyId?:string;environment?:'test'|'production';customerId?:string|null;supplyPeriodId?:string|null}
export type StructuralComparison={transactionId:string|null;status:'not_applicable'|'matched'|'mismatch'|'unavailable';reason:string|null;codes:('E61'|'E62')[];selected:SelectedStructure[];coverage?:StructuralCoverage;closure?:ClosureProvenance}
const instant=parseSourceReceiptInstant

/** Physical observations are not expectations. Reference inheritance is confined
 * to consecutive readings of ONE register; energy SEQs never fill a missing reading.
 * A received register/meter is never used to choose the expected source side. */
export function compareUtiltsStructure(input:StructuralComparisonInput):StructuralComparison{
  let transactionId:string|null=null
  const unavailable=(reason:string):StructuralComparison=>({transactionId,status:'unavailable',reason,codes:[],selected:[]})
  const notApplicable=():StructuralComparison=>({transactionId,status:'not_applicable',reason:null,codes:[],selected:[]})
  try{
    const ast=singleMessage(input.raw,'UTILTS', true)
    if(!ast)return unavailable('structural_utilts_envelope_unknown')
    if(!['E30','E66','S07'].includes(ast.messages[0].messageCode??''))return notApplicable()
    const transactions=ast.messages[0].utiltsTransactions??[],transaction=transactions[input.transactionIndex]
    if(!transaction||!Number.isSafeInteger(input.transactionIndex)||input.transactionIndex<0)return unavailable('structural_transaction_unknown')
    transactionId=transaction.transactionId
    if(transaction.identityQualifier!=='24'||transaction.identityComponents.length!==1||!transactionId
      ||transactions.filter(item=>item.transactionId===transactionId).length!==1)return unavailable('structural_transaction_ambiguous')
    const stop=transaction.segments.findIndex(segment=>segment.tag==='SEQ')
    const header=stop<0?transaction.segments:transaction.segments.slice(0,stop)
    const parts=(segment:EdifactTokenizedSegment,index:number)=>segmentComposite(segment,index,ast.una)
    const datetimes=(segments:readonly EdifactTokenizedSegment[],qualifier:string)=>segments.filter(segment=>segment.tag==='DTM'&&parts(segment,1)[0]===qualifier).map(segment=>parts(segment,1))
    const resolution=datetimes(header,'354')
    const highResolution=resolution.length===1&&resolution[0].length===3&&Number(resolution[0][1])>0
      &&(resolution[0][2]==='806'&&Number(resolution[0][1])<=60||resolution[0][2]==='805'&&Number(resolution[0][1])<=1||resolution[0][2]==='807'&&Number(resolution[0][1])<=3600)
    const readings=transaction.observations.filter(observation=>observation.quantities.some(quantity=>quantity.qualifier==='220'))
    const code=ast.messages[0].messageCode
    const s07=code==='S07'
    const meterQualifier=(q:string|null)=>q==='MG'||((code==='E66'||s07)&&q==='SE')
    const explicitReferences=transaction.observations.flatMap(observation=>
      observation.references.filter(reference=>reference.qualifier==='AES'||meterQualifier(reference.qualifier)))
    if(!supportedUtiltsConsumptionIdentity(input.raw,input.transactionIndex))return unavailable('utilts_consumption_identity_unsupported')
    // D37 cannot establish a register inventory or AV10 from peaks.
    // U p.25 fig.14 allows several timed maxima. Neither SG8 count nor
    // resolution proves that a register is missing or that billing is allowed.
    if(code==='E66') {
      const quantities=transaction.observations.flatMap(observation=>observation.quantities)
      if(quantities.length && quantities.every(q=>q.qualifier==='42'))
        return unavailable('structural_observation_identity_unknown')
    }
    if(!readings.length&&!explicitReferences.length&&highResolution)return notApplicable()
    const hasRegisterReference=explicitReferences.some(reference=>reference.qualifier==='AES')
    const hasGiai=explicitReferences.some(reference=>reference.qualifier==='SE')
    const interval=s07?utiltsHeaderDtm(transaction,'354',ast.una):null
    const monthlyS07=s07&&!readings.length&&interval?.value==='1'&&interval.format==='802'
    // U pp.58,91,127,129,132,134. A GIAI belongs to a physical meter
    // reading, never to QTY+136 alone. Reuse the receipt's check digit and
    // first-reading checks. Only the independent structure supplies the expected ID.
    const inspectReferences=hasGiai||monthlyS07||(s07&&readings.length>0)
    const qualified=inspectReferences&&explicitReferences.some(ref=>ref.components.length>2)
      &&qualifiedE66Extensions(tokenizeEdifact(input.raw))
    if(inspectReferences) {
      for(const obs of transaction.observations) {
        if(invalidE66Reference(obs,'inbound',qualified))return unavailable('structural_observation_identity_unknown')
        if(obs.references.some(ref=>meterQualifier(ref.qualifier))&&!obs.quantities.some(q=>q.qualifier==='220'))
          return unavailable('structural_observation_meter_unknown')
      }
    }
    const s07Review=s07&&inspectReferences
      ? reviewS07Observations(transaction.segments,input.transactionIndex,ast.una,qualified) : null
    if(s07Review
      ? s07Review.length!==transaction.observations.length||s07Review.some(obs=>obs.meter.status!=='omitted'&&obs.meter.status!=='present')
      : hasGiai&&unresolvedE66ReadingMeter(transaction,qualified))return unavailable('structural_observation_meter_unknown')
    // D37: monthly S07 carries its own AES even without a reading.
    // Energy references never fill a missing register in a reading inventory.
    const compareEnergyRegisters=((code==='E66'&&highResolution)||monthlyS07)&&!readings.length&&hasRegisterReference
      &&transaction.observations.every(observation=>{
        const registerReferences=observation.references.filter(reference=>reference.qualifier==='AES')
        if(!registerReferences.length)return !monthlyS07
        return registerReferences.length===1&&observation.quantities.length===1&&observation.quantities[0].qualifier==='136'
      })
    if(s07&&!readings.length&&hasRegisterReference&&!compareEnergyRegisters)return unavailable('structural_observation_identity_unknown')
    if(s07&&!utiltsHeaderDtm(transaction,'324',ast.una))return unavailable('structural_period_unknown')
    const sender=legalParty(ast,'MS','IDE',['SVK','260']),receiver=legalParty(ast,'MR','IDE',['SVK','260'])
    const locations=header.filter(segment=>segment.tag==='LOC'&&parts(segment,1)[0]==='172')
    if(!sender||!receiver||locations.length!==1||parts(locations[0],1).length!==1)return unavailable('structural_object_scope_unknown')
    const object=parts(locations[0],2)
    if(object.length!==3||!object[0]||object[1]!==''||!['9','89'].includes(object[2]))return unavailable('structural_object_scope_unknown')
    const firstIde=ast.messages[0].segments.findIndex(segment=>segment.tag==='IDE')
    const zones=datetimes(ast.messages[0].segments.slice(0,firstIde),'735')
    if(zones.length!==1||zones[0].length!==3||zones[0][2]!=='406'||!/^[-+]\d{4}$/.test(zones[0][1]))return unavailable('structural_timezone_unknown')
    const offset=zones[0][1],hours=Number(offset.slice(1,3)),minutes=Number(offset.slice(3))
    if(hours>14||minutes>59||hours===14&&minutes!==0)return unavailable('structural_timezone_unknown')
    const timezone:EdifactTimezoneOffset={raw:offset,offsetMinutes:(offset[0]==='-'?-1:1)*(hours*60+minutes),format:'406'}
    const date=(value:string,format:string):string|null=>{
      const length=format==='102'?8:format==='203'?12:format==='204'?14:0
      if(!length||!new RegExp(`^\\d{${length}}$`).test(value))return null
      return localEdifactDateTimeToUtc(`${value.slice(0,4)}-${value.slice(4,6)}-${value.slice(6,8)}T${value.slice(8,10)||'00'}:${value.slice(10,12)||'00'}:${value.slice(12,14)||'00'}`,timezone)
    }
    const readingTimes:string[]=[]
    const observedRegisters=new Set<string>(),observedMeters=new Set<string>()
    let currentRegister:string|null=null,currentMeter:string|null=null
    for(const observation of readings){
      const registers=observation.references.filter(reference=>reference.qualifier==='AES')
      const meters=observation.references.filter(reference=>meterQualifier(reference.qualifier))
      if(registers.length!==1||meters.length>1||[...registers,...meters].some(reference=>!reference.directReferenceSlot||(!qualified&&reference.components.length!==2)||reference.value===null)
        ||observation.quantities.filter(quantity=>quantity.qualifier==='220').length!==1)return unavailable('structural_observation_identity_unknown')
      const registerId=registers[0].value!
      if(currentRegister!==registerId){currentRegister=registerId;currentMeter=null}
      if(meters.length)currentMeter=meters[0].value
      // U pp.58,91,132. S07 F224 is optional. Only a qualified F527
      // can be compared on its own. Never fill in a meter from the source.
      if(currentMeter===null){
        const review=s07Review?.[observation.observationIndex]
        if(review?.meter.status!=='omitted'||review.registerStatus!=='present'||review.meter.registerId!==registerId)
          return unavailable('structural_observation_meter_unknown')
      }else observedMeters.add(currentMeter)
      observedRegisters.add(registerId)
      // V.D44 / B.U530: the disputed S07 SG11 date cannot establish,
      // veto or replace the independent SG5 delivery period. AV09 remains.
      if(s07)continue
      const dates=datetimes(observation.segments.filter(segment=>!input.ignoredEnergyTimestamps?.has(segment.index)),'597')
      const at=dates.length===1&&dates[0].length===3?date(dates[0][1],dates[0][2]):null
      if(!at)return unavailable('structural_reading_time_unknown')
      readingTimes.push(at)
    }
    for(const reference of explicitReferences){
      if(!reference.directReferenceSlot||(!qualified&&reference.components.length!==2)||reference.value===null)return unavailable('structural_observation_identity_unknown')
      if(meterQualifier(reference.qualifier))observedMeters.add(reference.value)
      if(compareEnergyRegisters&&reference.qualifier==='AES')observedRegisters.add(reference.value)
    }
    const periods=datetimes(header,'324')
    let start:string|null=null,end:string|null=null,boundary:'interval'|'current_point'|'closing_point'='interval'
    const reasons=header.filter(segment=>segment.tag==='STS'&&parts(segment,1)[0]==='7')
    const reason=reasons.length===1?parts(reasons[0],3)[0]:null
    if(periods.length===1&&periods[0].length===3&&periods[0][2]==='719'&&/^\d{24}$/.test(periods[0][1])){
      start=date(periods[0][1].slice(0,12),'203');end=date(periods[0][1].slice(12),'203')
    }else if(!periods.length&&readingTimes.length&&new Set(readingTimes).size===1){
      start=readingTimes[0];end=start
      boundary=ast.messages[0].messageCode==='E30'&&['E24','E20','E77'].includes(reason??'')?'closing_point':'current_point'
      if(!['E24','E20','E77','E25','E67'].includes(reason??'')&&input.versions.some(version=>version.wire.object.objectId===object[0]
        &&version.wire.object.identityAgency===object[2]&&version.wire.legalSender===sender&&version.wire.legalReceiver===receiver
        &&version.wire.businessCase!=='supply_baseline'&&version.wire.businessCase!=='customer_only'&&instant(version.wire.effectiveFrom.utc)===instant(start)))return unavailable('structural_point_side_ambiguous')
    }
    if(!start||!end||readingTimes.some(at=>instant(at)!<instant(start)!||instant(at)!>instant(end)!))return unavailable('structural_period_unknown')
    const selection=selectStructuralSources({ledgerStartedAt:input.ledgerStartedAt,cutoffAt:input.cutoffAt,readComplete:input.readComplete,
      unresolvedSources:input.unresolvedSources,versions:input.versions,closures:input.closures,closureBlockers:input.closureBlockers,
      correctionContextBlockers:input.correctionContextBlockers,companyId:input.companyId,environment:input.environment,
      customerId:input.customerId,supplyPeriodId:input.supplyPeriodId,
      objectId:object[0],identityAgency:object[2],legalSender:sender,legalReceiver:receiver,
      periodStart:start,periodEnd:end,boundary})
    if(selection.status!=='selected')return unavailable(selection.reason)
    if(selection.states.length!==1)return unavailable('structural_transition_inside_transaction')
    const selected=selection.states[0],compareRegisters=readings.length>0||!highResolution||hasRegisterReference
    if(observedMeters.size&&selected.meterNumber===null||compareRegisters&&(!selected.registerIds.length||selected.registerIds.some(id=>id===null)
      ||new Set(selected.registerIds).size!==selected.registerIds.length))return unavailable('structural_expected_inventory_unknown')
    const codes:('E61'|'E62')[]=[]
    if([...observedMeters].some(meter=>meter!==selected.meterNumber))codes.push('E61')
    if(compareRegisters&&(observedRegisters.size!==selected.registerIds.length||selected.registerIds.some(id=>!observedRegisters.has(id!))))codes.push('E62')
    return {transactionId,status:codes.length?'mismatch':'matched',reason:null,codes,selected:selection.states,
      ...(selection.closure?{coverage:selection.coverage,closure:selection.closure}:{})}
  }catch{return unavailable('structural_comparison_unconfirmed')}
}
