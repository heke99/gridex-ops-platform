import { senderIssuesToAnswer, type SenderTransportIssue } from '@/lib/ediel/prodat/receivedSenderTransport'
import { areaIssuesToAnswer, type ReceivedAreaIssue } from '@/lib/ediel/lastResort/receivedArea'
import {redeemReceivedZ02EndUserAddressContext,redeemReceivedZ02RegisteredCountry,type ReceivedZ02EndUserAddressContext} from '@/lib/ediel/prodat/receivedZ02EndUserAddressContext'
import type {EdielMessageRow} from '@/lib/ediel/types'
import {validateReceivedZ04HAddressPresence} from '@/lib/ediel/core/receivedZ04HAddressAvailability'
import {validateReceivedZ14ReportingContext,type ReceivedZ14ReportingContext} from '@/lib/ediel/prodat/receivedZ14ReportingContext'
import {projectProdatSourceFunctionObjects,type ReceivedProdatSourceFunctionValidation} from '@/lib/ediel/prodat/prodatSourceFunctionValidation'
import {prodatDateState} from '@/lib/ediel/prodat/prodatDateFields'
import {evidenceHash} from '@/lib/ediel/utilts/durableSourceDiscovery'
import {prodatEndUserWireSubtype} from './prodatEndUserPolicy'
import {evaluateProdatTransactionReason} from '@/lib/ediel/prodat/prodatTransactionReason'
import {PRODAT_ENERGY_SHARING_SUBTYPE} from '@/lib/ediel/rulebook/prodatEnergySharingSubtype'
import type {DeathStatusValidationContext} from '@/lib/ediel/prodat/prodatDeathStatusAuthority'
import {projectProdatApplicationObjects,type ProdatApplicationObjectValidation} from '@/lib/ediel/prodat/prodatApplicationObjectValidation'
import {validateCanonicalAckGuide} from './ackGuidePolicy'
import {validateEdifactHeaderGuide} from './edifactHeaderGuide'
import {MISSING_PEAK_REVIEW,missingPeakReviews,utiltsDecimalGuideViolations} from '@/lib/ediel/utilts/quantityPrecision'
import {utiltsMonetaryCodeGuideViolations} from '@/lib/ediel/utilts/monetaryCodeGuide'
import {evaluateUtiltsFieldMatrix} from '@/lib/ediel/utilts/fieldMatrixProjection'
import {hasOutboundUtiltsEnergyTimestamp} from '@/lib/ediel/utilts/e66ObservationTimestampDiagnostic'
import { resolveUtiltsFieldConditions } from '@/lib/ediel/utilts/fieldMatrixConditions'
import {segmentComposite,segmentElementCount,tokenizeEdifact} from '@/lib/ediel/core/edifactTokenizer'
import {DEFAULT_UNA,serializeUna} from '@/lib/ediel/core/una'
import {prodatLaterRegistersWithWrongSequence,prodatRegisterGroups} from '@/lib/ediel/prodat/prodatRegisterGroups'
import {projectProdatRegisterValidation, type ProdatRegisterValidationEvidence} from '@/lib/ediel/prodat/prodatRegisterValidationEvidence'
import { prodatFreeTextField, receivedProdatFreeTextNotes, validateProdatFreeText } from '@/lib/ediel/prodat/prodatFreeText'
import {evaluateIncomingSelectedProdatAck} from '@/lib/ediel/prodat/prodatIncomingSelectedAck'
import {evaluateIncomingProdatPermissionAckFields} from '@/lib/ediel/prodat/prodatPermissionAckFields'
import {evaluateIncomingProdatEnergyProduct,incomingProduct242IsFalse} from '@/lib/ediel/prodat/prodatEnergyProduct'
import {prodatFieldDiagnostic,prodatLocalDiagnostic} from '@/lib/ediel/prodat/prodatFieldDiagnostic'
import {isGasApplicabilityField} from '@/lib/ediel/prodat/prodatGasApplicability'
import {validateProdatGasApplicability} from './prodatGasApplicabilityPolicy'
import {evaluateProdatDeathStatus,type ProdatDeathObjectCondition} from './prodatDeathStatusPolicy'
import {isMeterChangeField} from '@/lib/ediel/prodat/prodatMeterChangeFacts'
import {validateProdatMeterChange} from './prodatMeterChangePolicy'
import {isReportingPermissionField,type ExpectedContext} from '@/lib/ediel/prodat/prodatReportingPermissionContext'
import {validateProdatReportingPermission} from './prodatReportingPermissionPolicy'
import {isProdatDateEventField} from '@/lib/ediel/prodat/prodatDateEvents'
import {validateProdatDateEvents} from './prodatDateEventPolicy'
import {validateProdatInvoicee} from './prodatInvoiceePolicy'
import {INVOICEE_FIELDS} from '@/lib/ediel/prodat/prodatInvoicee'
import {validateProdatEndUserAddress} from './prodatEndUserAddressPolicy'
import {END_USER_ADDRESS_CODES} from '@/lib/ediel/prodat/prodatEndUserAddress'
import { isZ14DependentField } from '@/lib/ediel/rulebook/prodatZ14Policy'
import { isSourceBoundOptionalInstallationField, validateProdatOptionalInstallationPolicy } from '@/lib/ediel/rulebook/prodatOptionalInstallationPolicy'
import { isSourceBoundEndUserField, isProdatFieldInInapplicableParent } from '@/lib/ediel/prodat/prodatParentApplicability'
import { prodatSourceSubtypeRule } from '@/lib/ediel/prodat/prodatSubtypeRequirement'
import { validateProdatSubtypePolicy } from '@/lib/ediel/rulebook/prodatSubtypePolicy'
import { canonicalProdat26AFieldRules, prodatRegisterFieldScope } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { validateProdatRegisterPolicy } from '@/lib/ediel/rulebook/prodatRegisterPolicy'
import type { EdifactServiceStringAdvice } from '@/lib/ediel/core/una'
import type { CanonicalEdielPolicy } from '@/lib/ediel/rulebook/canonicalEdielPolicy'
import {
  fieldRulePresent,
  recordIgnoredProdatField,
  validateFieldMatrixPayload,
  type FieldMatrixEvaluationInput,
  type RulebookFieldRule,
  type ProdatIgnoredField,
} from '@/lib/ediel/rulebook/fieldMatrix'
import type { EdielRulebookIssue } from '@/lib/ediel/rulebook/rulebook'
import { greyFindingsAsInternalNotes } from '@/lib/ediel/prodat/prodatGreyFields'
import { evaluateProdatFaltregler, mottagningskrav, type RegelUtfall } from '@/lib/ediel/prodat/mottagning/registerregler'

function asRulebookFieldRule(value: unknown): RulebookFieldRule {
  return value as RulebookFieldRule
}

/** Bedömningstidpunkten för registrets regler: mottagningens tidpunkt, annars policyns referensdag (mitt på dagen, svensk normaltid). */
function registerTidpunkt(policy: CanonicalEdielPolicy): string | null {
  if (policy.timeAnchors?.admissionAt) return policy.timeAnchors.admissionAt
  return /^\d{4}-\d{2}-\d{2}$/.test(policy.referenceDate ?? '') ? `${policy.referenceDate}T12:00:00+01:00` : null
}

/** Physical R210 observation can precede an unavailable A business ground.
 * It supplies neither that ground nor any response or business capability. */
export function observeReceivedZ04RequiredStart(input:{rawSegments:readonly string[];una?:EdifactServiceStringAdvice}):EdielRulebookIssue[] {
 const una=input.una??DEFAULT_UNA,groups=prodatRegisterGroups(input.rawSegments,una,'Z04').groups
 const rule=canonicalProdat26AFieldRules('Z04').find(rule=>rule.fieldNumber==='210')
 if(rule?.requirement!=='required')return []
 return groups.filter(group=>group.messageIndex===0&&group.validRegisterChain&&group.registerPosition===1
  &&prodatEndUserWireSubtype('Z04',group.segments,una)==='A'&&!prodatDateState('210',group.segments,una).present).map(group=>({
   code:'FIELD_MATRIX_REQUIRED_FIELD_MISSING',severity:'error',blocking:true,title:'Obligatoriskt PRODAT-fält saknas',
   description:'Eget fält 210 DTM+92 saknas enligt P26.A §2.2.',fieldPath:rule.segmentPath,
   prodatDiagnostic:prodatFieldDiagnostic('210','missing',{code:'Z04',rawSegments:input.rawSegments,una},group.segments.map(row=>row.raw),
    'PRODAT26A:§2.2:Z04:210',group.lineIndex,'object'),
  }))
}

/** Actual structural-only register invocation. No operational policy, local
 * inventory, APP or source-function projection is selected or manufactured. */
export function validateReceivedZ04RequiredStartStructure(input:{rawSegments:readonly string[];una?:EdifactServiceStringAdvice}) {
 const una=input.una??DEFAULT_UNA,rules=canonicalProdat26AFieldRules('Z04').filter(rule=>prodatRegisterFieldScope(rule.fieldNumber??'')==='local')
 const base=greyFindingsAsInternalNotes(validateFieldMatrixPayload({family:'PRODAT',code:'Z04',direction:'inbound',mode:'parse',rawSegments:input.rawSegments,una},rules))
 const register=validateProdatRegisterPolicy({code:'Z04',direction:'inbound',rawSegments:input.rawSegments,una,rules,requireIndependentInventory:false})
 const registerIssues=greyFindingsAsInternalNotes(register.issues)
 const evidence=projectProdatRegisterValidation({code:'Z04',rawSegments:input.rawSegments,una,registerIssues,fieldIssues:base,
  handledFields:register.handledFields,completeRuleSelection:canonicalProdat26AFieldRules('Z04')
   .filter(rule=>prodatRegisterFieldScope(rule.fieldNumber??'')==='local').every(expected=>rules.some(rule=>rule.fieldNumber===expected.fieldNumber))})
 requiredStartStructures.set(evidence,{wire:requiredStartStructureWire(input.rawSegments,una),facts:evidenceHash(JSON.stringify(evidence)),at:Date.now()})
 return {evidence,issues:[...base,...registerIssues]}
}
const requiredStartStructures=new WeakMap<object,{wire:string;facts:string;at:number}>()
const requiredStartStructureWire=(segments:readonly string[],una:EdifactServiceStringAdvice)=>evidenceHash(JSON.stringify([segments,serializeUna(una)]))
/** Only the actual fresh structural invocation can hand off its own result.
 * Register JSON, mutation, copies and repeat redemptions provide no proof. */
export function consumeReceivedZ04RequiredStartStructure(evidence:unknown,raw:string):boolean {
 if(!evidence||typeof evidence!=='object')return false
 const actual=requiredStartStructures.get(evidence);requiredStartStructures.delete(evidence)
 const wire=tokenizeEdifact(raw)
 return Boolean(actual&&actual.wire===requiredStartStructureWire(wire.segments.map(row=>row.raw),wire.una)
  &&actual.facts===evidenceHash(JSON.stringify(evidence))&&Date.now()>=actual.at&&Date.now()-actual.at<=2000)
}

/** Original availability decides received229 presence; reply values may change.
 * Only the exact readonly source capability can supply that condition. */
function receivedZ02AddressIssues(input: {
 policy:CanonicalEdielPolicy;sourceMessage?:EdielMessageRow;receivedZ02EndUserAddressContext?:ReceivedZ02EndUserAddressContext;
 rawPayload?:string|null;rawSegments?:readonly string[]|null;una?:EdifactServiceStringAdvice
}):EdielRulebookIssue[]{
 if(!input.receivedZ02EndUserAddressContext)return []
 const sourceRule='PRODAT26A:Z02/229:received-original-availability'
 const unqualified=(reason:string):EdielRulebookIssue[]=>[{severity:'error',blocking:true,
  code:'PRODAT_RECEIVED_Z02_END_USER_ADDRESS_SCOPE_UNQUALIFIED',title:'Adressunderlag saknar eget källbevis',description:reason,
  fieldPath:'NAD+UD/C059/3042[1..3]',prodatDiagnostic:prodatLocalDiagnostic('local_unknown',sourceRule,reason)}]
 try{
  const message=input.sourceMessage
  if(!message?.raw_payload||input.rawPayload!==message.raw_payload)throw Error('received_z02_address_actual_payload_required')
  const wire=tokenizeEdifact(message.raw_payload)
  if(JSON.stringify(input.rawSegments)!==JSON.stringify(wire.segments.map(segment=>segment.raw))
   ||serializeUna(input.una??wire.una)!==serializeUna(wire.una))throw Error('received_z02_address_actual_wire_required')
  const source={message,context:input.receivedZ02EndUserAddressContext,policy:input.policy}
  const facts=redeemReceivedZ02EndUserAddressContext(source),registered=redeemReceivedZ02RegisteredCountry(source)
  const groups=prodatRegisterGroups(wire.segments,wire.una,'Z02').groups.filter(group=>group.registerPosition===1)
  if(groups.length!==facts.length)throw Error('received_z02_address_whole_object_scope_required')
  const issues:EdielRulebookIssue[]=[]
  for(const group of groups){
   const fact=facts.find(candidate=>candidate.meteringPointId===group.itemId&&candidate.identityAgency===group.identityAgency)
   if(!fact)throw Error('received_z02_address_own_object_required')
   // GR.08, GR.20: a missing country or another one than we hold is an internal note, never a refusal.
   // The field rules already note a missing 316. They do not require 237, so its absence is noted here.
   for(const [party,field,expected] of [['IT','237',registered.installation],['UD','316',registered.endUser]] as const)
    for(const segment of group.segments.filter(row=>row.tag==='NAD'&&segmentComposite(row,1,wire.una)[0]===party)){
     const country=segmentComposite(segment,9,wire.una)[0]?.trim().toUpperCase()
     const missing=!country&&field==='237'
     if(missing||country&&expected&&country!==expected)issues.push({severity:'error',blocking:true,
      code:missing?'PRODAT_RECEIVED_Z02_COUNTRY_MISSING':'PRODAT_RECEIVED_Z02_COUNTRY_DIFFERS',
      title:missing?'Anläggningens land saknas':field==='237'?'Anläggningens land avviker':'Elanvändarens land avviker',
      description:missing?'Z02:237 saknas eller är blankt. Avvikelsen stoppar inget.'
       :`Z02:${field} har ${country} men ${expected} är registrerat. Avvikelsen stoppar inget.`,
      fieldPath:`NAD+${party}/3207`,prodatDiagnostic:prodatFieldDiagnostic(field,missing?'missing':'invalid',
       {code:'Z02',rawSegments:input.rawSegments,una:wire.una},group.segments.map(row=>row.raw),`PRODAT26A:Z02/${field}:registered-country`,group.lineIndex)})
    }
   const parties=group.segments.filter(segment=>segment.tag==='NAD'&&segmentComposite(segment,1,wire.una)[0]==='UD')
   // The mandatory UD parent is independently owned by the existing R policy.
   if(parties.length!==1)continue
   const address=segmentComposite(parties[0],5,wire.una)
   const missing=!address.some(value=>value.trim())
   const invalid=segmentElementCount(parties[0],wire.una)>9||address.length>3
    ||address.some(value=>value.length>35||/[\x00-\x1f\x7f]/.test(value))
    ||!address[0]?.trim()&&address.slice(1).some(value=>value.trim())
    ||address[0]?.trim()==='.'&&!address.slice(1).some(value=>value.trim())
   if(invalid||missing&&fact.availability==='available')issues.push({severity:'error',blocking:true,
    code:invalid?'PRODAT_RECEIVED_Z02_END_USER_ADDRESS_FORMAT_INVALID':'PRODAT_RECEIVED_Z02_END_USER_ADDRESS_MISSING',
    title:invalid?'Elanvändaradress har ogiltigt format':'Tillgänglig elanvändaradress saknas',
    description:invalid?'Z02:229 kräver högst tre 35-teckens komponenter och första adressfältet enligt P26.A s.118.':'Z02:229 saknas trots adress i det korrelerade, accepterat sända egna Z01-originalet.',
    fieldPath:'NAD+UD/C059/3042[1..3]',prodatDiagnostic:prodatFieldDiagnostic('229',invalid?'invalid':'missing',
     {code:'Z02',rawSegments:input.rawSegments,una:wire.una},group.segments.map(segment=>segment.raw),sourceRule,group.lineIndex)})
  }
  return issues
 }catch(error){return unqualified(error instanceof Error?error.message:String(error))}
}

/**
 * Field validation consumes a previously resolved canonical policy snapshot.
 * The legacy field-matrix dependency fallback is deliberately disabled by
 * running the structural/base validation in parse mode; PRODAT D cardinality is
 * then decided by source-bound wire rules for migrated cells and the existing
 * policy conditions for cells not yet migrated. Register overlays stay separate.
 */
export function validateCanonicalPolicyFields(input: {
  areaIssues?: readonly ReceivedAreaIssue[]
  senderIssues?: readonly SenderTransportIssue[]
  sourceMessage?:EdielMessageRow
  receivedZ04DReferenceIssues?: readonly EdielRulebookIssue[]
  receivedZ02EndUserAddressContext?:ReceivedZ02EndUserAddressContext
  onIgnoredField?: (field: ProdatIgnoredField) => void
  onRegisterValidation?: (evidence: ProdatRegisterValidationEvidence) => void
  sourceFunctionContext?:DeathStatusValidationContext
  onSourceFunctionObjects?:(evidence:ReceivedProdatSourceFunctionValidation)=>void
  onApplicationObjects?: (evidence: ProdatApplicationObjectValidation) => void
  /** Registrets fältregler: varje utfall med regel-id, utgåva, period och läge (läget logg mäts här). */
  onRegelutfall?: (utfall: readonly RegelUtfall[]) => void
  reportingContext?: ExpectedContext
  receivedReportingContext?:ReceivedZ14ReportingContext
  policy: CanonicalEdielPolicy
  rawSegments?: readonly string[] | null
  rawPayload?: string | null
  scope?: 'all' | 'dependent_only'
  una?: EdifactServiceStringAdvice
}): EdielRulebookIssue[] {
  if (input.policy.family === 'APERAK' || input.policy.family === 'CONTRL' || input.policy.family === 'UTILTS_ERR') return validateCanonicalAckGuide(input)
  if (input.policy.family === 'UTILTS' && input.scope !== 'dependent_only') {
    const una = input.una ?? DEFAULT_UNA
    const rawPayload = input.rawPayload ?? serializeUna(una) + (input.rawSegments ?? []).join(una.segmentTerminator) + una.segmentTerminator
    const matrix = evaluateUtiltsFieldMatrix({ policy: input.policy, rawPayload })
    if (matrix.sourceQualified) {
      // Activate only the qualified S01 technical/product slice, without
      // promoting unknown catalogue membership to a national negative.
      const conditions = input.policy.code === 'S01' ? resolveUtiltsFieldConditions({ policy: input.policy, rawPayload }) : undefined
      const replacedPia = (finding: typeof matrix.issues[number]) => finding.fieldNo === '511' && finding.kind === 'missing'
        && conditions?.transactions.some(scope => scope.messageIndex === finding.messageIndex && scope.transactionIndex === finding.transactionIndex
          && (scope.product.kind === 'incomplete' || scope.product.kind === 'malformed'))
      const findings = [...matrix.issues.filter(finding => !replacedPia(finding)), ...(conditions?.sourceQualified ? conditions.issues : [])]
        .filter((finding, index, all) => all.findIndex(other => other.code === finding.code && other.messageIndex === finding.messageIndex
          && other.transactionIndex === finding.transactionIndex && other.observationIndex === finding.observationIndex
          && other.occurrence?.segmentIndex === finding.occurrence?.segmentIndex) === index)
      const issues: EdielRulebookIssue[] = findings.map(finding => ({
        severity: 'error', blocking: true, code: finding.code,
        title: 'title' in finding ? finding.title : finding.kind === 'missing' ? 'Obligatoriskt UTILTS-fält saknas' : 'Felaktigt UTILTS-fält',
        description: 'description' in finding ? finding.description : `Fält${finding.fieldNo}: ${finding.kind}, enligt kvalificerad svensk UTILTS-källa.`,
        fieldPath: 'fieldPath' in finding ? finding.fieldPath : input.policy.fieldRules.find(row => 'ruleKey' in row && row.ruleKey === finding.ruleKey)?.segmentPath,
      }))
      if (hasOutboundUtiltsEnergyTimestamp(rawPayload, input.policy)) {
        issues.push({
          severity: 'error', blocking: true, code: 'UTILTS_OUTBOUND_ENERGY_TIMESTAMP_NOT_USED',
          title: 'Energimängden innehåller en oanvänd tidpunkt',
          description: 'Skapa om meddelandet utan DTM+597 för energimängden QTY+136.',
          fieldPath: 'SG11/DTM+597/C507/2380',
        })
      }
      for (const scope of conditions?.holds ?? []) issues.push({ severity: 'warning', blocking: true,
        code: 'UTILTS_PRODUCT_CONDITIONS_UNAVAILABLE', title: 'Tidsserieproduktens villkor är inte kvalificerade',
        description: 'Produktkombinationen saknar kvalificerad kataloggrund. Lokalt HOLD ger inget nationellt fältavslag.',
        fieldPath: `SG5[${(scope.transactionIndex ?? 0) + 1}]/PIA+1` })
      issues.push(...validateEdifactHeaderGuide({ direction: input.policy.direction as 'inbound' | 'outbound',
        rawPayload: input.rawPayload, rawSegments: input.rawSegments, una: input.una }))
      const wire = tokenizeEdifact(rawPayload)
      for (const [index] of missingPeakReviews(wire.segments, wire.una, input.policy)) {
        issues.push({ severity: 'warning', blocking: true, code: MISSING_PEAK_REVIEW, fieldPath: '521',
          title: 'Saknad maxeffekt', description: `Granska kvaliteten för saknad maxeffekt i transaktion ${index + 1}.` })
      }
      issues.push(...[...utiltsDecimalGuideViolations(wire.segments, wire.una, input.policy), ...utiltsMonetaryCodeGuideViolations(wire.segments, wire.una)].map(violation => ({
        severity: 'error' as const, code: violation.code, title: violation.code === 'UTILTS_MONETARY_CODE_INVALID' ? 'Fel kod eller valuta för belopp/pris' : 'Felaktigt numeriskt fält',
        description: violation.description, fieldPath: violation.field, blocking: true,
      })))
      // This projection owns only its qualified R/X slice. Dedicated header,
      // condition, observation and business owners remain authoritative.
      return issues
    }
  }
  let sourceFunctionConditions:ProdatDeathObjectCondition[]=[]
  // Registret avgör vilka saknade fält som inte är fel vid mottagning (t.ex. 313, T 24.A r7 §2.2).
  const tidpunkt = registerTidpunkt(input.policy)
  const mottagning = input.policy.family === 'PRODAT' && input.policy.direction === 'inbound' && tidpunkt
    ? mottagningskrav({ code: input.policy.code, subtype: input.policy.subtype, at: tidpunkt })
    : null
  const rules = input.policy.fieldRules.map(asRulebookFieldRule)
    .map(rule => mottagning?.saknasUtanFel.has(rule.fieldNumber ?? '') && rule.requirement === 'required' ? { ...rule, requirement: 'optional' as const } : rule).filter(rule => !(input.policy.family === 'PRODAT' && input.policy.direction === 'inbound' && (['322','324','506'].includes(rule.fieldNumber ?? '') || rule.fieldNumber === '242' && incomingProduct242IsFalse(input.policy.code)))).flatMap((rule): RulebookFieldRule[] => {
    if (input.policy.code === 'Z14' && input.policy.direction === 'outbound' && isZ14DependentField(rule.fieldNumber ?? '')) return [rule]
    // The new UD parent is selected per wire object below, never from a root snapshot.
    if (['Z06', 'Z09'].includes(input.policy.code) && (rule.fieldNumber === '229' || isSourceBoundEndUserField(input.policy.code, rule.fieldNumber ?? ''))) return [rule]
    if (input.policy.direction === 'inbound') return [rule]
    if (input.policy.family !== 'PRODAT' || !isProdatFieldInInapplicableParent({
      messageCode: input.policy.code, subtype: input.policy.subtype, fieldNumber: rule.fieldNumber,
    })) return [rule]
    // Inbound extra information is ignored (§2.2); outbound must not carry it.
    return input.policy.direction === 'outbound' ? [{ ...rule, requirement: 'forbidden' }] : []
  })
  let observedApplicationReference=input.policy.applicationReference
  if(input.policy.family==='PRODAT'){
    const una=input.una??DEFAULT_UNA
    const wire=tokenizeEdifact(input.rawPayload??serializeUna(una)+(input.rawSegments??[]).join(una.segmentTerminator)+una.segmentTerminator)
    const headers=wire.segments.filter(segment=>segment.tag==='UNB')
    // A pre-envelope builder still uses its resolved route. Once UNB exists,
    // field311 must observe the physical source, including an absent value;
    // the policy's expected reference cannot manufacture a wire observation.
    if(headers.length)observedApplicationReference=headers.length===1?(segmentComposite(headers[0],7,wire.una)[0]||null):null
  }
  const matrixInput: FieldMatrixEvaluationInput = {
    una: input.una,
    direction: input.policy.direction as 'inbound' | 'outbound',
    onIgnoredField: input.onIgnoredField,
    family: input.policy.family,
    code: input.policy.code,
    rawSegments: input.rawSegments ?? null,
    applicationReference: input.policy.applicationReference,
    expectedApplicationReference: input.policy.applicationReference,
    // Do not let the legacy `send => dependent required` fallback execute.
    mode: 'parse',
    bedomningstid: tidpunkt,
    ignoreradeExtraFalt: mottagning ? [...mottagning.extraIgnoreras] : [],
  }

  const baseRules = input.policy.family === 'PRODAT' ? rules.filter(rule => {
    const field = rule.fieldNumber ?? ''
    // The physical national223 owner also runs before subtype policy resolves.
    if(field==='223')return false
    // FTX301/303 have no national rejection mapping. Outbound uses the local
    // construction guard below; incoming gray/unused text remains raw evidence.
    if (prodatFreeTextField(field)) return false
    if(isGasApplicabilityField(input.policy.code,field))return false
    if(field==='310'&&['Z05','Z06','Z09'].includes(input.policy.code))return false
    if(isMeterChangeField(input.policy.code,field))return false
    if(isReportingPermissionField(input.policy.code,field)||isProdatDateEventField(input.policy.code,field))return false
    if ((input.policy.code === 'Z14' && isZ14DependentField(field)) || isSourceBoundEndUserField(input.policy.code, field)) {
      return input.policy.direction === 'inbound'
    }
    return !prodatSourceSubtypeRule(input.policy.code, field)
  }) : rules
  // Physical field311 observations belong to its selected base rule. Other
  // consumers use the already selected process/guide reference, including
  // partial field validations that do not own the interchange header.
  const baseInput = baseRules.some(rule => rule.fieldNumber === '311')
    ? {...matrixInput, applicationReference: observedApplicationReference}
    : matrixInput
  const issues = input.scope === 'dependent_only'
    ? input.policy.family === 'PRODAT'
      ? validateFieldMatrixPayload(baseInput, baseRules.filter(rule => prodatRegisterFieldScope(rule.fieldNumber ?? '') === 'local'))
      : []
    : validateFieldMatrixPayload(baseInput, baseRules)
  if (input.scope !== 'dependent_only') issues.push(...validateEdifactHeaderGuide({
    direction: input.policy.direction as 'inbound' | 'outbound', rawPayload: input.rawPayload, rawSegments: input.rawSegments, una: input.una,
  }))
  if(input.policy.family==='UTILTS' && input.scope!=='dependent_only' && input.rawSegments?.length) {
    const una=input.una ?? DEFAULT_UNA
    const wire=tokenizeEdifact(serializeUna(una)+input.rawSegments.join(una.segmentTerminator)+una.segmentTerminator)
    issues.push(...[...utiltsDecimalGuideViolations(wire.segments,wire.una),...utiltsMonetaryCodeGuideViolations(wire.segments,wire.una)].map(violation=>({severity:'error' as const,code:violation.code,title:violation.code==='UTILTS_MONETARY_CODE_INVALID'?'Fel kod eller valuta för belopp/pris':'Felaktigt numeriskt fält',description:violation.description,fieldPath:violation.field,blocking:true})))
  }
  if (input.policy.family !== 'PRODAT') return issues
  // P 27.A S19 (energidelning) finns inte i P 26.A bilaga 4. Policyn har redan valt S19 ur registret
  // (PRODAT-ENERGIDELNING-FORMAGA) med bolagets eget bevis för dagen; bara exakt den koden godtas här.
  if(input.scope!=='dependent_only'&&rules.some(rule=>rule.fieldNumber==='223'))issues.push(...evaluateProdatTransactionReason({...matrixInput,rawSegments:input.rawSegments??[]}).issues
    .filter(issue=>!energySharingReasonSelectedByPolicy(input.policy,issue)))
  if (input.policy.direction === 'outbound') issues.push(...validateProdatFreeText({ code: input.policy.code, rawSegments: input.rawSegments ?? [], una: input.una }))
  if (input.policy.direction === 'inbound') {
    if (input.scope !== 'dependent_only') issues.push(...receivedProdatFreeTextNotes({ code: input.policy.code, rawSegments: input.rawSegments ?? [], una: input.una }))
    const energy = evaluateIncomingProdatEnergyProduct({...matrixInput,rawSegments:input.rawSegments??[]})
    issues.push(...energy.issues)
    for (const object of energy.objects) if (object.applicability === 'false') {
      recordIgnoredProdatField(matrixInput, '506', [], 'object', object.lineIndex)
    }
    if (incomingProduct242IsFalse(input.policy.code)) {
      for (const group of prodatRegisterGroups(input.rawSegments ?? [],input.una,input.policy.code).groups) {
        recordIgnoredProdatField(matrixInput, '242', [], 'object', group.lineIndex)
      }
    }
    issues.push(...evaluateIncomingSelectedProdatAck({...matrixInput,rawSegments:input.rawSegments??[],facts:input.policy.prodatDependentFacts,selectedFields:input.policy.fieldRules.map(asRulebookFieldRule).map(rule=>rule.fieldNumber??'')}).issues)
    const permissionFields=input.policy.fieldRules.map(asRulebookFieldRule).map(rule=>rule.fieldNumber??'').filter(field=>['322','324'].includes(field))
    if(permissionFields.length)issues.push(...evaluateIncomingProdatPermissionAckFields({...matrixInput,rawSegments:input.rawSegments??[],selectedFields:permissionFields}).issues)
  }
  issues.push(...validateProdatSubtypePolicy(matrixInput, input.policy.direction === 'inbound'
    ? rules.filter(rule => !isReportingPermissionField(input.policy.code,rule.fieldNumber??'') && !isProdatDateEventField(input.policy.code,rule.fieldNumber??'') && !(input.policy.code === 'Z14' && (isZ14DependentField(rule.fieldNumber ?? '') || ['321','323'].includes(rule.fieldNumber ?? ''))) && !isSourceBoundEndUserField(input.policy.code, rule.fieldNumber ?? '')) : rules.filter(rule=>!isReportingPermissionField(input.policy.code,rule.fieldNumber??'') && !isProdatDateEventField(input.policy.code,rule.fieldNumber??'')), input.policy.direction))
  if (input.policy.direction === 'outbound') issues.push(...validateProdatOptionalInstallationPolicy(matrixInput, rules))
  const register = validateProdatRegisterPolicy({
    code:input.policy.code,
    rawSegments:input.rawSegments ?? [],
    una:input.una,
    facts:input.policy.prodatDependentFacts,
    rules,
    direction:input.policy.direction as 'inbound'|'outbound',
    onIgnoredField:input.onIgnoredField,
    requireIndependentInventory:input.policy.direction === 'outbound',
    applicationReference:input.policy.applicationReference,
  })
  // R5.22, GR.01–GR.22: a received grey field is noted, never rejected. Settle this before every
  // projection, so no register, object or header decision is taken from such a finding.
  const received = input.policy.direction === 'inbound'
  // R5.22: with a wrong LIN number the answer names 314, not fields a later register never carries.
  const laterRegisters = received ? prodatLaterRegistersWithWrongSequence(input.rawSegments ?? [], input.una, input.policy.code) : new Set<number>()
  const owedByFirstRegister = (issue: EdielRulebookIssue) => issue.prodatDiagnostic?.kind === 'field'
    && prodatRegisterFieldScope(issue.prodatDiagnostic.fieldNumber) === 'first' && laterRegisters.has(issue.prodatDiagnostic.occurrence.lineIndex ?? -1)
  const settled = (found: readonly EdielRulebookIssue[]) => received
    ? greyFindingsAsInternalNotes(found.filter(issue => !owedByFirstRegister(issue))) : [...found]
  const registerIssues = settled(register.issues)
  const registerEvidence=projectProdatRegisterValidation({
    code: input.policy.code, rawSegments: input.rawSegments ?? [], una: input.una,
    registerIssues, fieldIssues: settled(issues), handledFields: register.handledFields,
    completeRuleSelection: input.scope !== 'dependent_only' && canonicalProdat26AFieldRules(input.policy.code)
      .filter(rule => prodatRegisterFieldScope(rule.fieldNumber ?? '') === 'local')
      .every(expected => rules.some(rule => rule.fieldNumber === expected.fieldNumber)),
  })
  input.onRegisterValidation?.(registerEvidence)
  issues.push(...registerIssues)
  if(input.policy.direction==='inbound'&&input.policy.code==='Z04'&&input.policy.subtype==='H')
    issues.push(...validateReceivedZ04HAddressPresence({policy:input.policy,rawPayload:input.rawPayload,rawSegments:input.rawSegments??[],una:input.una}))
  if(input.policy.direction==='inbound'&&input.policy.code==='Z04'&&input.policy.subtype==='D')
    issues.push(...input.receivedZ04DReferenceIssues??[])
  issues.push(...receivedZ02AddressIssues(input))
  if(input.policy.direction==='outbound' && rules.some(rule=>rule.fieldNumber==='229')) issues.push(...validateProdatEndUserAddress({code:input.policy.code,rawSegments:input.rawSegments??[],una:input.una,facts:input.policy.prodatDependentFacts}))

  if(rules.some(rule=>INVOICEE_FIELDS.includes(rule.fieldNumber??''))) issues.push(...validateProdatInvoicee({code:input.policy.code,rawSegments:input.rawSegments??[],una:input.una,facts:input.policy.prodatDependentFacts,direction:input.policy.direction as 'inbound'|'outbound'}))

  if(rules.some(rule=>isProdatDateEventField(input.policy.code,rule.fieldNumber??'')))issues.push(...validateProdatDateEvents({code:input.policy.code,rawSegments:input.rawSegments??[],una:input.una,facts:input.policy.prodatDependentFacts,direction:input.policy.direction as 'inbound'|'outbound'}))

  if((input.policy.direction!=='inbound'||input.policy.code==='Z13')&&rules.some(rule=>isReportingPermissionField(input.policy.code,rule.fieldNumber??'')))issues.push(...validateProdatReportingPermission({code:input.policy.code,rawSegments:input.rawSegments??[],una:input.una,facts:input.policy.prodatDependentFacts,direction:input.policy.direction as 'inbound'|'outbound',reportingContext:input.reportingContext}))

  if(input.policy.direction!=='inbound'&&rules.some(rule=>isMeterChangeField(input.policy.code,rule.fieldNumber??'')))issues.push(...validateProdatMeterChange({code:input.policy.code,rawSegments:input.rawSegments??[],una:input.una,facts:input.policy.prodatDependentFacts,direction:input.policy.direction as 'inbound'|'outbound',applicationReference:input.policy.applicationReference}))

  if((input.policy.direction!=='inbound'||input.policy.prodatDependentFacts?.deathStatus)&&rules.some(rule=>rule.fieldNumber==='310')){
    const result=evaluateProdatDeathStatus({code:input.policy.code,rawSegments:input.rawSegments??[],una:input.una,facts:input.policy.prodatDependentFacts,direction:input.policy.direction as 'inbound'|'outbound'})
    issues.push(...result.issues);sourceFunctionConditions=result.objectConditions
  }

  if(input.policy.direction!=='inbound'&&rules.some(rule=>isGasApplicabilityField(input.policy.code,rule.fieldNumber??'')))issues.push(...validateProdatGasApplicability({code:input.policy.code,rawSegments:input.rawSegments??[],una:input.una,facts:input.policy.prodatDependentFacts,direction:input.policy.direction as 'inbound'|'outbound',applicationReference:input.policy.applicationReference,fields:rules.map(rule=>rule.fieldNumber??'')}))

  const dependentByField = new Map(
    input.policy.prodatDependentConditions.map((condition) => [condition.fieldNumber, condition] as const),
  )

  for (const rule of rules.filter((candidate) => candidate.requirement === 'dependent')) {
    const fieldNumber = String(rule.fieldNumber ?? '').trim()
    if(isGasApplicabilityField(input.policy.code,fieldNumber))continue
    if(fieldNumber==='310')continue
    if(isMeterChangeField(input.policy.code,fieldNumber))continue
    if(isReportingPermissionField(input.policy.code,fieldNumber)||isProdatDateEventField(input.policy.code,fieldNumber))continue
    if(INVOICEE_FIELDS.includes(fieldNumber)) continue
    if(fieldNumber==='229' && END_USER_ADDRESS_CODES.includes(input.policy.code)) continue
    if (input.policy.code === 'Z14' && input.policy.direction === 'outbound' && isZ14DependentField(fieldNumber)) continue
    if (register.handledFields.has(fieldNumber) || prodatSourceSubtypeRule(input.policy.code, fieldNumber)
      || isSourceBoundEndUserField(input.policy.code, fieldNumber)
      || isSourceBoundOptionalInstallationField(input.policy.code, fieldNumber)) continue
    // D02/D03. The sender selects NAD+IT per object. Its renderer
    // writes each available field independently. The selected party
    // is validated in validateProdatOptionalInstallationPolicy above.
    if (input.policy.direction === 'outbound' && input.policy.guide?.guideRevision === '27-A'
      && (fieldNumber === '235' || fieldNumber === '236')
      && ['Z01','Z03','Z08'].includes(input.policy.code)) continue
    // P27 p23, R44.3 D02/D03. Only the sender knows availability.
    // The receiver checks supplied values on their own NAD+IT in baseRules.
    // Missing postal information alone is not a reason for a negative ACK.
    if (input.policy.direction === 'inbound' && input.policy.guide?.guideRevision === '27-A'
      && (fieldNumber === '235' || fieldNumber === '236')
      && ['Z02', 'Z04', 'Z05', 'Z06', 'Z14'].includes(input.policy.code)) continue
    const condition = dependentByField.get(fieldNumber)

    if (!condition) {
      issues.push({
        severity: 'error',
        blocking: true,
        prodatDiagnostic:prodatLocalDiagnostic('internal','PRODAT:dependent-condition-policy','Executable source condition absent'),
        code: 'PRODAT_DEPENDENT_CONDITION_MISSING',
        title: 'PRODAT D-villkor saknas',
        description: `Fält ${fieldNumber || rule.fieldKey} är D i den canonicala matrisen men saknar exekverbart villkor.`,
        fieldPath: rule.segmentPath,
      })
      continue
    }

    if (condition.status === 'undetermined') {
      issues.push({
        severity: 'error',
        blocking: true,
        prodatDiagnostic:prodatLocalDiagnostic('local_unknown',condition.id,'Receiver-local condition facts unknown'),
        code: 'PRODAT_DEPENDENT_CONDITION_UNDETERMINED',
        title: 'PRODAT D-villkor kan inte avgöras',
        description: `${condition.id} kan inte avgöras från källstyrda fakta; produktion ska blockeras i stället för att gissa.`,
        fieldPath: rule.segmentPath,
      })
      continue
    }

    if (condition.status === 'required' && !fieldRulePresent(rule, matrixInput)) {
      issues.push({
        severity: 'error',
        blocking: true,
        prodatDiagnostic:prodatFieldDiagnostic(fieldNumber,'missing',matrixInput,input.rawSegments??[],condition.id),
        code: rule.errorCodeIfMissing ?? 'PRODAT_DEPENDENT_FIELD_MISSING',
        title: 'Obligatoriskt PRODAT-fält saknas',
        description: `${condition.id} är required enligt ${condition.source.document}: ${condition.source.note}`,
        fieldPath: rule.segmentPath,
      })
    }
  }

  if(input.policy.direction==='inbound')issues.push(...validateReceivedZ14ReportingContext({code:input.policy.code,
    rawPayload:input.rawPayload,rawSegments:input.rawSegments,una:input.una,context:input.receivedReportingContext}))
  if(input.policy.direction==='inbound' && input.senderIssues?.length) issues.push(...senderIssuesToAnswer(settled(issues), input.senderIssues))
  if(input.policy.direction==='inbound' && input.policy.code==='Z04' && input.areaIssues) issues.push(...areaIssuesToAnswer(settled(issues), input.areaIssues))
  issues.splice(0,issues.length,...settled(issues))
  input.onApplicationObjects?.(projectProdatApplicationObjects({register:registerEvidence,issues,
    completeInvocation:input.scope!=='dependent_only' && input.policy.direction==='inbound'
      && canonicalProdat26AFieldRules(input.policy.code).every(expected=>input.policy.fieldRules.map(asRulebookFieldRule).some(rule=>rule.fieldNumber===expected.fieldNumber)),
  }))
  if(input.scope!=='dependent_only'&&input.policy.direction==='inbound'){
    const facet=projectProdatSourceFunctionObjects({register:registerEvidence,conditions:sourceFunctionConditions,context:input.sourceFunctionContext})
    if(facet)input.onSourceFunctionObjects?.(facet)
  }
  // Registrets fältregler (lib/ediel/prodat/mottagning/registerregler.ts): läge aktiv avvisar, läge logg mäter.
  if(input.scope!=='dependent_only'&&tidpunkt&&(input.policy.direction==='inbound'||input.policy.direction==='outbound')){
    const regelutfall=evaluateProdatFaltregler({code:input.policy.code,subtype:input.policy.subtype,rawSegments:input.rawSegments??[],una:input.una,at:tidpunkt,
      riktning:input.policy.direction==='inbound'?'tar_emot':'skickar'})
    issues.push(...settled(regelutfall.issues))
    input.onRegelutfall?.(regelutfall.utfall)
  }
  return issues
}

function energySharingReasonSelectedByPolicy(policy:{subtype?:string|null;transactionReasonCode?:string|null},issue:{code:string;prodatDiagnostic?:unknown}):boolean{
  if(issue.code!=='PRODAT_TRANSACTION_REASON_INVALID'||policy.subtype!==PRODAT_ENERGY_SHARING_SUBTYPE||!policy.transactionReasonCode)return false
  const evidence=(issue.prodatDiagnostic as {failureEvidence?:Array<{locator?:string;content?:string}>}|undefined)?.failureEvidence
  return Array.isArray(evidence)&&evidence.length>0&&evidence.every(entry=>entry.locator==='CCI++Z13/CAV'&&entry.content===policy.transactionReasonCode)
}
