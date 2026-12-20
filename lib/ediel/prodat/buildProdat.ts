import { resolveProdatSourceSubtypeRequirement } from './prodatSubtypeRequirement'
import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { faltkrav } from '@/lib/ediel/rulebook/faltkrav'
import {validateProdatGasApplicability} from '@/lib/ediel/rulebook/prodatGasApplicabilityPolicy'
import {projectDeathStatus} from './prodatDeathStatus'
import {validateProdatDeathStatus} from '@/lib/ediel/rulebook/prodatDeathStatusPolicy'
import {validateProdatMeterChange} from '@/lib/ediel/rulebook/prodatMeterChangePolicy'
import {validateProdatReportingPermission} from '@/lib/ediel/rulebook/prodatReportingPermissionPolicy'
import type {ExpectedContext} from './prodatReportingPermissionContext'
import {validateProdatDateEvents} from '@/lib/ediel/rulebook/prodatDateEventPolicy'
import {validateProdatInvoicee} from '@/lib/ediel/rulebook/prodatInvoiceePolicy'
import {assertInvoiceeOwnership} from './prodatInvoicee'
import type {ProdatEngineInvoiceeContext} from './types'
import {validateProdatEndUserAddress} from '@/lib/ediel/rulebook/prodatEndUserAddressPolicy'
import {createProdatRegisterEvidence,type ProdatRegisterEvidence} from './prodatRegisterEvidence'
import {assertProdatAddressOwnership} from './prodatEndUserAddress'
import { validateProdatZ14Policy, z14DependentRules } from '@/lib/ediel/rulebook/prodatZ14Policy'
import { optionalInstallationRules, validateProdatOptionalInstallationPolicy } from '@/lib/ediel/rulebook/prodatOptionalInstallationPolicy'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'
import { prodatRegisterTokens } from '@/lib/ediel/prodat/prodatRegisterFields'
import { parseUna } from '@/lib/ediel/core/una'
import { prodatEndUserWireSubtype, validateProdatEndUserPolicy } from '@/lib/ediel/rulebook/prodatEndUserPolicy'
import { renderProdatRegisterObject } from '@/lib/ediel/prodat/render/registers'
import { prodatObjectIdentityAgency, type ProdatMeterRegisterInput } from '@/lib/ediel/prodat/prodatRegisterInput'
import type { ProdatDependentConditionFacts } from '@/lib/ediel/prodat/prodatDependentConditionEngine'
import { buildProdatDateSegments, resolveProdatDateInputs } from '@/lib/ediel/prodat/render/dateSegments'
import { isProdatFieldInInapplicableParent } from '@/lib/ediel/prodat/prodatParentApplicability'
import { outboundBirthDate, prodatBalanceResponsibleSegment, prodatPartySegment, prodatInvoiceeNadSegment, prodatCustomerNadSegment, prodatInstallationNadSegment } from '@/lib/ediel/prodat/render/segments'
import { canonicalProdat26AFieldRules, PRODAT_26A_FIELD_MATRIX, PRODAT_26A_MESSAGE_CODES } from '@/lib/ediel/prodat/prodatFaltPlacering'
import { renderProdatDocumentHeader } from '@/lib/ediel/prodat/prodatDocumentFields'
import { serializeEdifact, escapeEdifactValue } from '@/lib/ediel/core/edifactSerializer'
import { canonicalAckRequirementsForFamilyCode } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { generateEdielInterchangeReference, generateEdielTransactionReference } from '@/lib/ediel/core/referenceGenerator'
import { validateRouteDeclaredApplicationReference } from '@/lib/ediel/core/applicationReferenceResolver'
import { validateProdat } from '@/lib/ediel/prodat/validateProdat'
import { isSupportedProdatBusinessCode, type SupportedProdatBusinessCode } from '@/lib/ediel/prodat/prodatFieldRules'
import { selectRulebookVersion } from '@/lib/ediel/rulebook/versionSelector'
import { prodatMessageTypeToken } from '@/lib/ediel/prodat/registry'

export type BuildProdatMessageInput = {
  companyId: string
  role: 'supplier' | 'energy_service_company' | string
  businessCode: string
  transactionSubtype?: string | null
  sender: { edielId: string; subAddress?: string | null }
  receiver: { edielId: string; subAddress?: string | null }
  /** Legal NAD parties may differ from the technical UNB gateway. NAD+FR is
   * always the legal sender; the UNB sender is never a substitute. */
  legalSenderId: string
  legalReceiverId?: string | null
  legalSenderCountry?: string | null
  legalReceiverCountry?: string | null
  meteringPoint?: { id?: string | null; gridArea?: string | null; identityAgency?: '9' | '89' } | null
  registers?: readonly ProdatMeterRegisterInput[]
  objects?: readonly BuildProdatObjectInput[]
  invoicee?: ProdatEngineInvoiceeContext | null
  reportingContext?:ExpectedContext
  dependentConditionFacts?: ProdatDependentConditionFacts
  customer?: {
    id?: string | null; name?: string | null; identity?: string | null
    identityQualifier?: string | null; idAgency?: '89' | '260'; country?: string | null
    nameLines?: readonly string[]; address?: string | null; addressLines?: readonly string[]
    city?: string | null; postalCode?: string | null
  } | null
  /** Z14 positive-response installation parent (P26.A p22). */
  installation?: { address?: string | null; addressLines?: readonly string[]; idAgency?: '9' | '89'; city?: string | null; postalCode?: string | null; country?: string | null } | null
  gridOwner?: { edielId?: string | null; name?: string | null } | null
  brp?: { edielId?: string | null } | null
  dates?: Record<string, string | null | undefined>
  references?: Record<string, string | null | undefined>
  codedAttributes?: Record<string, string | null | undefined>
  requestAck?: boolean
  environment: 'test' | 'production' | string
  routeProfileId?: string | null
  applicationReference?: string | null
  /** Sändningsdagen (Stockholm, ÅÅÅÅ-MM-DD). Registret väljer version efter den; utan värde gäller dagens datum. */
  referenceDate?: string | null
}

/** Object fields never fall through from another object or a root default. */
export type BuildProdatObjectInput = Pick<BuildProdatMessageInput, 'meteringPoint' | 'customer' | 'gridOwner' | 'brp' | 'dates' | 'references' | 'codedAttributes' | 'registers' | 'installation' | 'invoicee'>

export type BuiltProdatMessage = {
  rawEdifact: string
  businessCode: SupportedProdatBusinessCode
  applicationReference: string
  interchangeReference: string
  dateEventReadiness: 'unqualified' | 'not_applicable'
  reportingReadiness: 'unqualified' | 'not_applicable'
  registerEvidence: ProdatRegisterEvidence
  balancePartyEvidence: 'missing' | 'present' | 'not_applicable'
  validation: ReturnType<typeof validateProdat>
}

// P26/P27 C506/1154. XA identifies the sender in SG4/SG6, VC the contract in SG16.
// Check decoded data before escaping and before trimming could hide a control character.
function scopedReferences(
  input: BuildProdatMessageInput,
  references: BuildProdatMessageInput['references'],
  scope: 'sender' | 'line',
  referenceDate: string,
  subtype?: string | null,
): string[] {
  return Object.entries(references ?? {}).flatMap(([qualifier, value]) => {
    const key = qualifier.trim().toUpperCase()
    const row = PRODAT_26A_FIELD_MATRIX.find(r => r.referenceScope && r.segmentPath === 'RFF+' + key)
    if (row) {
      const field = row.fieldNumber
      const expectedScope = row.referenceScope
      if (scope === 'sender' && key !== 'XA' && key !== 'VC') return []
      // The single-object shorthand shares a references map between the two levels.
      if (scope !== expectedScope && !input.objects) return []
      if (qualifier !== key || scope !== expectedScope) {
        throw new Error(`PRODAT RFF+${key} F${field} har fel nivå eller kvalificerare.`)
      }
      if (value == null) return []
      if (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f]/.test(value)) {
        throw new Error('PRODAT RFF har ogiltig längd eller otillåtna styrtecken.')
      }
      if (!value.trim()) return []
      const rule = faltkrav('PRODAT', input.businessCode, field, { at: referenceDate })
      const variant = resolveProdatSourceSubtypeRequirement({
        messageCode: input.businessCode.toUpperCase(), fieldNumber: field, subtype, market: 'electricity',
      })
      const length = Array.from(value).length
      const badArea = key === 'Z05' && (length !== 3 || /\s/.test(value))
      if (value !== value.trim() || length > (key === 'Z07' ? 25 : 35) || badArea ||
          rule === 'X' || rule === '-' || variant === 'forbidden' || field === '240' || field === '320') {
        throw new Error(`PRODAT ${input.businessCode.toUpperCase()}: RFF+${key} F${field} är ogiltig för denna profil.`)
      }
      return [`RFF+${key}:${escapeEdifactValue(value)}`]
    }
    if (scope === 'sender') return []
    if (/[\u0000-\u001f\u007f-\u009f]/.test(qualifier)) throw new Error('PRODAT RFF har ogiltig kvalificerare.')
    const clean = String(value ?? '').trim()
    return clean && !['messageReference','documentReference','transactionReference'].includes(qualifier) ? [`RFF+${escapeEdifactValue(qualifier)}:${escapeEdifactValue(clean)}`] : []
  })
}

function codedAttributeSegments(attributes: BuildProdatMessageInput['codedAttributes'], businessCode: string): string[] {
  return Object.entries(attributes ?? {}).flatMap(([code, value]) => {
    const clean = String(value ?? '').trim()
    const messageIndex = PRODAT_26A_MESSAGE_CODES.findIndex(value => value === businessCode)
    const descriptor = PRODAT_26A_FIELD_MATRIX.find(row => row.segmentPath === `CCI++${code}/CAV` && row.requirements[messageIndex] !== '-')
    if (!clean) return []
    if (!descriptor) throw new Error('prodat_coded_attribute_not_allowed')
    return [`CCI++${escapeEdifactValue(code)}`, `CAV+${':'.repeat(descriptor.cavComponent ?? 0)}${escapeEdifactValue(clean)}`]
  })
}

function requireLegalSender(input: BuildProdatMessageInput): string {
  const legalSenderId = input.legalSenderId?.trim()
  if (!legalSenderId) throw new Error(`prodat_legal_sender_required:${input.businessCode.toUpperCase()}`)
  return legalSenderId
}

function requireLegalReceiver(input: BuildProdatMessageInput): string {
  // Retain omitted fixture values only for the test catalogue.
  const id = input.environment === 'test' && input.legalReceiverId === undefined
    ? input.receiver.edielId : input.legalReceiverId
  if (typeof id !== 'string' || !id.trim() || id !== id.trim()) {
    throw new Error('prodat_legal_receiver_required:' + input.businessCode.toUpperCase())
  }
  return id
}

export function buildProdatMessage(input: BuildProdatMessageInput): BuiltProdatMessage {
  const businessCode = input.businessCode.toUpperCase()
  if (!isSupportedProdatBusinessCode(businessCode)) {
    throw new Error(`PRODAT ${businessCode} stöds inte av buildProdatMessage.`)
  }

  if (input.dependentConditionFacts?.market === 'gas') {
    throw new Error('PRODAT för gas får inte byggas med elprofil.')
  }
  const messageReference = input.references?.messageReference ?? '1'
  const documentReference =
    input.references?.documentReference ??
    input.references?.transactionReference ??
    generateEdielTransactionReference(businessCode)
  const interchangeReference = generateEdielInterchangeReference('UNB')
  const reference = validateRouteDeclaredApplicationReference({
    companyRole: input.role,
    actorRole: input.role === 'energy_service_company' ? 'DGI' : 'DDQ',
    messageFamily: 'PRODAT',
    businessCode,
    transactionSubtype: input.transactionSubtype ?? null,
    environment: input.environment,
    sender: input.sender.edielId,
    receiver: input.receiver.edielId,
    routeProfile: { applicationReference: input.applicationReference },
  })
  if (!reference.ok) throw new Error(reference.reason ?? 'Felaktig Application Reference')
  const applicationReference = reference.policyApplicationReference

  const headerDates = resolveProdatDateInputs(businessCode, input.transactionSubtype, input.dates ?? {})
  const dates = buildProdatDateSegments(businessCode, input.transactionSubtype, { ...headerDates, birthDate: null })
  const codeIndex = PRODAT_26A_MESSAGE_CODES.findIndex(code => code === businessCode)
  const endUserAllowed = codeIndex >= 0 && PRODAT_26A_FIELD_MATRIX.find(row => row.fieldNumber === 'END_USER_GROUP')?.requirements[codeIndex] !== '-'
    && (['Z06', 'Z09', 'Z14'].includes(businessCode) || !isProdatFieldInInapplicableParent({ messageCode: businessCode, subtype: input.transactionSubtype, fieldNumber: 'END_USER_GROUP' }))

  const referenceDate = input.referenceDate?.trim() || currentStockholmCalendarDate()
  const senderReferences = scopedReferences(input, input.references, 'sender', referenceDate)
  const objects = input.objects ?? [input]
  if (!objects.length) throw new Error('prodat_register_objects_empty')
  const balanceField = canonicalProdat26AFieldRules(businessCode, { at: referenceDate })
    .find(row => row.fieldNumber === '262')
  let balancePartyEvidence: BuiltProdatMessage['balancePartyEvidence'] = 'not_applicable'
  // Only isolated segment tests may omit the entire source. Partial lists never qualify.
  const isolatedDraft = input.environment === 'test' && input.brp === undefined
    && objects.every(object => object.brp === undefined)
  let nextLineSequence = 1
  const identities = new Set<string>()
  const objectSegments = objects.flatMap((object, index) => {
    const id = object.meteringPoint?.id?.trim()
    const agency = prodatObjectIdentityAgency(object.meteringPoint?.identityAgency)
    const identity = JSON.stringify([id,agency])
    if (id && identities.has(identity)) throw new Error('prodat_register_object_repeated_use_one_inventory')
    if (id) identities.add(identity)
    const customerId = object.customer?.identity ?? object.customer?.id
    const attributes = codedAttributeSegments(object.codedAttributes, businessCode)
    if(!object.codedAttributes?.Z17)attributes.push(...projectDeathStatus({code:businessCode,reason:object.codedAttributes?.Z13,installation:{id:id??'',agency},selection:input.dependentConditionFacts?.deathStatus}))
    const objectSubtype = ['Z06', 'Z09', 'Z14'].includes(businessCode)
      ? prodatEndUserWireSubtype(businessCode, prodatRegisterTokens(attributes), parseUna(null)) : input.transactionSubtype
    const area = object.meteringPoint?.gridArea
    if (area && object.references?.Z05) throw new Error('RFF+Z05 har två källor på samma objekt.')
    const references = area ? { ...object.references, Z05: area } : object.references
    const referenceSubtype = businessCode === 'Z04' || businessCode === 'Z03'
      ? prodatEndUserWireSubtype(businessCode, prodatRegisterTokens(attributes), parseUna(null)) ?? objectSubtype
      : objectSubtype
    const lineReferences = scopedReferences(input, references, 'line', referenceDate, referenceSubtype)
    if (businessCode === 'Z03' && (referenceSubtype === 'L' || input.transactionSubtype?.trim().toUpperCase() === 'L')) {
      for (const row of PRODAT_26A_FIELD_MATRIX) {
        if (row.referenceScope !== 'line' || faltkrav('PRODAT', businessCode, row.fieldNumber, { at: referenceDate }) !== 'R') continue
        if (!lineReferences.some(segment => segment.startsWith(row.segmentPath + ':'))) {
          throw new Error(`PRODAT Z03: ${row.segmentPath} F${row.fieldNumber} saknas på objekt ${index + 1}.`)
        }
      }
    }
    const objectEndUserAllowed = endUserAllowed && !isProdatFieldInInapplicableParent({
      messageCode:businessCode,subtype:objectSubtype,fieldNumber:'END_USER_GROUP',
    })
    const dateSubtype = ['Z14','Z09'].includes(businessCode) ? objectSubtype : input.transactionSubtype
    const objectDateInputs = resolveProdatDateInputs(businessCode,dateSubtype,object.dates ?? {})
    objectDateInputs.birthDate = outboundBirthDate(input.environment, businessCode, objectSubtype, objectDateInputs.birthDate)
    const objectDates = buildProdatDateSegments(businessCode,dateSubtype,objectDateInputs)
    const balanceAllowed = balanceField && balanceField.requirement !== 'forbidden'
      && !isProdatFieldInInapplicableParent({ messageCode: businessCode, subtype: referenceSubtype, fieldNumber: '262' })
    const balanceId = object.brp?.edielId
    if (balanceAllowed && balanceId && (balanceId.trim() !== balanceId || balanceId.length > 35)) {
      throw new Error('prodat_balance_responsible_invalid')
    }
    if (balanceAllowed && balanceId) balancePartyEvidence = 'present'
    if (balanceAllowed && balanceField.requirement === 'required' && !balanceId) {
      if (!isolatedDraft) throw new Error('Obligatoriskt fält 262 (balance_responsible) saknas för objektet.')
      balancePartyEvidence = 'missing'
    }
    const rows = [
      id ? `LIN+1++${escapeEdifactValue(id)}:::${agency}` : 'LIN+1',
      ...objectDates.line,
      ...attributes,
      ...lineReferences,
      objectEndUserAllowed && customerId ? prodatCustomerNadSegment({
        customerId,customerIdCodeListQualifier:object.customer?.identityQualifier,idAgency:object.customer?.idAgency,
        customerName:object.customer?.name ?? '',nameLines:object.customer?.nameLines,country:object.customer?.country,
        address:object.customer?.address,addressLines:object.customer?.addressLines,
        city:object.customer?.city,postalCode:object.customer?.postalCode,
      }) : null,
      object.invoicee ? prodatInvoiceeNadSegment({customerId:object.invoicee.id,customerIdCodeListQualifier:object.invoicee.idCodeListQualifier,idAgency:object.invoicee.idAgency,customerName:object.invoicee.name,nameLines:object.invoicee.nameLines,address:object.invoicee.address,addressLines:object.invoicee.addressLines,city:object.invoicee.city,postalCode:object.invoicee.postalCode,country:object.invoicee.country}) : null,
      ((['Z01', 'Z03', 'Z08'].includes(businessCode)) || (businessCode === 'Z14' && objectSubtype !== 'N')) && object.installation
        ? prodatInstallationNadSegment({meterPointId:id ?? '',...object.installation,
          ...(['Z01', 'Z03', 'Z08'].includes(businessCode) ? {idAgency:object.installation.idAgency ?? agency} : {})}) : null,
      balanceAllowed && balanceId ? prodatBalanceResponsibleSegment(balanceId) : null,
    ].filter((segment): segment is string => segment !== null)
    const expanded = renderProdatRegisterObject({code:businessCode,segments:rows,registers:object.registers,firstLineSequence:nextLineSequence})
    nextLineSequence = expanded.nextLineSequence
    return expanded.segments
  })
  const businessSegments = [
    renderProdatDocumentHeader({ code: businessCode, documentId: documentReference, acknowledgement: input.requestAck === false ? 'NA' : 'AB' }),
    ...dates.header,
    prodatPartySegment('FR', requireLegalSender(input), input.legalSenderCountry ?? 'SE'),
    ...senderReferences,
    prodatPartySegment('DO', requireLegalReceiver(input), input.legalReceiverCountry ?? 'SE'),
    ...objectSegments,
  ]

  const ack = canonicalAckRequirementsForFamilyCode({ family: 'PRODAT', code: businessCode })
  const rawEdifact = serializeEdifact({
    acknowledgementRequest: ack.requiresContrl,
    sender: input.sender.edielId,
    senderSubAddress: input.sender.subAddress ?? null,
    receiver: input.receiver.edielId,
    receiverSubAddress: input.receiver.subAddress ?? null,
    applicationReference,
    interchangeReference,
    messageReference: String(messageReference),
    messageTypeToken: prodatMessageTypeToken(selectRulebookVersion({ family: 'PRODAT', code: businessCode, referenceDate }).selectedVersion),
    businessSegments,
    testIndicator: input.environment === 'production' ? 0 : 1,
  })
  assertInvoiceeOwnership(input.dependentConditionFacts?.invoiceeObjects,{companyId:input.companyId,code:businessCode})
  const invoiceeFailures=[...validateProdatGasApplicability({code:businessCode,rawSegments:businessSegments,facts:input.dependentConditionFacts,applicationReference}),...validateProdatDeathStatus({code:businessCode,rawSegments:businessSegments,facts:input.dependentConditionFacts}),...validateProdatMeterChange({code:businessCode,rawSegments:businessSegments,facts:input.dependentConditionFacts,applicationReference}),...validateProdatReportingPermission({code:businessCode,rawSegments:businessSegments,facts:input.dependentConditionFacts,reportingContext:input.reportingContext}),...validateProdatDateEvents({code:businessCode,rawSegments:businessSegments,facts:input.dependentConditionFacts}),...validateProdatInvoicee({code:businessCode,rawSegments:businessSegments,facts:input.dependentConditionFacts})]
  const validation = validateProdat(rawEdifact,{registerFacts:input.dependentConditionFacts,requireRegisterConditions:true})
  validation.issues.push(...invoiceeFailures.map(f=>({severity:'error' as const,code:f.code,message:f.description})))
  if(invoiceeFailures.length)validation.ok=false
  // A generic builder must not label an E message valid after discarding its
  // required customer fields. Keep this bounded UD check out of inbound parsing.
  if (['Z06', 'Z09'].includes(businessCode)) {
    const wire = tokenizeEdifact(rawEdifact)
    const failures = validateProdatEndUserPolicy({family:'PRODAT',code:businessCode,
      rawSegments:wire.segments.map(segment => segment.raw),una:wire.una}, canonicalProdat26AFieldRules(businessCode))
    validation.issues.push(...failures.map(failure => ({severity:'error' as const,code:failure.code,message:failure.description})))
    if (failures.length) validation.ok = false
  }

  if (businessCode === 'Z14') {
    const wire = tokenizeEdifact(rawEdifact)
    const failures = validateProdatZ14Policy({family:'PRODAT',code:businessCode,rawSegments:wire.segments.map(s=>s.raw),una:wire.una},z14DependentRules())
    validation.issues.push(...failures.map(failure=>({severity:'error' as const,code:failure.code,message:failure.description})))
    if (failures.length) validation.ok = false
  }

  if (['Z01', 'Z03', 'Z08'].includes(businessCode)) {
    const wire = tokenizeEdifact(rawEdifact)
    const failures = validateProdatOptionalInstallationPolicy({
      family: 'PRODAT', code: businessCode, rawSegments: wire.segments.map(segment => segment.raw), una: wire.una, mode: 'parse',
    }, optionalInstallationRules(businessCode))
    validation.issues.push(...failures.map(failure => ({severity:'error' as const,code:failure.code,message:failure.description})))
    if (failures.length) validation.ok = false
  }

  const addressWire=tokenizeEdifact(rawEdifact)
  assertProdatAddressOwnership(input.dependentConditionFacts?.endUserAddressObjects,{companyId:input.companyId,code:businessCode})
  const addressFailures=validateProdatEndUserAddress({code:businessCode,rawSegments:addressWire.segments.map(s=>s.raw),una:addressWire.una,facts:input.dependentConditionFacts})
  validation.issues.push(...addressFailures.map(f=>({severity:'error' as const,code:f.code,message:f.description})))
  if(addressFailures.length)validation.ok=false
  if (!validation.ok) {
    throw new Error(`PRODAT ${businessCode} kunde inte valideras: ${validation.issues.map((issue) => issue.message).join(' | ')}`)
  }

  return {
    rawEdifact,
    reportingReadiness:['Z13','Z14'].includes(businessCode)?'unqualified':'not_applicable',
    dateEventReadiness:['Z06','Z09','Z10'].includes(businessCode)?'unqualified':'not_applicable',
    registerEvidence:createProdatRegisterEvidence({code:businessCode,rawSegments:addressWire.segments.map(s=>s.raw),una:addressWire.una,facts:input.dependentConditionFacts}),
    businessCode,
    applicationReference,
    interchangeReference,
    balancePartyEvidence,
    validation,
  }
}
