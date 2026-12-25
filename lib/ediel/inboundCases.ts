import { createHash } from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {bindReceivedProdatApplicationObjects} from '@/lib/ediel/prodat/prodatApplicationObjectValidation'
import {isEvidenceRecord,isEvidenceUuid} from '@/lib/ediel/utilts/durableSourceDiscovery'
import {parseSourceReceiptInstant} from '@/lib/ediel/utilts/receivedSourceInventory'
import { parseProdatMessage, parsedProdatObjects } from '@/lib/ediel/prodat/parser'
import { registerCodeReview, requireRegisterInvestigations, type RegisterInvestigation } from '@/lib/ediel/prodat/registerCodes'
import { prodatRegisterFieldValue } from '@/lib/ediel/prodat/prodatRegisterFields'
import { greyFindingsAsInternalNotes } from '@/lib/ediel/prodat/prodatGreyFields'
import { prodatRegisterFaultLines } from '@/lib/ediel/prodat/prodatRegisterGroups'
import { validateProdatRegisterPayload } from '@/lib/ediel/rulebook/prodatRegisterPolicy'
import { prodatDateState, prodatDateValue } from '@/lib/ediel/prodat/prodatDateFields'
import { prodatDateToIsoDate } from '@/lib/ediel/prodat/render/dates'
import { readProdatParty } from '@/lib/ediel/prodat/prodatPartyFields'
import { isProdatFieldInInapplicableParent } from '@/lib/ediel/prodat/prodatParentApplicability'
import { prodatEndUserWireSubtype } from '@/lib/ediel/rulebook/prodatEndUserPolicy'
import { resolveProdatSourceSubtypeRequirement } from '@/lib/ediel/prodat/prodatSubtypeRequirement'
import { canonicalProdatBusinessProjectionFieldIsForbidden, type CanonicalProdatBusinessProjectionField } from '@/lib/ediel/rulebook/canonicalEdielFacade'
import { prodatReferenceValue } from '@/lib/ediel/prodat/prodatReferenceFields'
import { postgrestEqAny } from '@/lib/ediel/matching/postgrestFilter'
import { prodatCharacteristicValue } from '@/lib/ediel/prodat/prodatCharacteristicFields'
import { parseEdifactMessageFacts } from '@/lib/ediel/core/edifactSegments'
import { parseUna } from '@/lib/ediel/core/una'
// lib/ediel/inboundCases.ts

import { supabaseService } from '@/lib/supabase/service'
import { selectTenantGridOwnerIdForGridArea, selectTenantUsableGridOwners } from '@/lib/grid-owners/platformGridOwnerResolver'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { receiveProductionAfterApproval } from '@/lib/ediel/production/productionReceipt'
import { createEdielMessageEvent, getEdielMessageById, linkEdielMessage } from '@/lib/ediel/db'
import {readReceivedProdatApplicationObjects} from '@/lib/ediel/core/receivedProdatApplicationObjects'
import {readReceivedProdatFinalResponsePlan} from '@/lib/ediel/core/receivedProdatFinalResponsePlan'
import {approveSafeMasterdataChanges} from '@/lib/ediel/safeApplyReview'
import {isReceivedProdatMeterExchangeRefusal} from '@/lib/ediel/sources/receivedProdatMeterExchangeApplyGuard'
import {createReceivedProdatStructuralAcks} from '@/lib/ediel/flows/receivedProdatStructuralAcks'
import {assertEdielTenantActor} from '@/lib/ediel/services/authorization'
import type { EdielMessageRow } from '@/lib/ediel/types'
import { describeProdatCaseType, edielCodeLabel } from '@/lib/ediel/codeLabels'
import { legacyPlanDirection, legacyProdatCaseType, legacyProductCodeLabel } from '@/lib/ediel/prodat/legacyObjectPlanShape'
import { PRODAT_DIRECTION_ERRORS, pointsWithOwnId, resolveProdatDirection, storedPointDirection, type ProductDirection } from '@/lib/ediel/prodat/productDirection'
import { canonicalIdempotencyKey, onboardCustomerGraph, type CanonicalOnboardingCommand, type CanonicalOnboardingSuccess } from '@/lib/customers/canonicalOnboarding'
import { createTenantContext } from '@/lib/tenant/context'

type JsonRecord = Record<string, unknown>
type ScopedSelect = ReturnType<ReturnType<typeof supabaseService.from>['select']>
type ScopedUpdate = ReturnType<ReturnType<typeof supabaseService.from>['update']>

export type EdielInboundCaseStatus =
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'applied'
  | 'failed'

export type EdielInboundCaseActionMode =
  | 'create_new_customer'
  | 'update_existing_customer'
  | 'link_existing_only'

export type EdielInboundCaseRow = {
  id: string
  company_id: string | null
  ediel_message_id: string
  case_type: string
  message_family: string
  message_code: string
  transaction_type: string | null
  status: EdielInboundCaseStatus
  customer_id: string | null
  site_id: string | null
  metering_point_id: string | null
  match_confidence: number | null
  parsed_customer: JsonRecord
  parsed_site: JsonRecord
  parsed_metering_point: JsonRecord
  parsed_contract: JsonRecord
  parsed_production: JsonRecord
  proposed_action: JsonRecord
  review_decision: JsonRecord | null
  reviewed_by: string | null
  reviewed_at: string | null
  applied_at: string | null
  failure_reason: string | null
  created_at: string
  updated_at: string
  created_by: string | null
  updated_by: string | null
}

export type ParsedInboundProdat = {
  caseType: string
  transactionType: string | null
  customer: JsonRecord
  site: JsonRecord
  meteringPoint: JsonRecord
  contract: JsonRecord
  production: JsonRecord
  proposedAction: JsonRecord
}

function trimOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function normalizeUpper(value: unknown): string | null {
  const trimmed = trimOrNull(value)
  return trimmed ? trimmed.toUpperCase() : null
}

function normalizeDigits(value: unknown): string | null {
  const trimmed = trimOrNull(value)
  if (!trimmed) return null
  const digits = trimmed.replace(/\D/g, '')
  return digits || trimmed
}

function edifactDateToIsoDate(value: unknown): string | null {
  return prodatDateToIsoDate(typeof value === 'string' ? value : null)
}
function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const trimmed = trimOrNull(value)
  if (!trimmed) return null
  const parsed = Number(trimmed.replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : null
}

function valueFromParsed(payload: JsonRecord, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = trimOrNull(payload[key])
    if (value) return value
  }
  return null
}

function buildInternalNotes(parsed: ParsedInboundProdat, productCodeLabel = (code: string): string => edielCodeLabel('product_code', code)): string {
  const rows = [
    'Skapad via Ediel inbound staging efter admin-godkännande.',
    `Case: ${parsed.caseType}`,
    parsed.production.productCode
      ? `Produkt: ${productCodeLabel(String(parsed.production.productCode))}`
      : null,
    parsed.production.referenceToMeteringPoint
      ? `Referens till mätpunkt: ${String(parsed.production.referenceToMeteringPoint)}`
      : null,
    parsed.meteringPoint.meteringMethod
      ? `Mätmetod: ${edielCodeLabel('metering_method', String(parsed.meteringPoint.meteringMethod))}`
      : null,
    parsed.meteringPoint.settlementMethod
      ? `Avräkningsmetod: ${edielCodeLabel('settlement_method', String(parsed.meteringPoint.settlementMethod))}`
      : null,
  ].filter(Boolean)

  return rows.join('\n')
}

function prodatBusinessFieldIsForbidden(messageCode: string, subtype: unknown, fieldNumber: CanonicalProdatBusinessProjectionField): boolean {
  return canonicalProdatBusinessProjectionFieldIsForbidden(messageCode, fieldNumber)
    || resolveProdatSourceSubtypeRequirement({messageCode, subtype, fieldNumber}) === 'forbidden'
}

export function parseInboundProdatBusinessData(message: EdielMessageRow, object?: {meteringPointId:string;identityAgency:string}): ParsedInboundProdat {
  return projectInboundProdatBusinessData(message, object, 'strict')
}

// GR.15: when staging or applying an inbound Z04 we already check the register
// structure for the full source. A valid chain can retain a bad 258. Its rows
// are selected by physical order and identity, never by the received index.
function projectInboundProdatBusinessData(
  message: EdielMessageRow,
  object: {meteringPointId:string;identityAgency:string} | undefined,
  purpose: 'strict' | 'case',
): ParsedInboundProdat {
  const payload = message.parsed_payload ?? {}
  const source = parseProdatMessage(message)
  const allObjects = parsedProdatObjects(source)
  const objects = object ? allObjects.filter(row => row.meteringPointId === object.meteringPointId && row.identityAgency === object.identityAgency) : allObjects
  const usePhysicalOrder = purpose === 'case' && message.direction === 'inbound' && message.message_family === 'PRODAT'
    && message.message_code === 'Z04' && source.messageCode === 'Z04'
  if (object && (objects.length !== 1 || !objects[0].validRegisterChain || !message.raw_payload?.trim()
    || (!usePhysicalOrder && prodatRegisterFaultLines(message.raw_payload).has(objects[0].registers[0].sourceOrder)))) {
    throw new Error('PRODAT_OBJECT_SELECTION_INVALID')
  }
  const selectedLine = object ? objects[0].registers[0] : source.lineItems[0]
  const facts = parseEdifactMessageFacts(message.raw_payload)
  const hasWireSource = Boolean(message.raw_payload?.trim())
  const sourceSegments = facts.lineItems[selectedLine?.sourceOrder ?? 0]?.effectiveSegments ?? []
  // Persisted legacy projections must not override or fill absent wire fields.
  // Retain their fallback only when this record has no EDIFACT source at all.
  const characteristic = (field: string, ...fallbackKeys: string[]): string | null => hasWireSource
    ? prodatCharacteristicValue(field, sourceSegments, parseUna(message.raw_payload))
    : valueFromParsed(payload, ...fallbackKeys)
  const reference = (field: string, ...fallbackKeys: string[]): string | null => hasWireSource
    ? prodatReferenceValue(field, sourceSegments, parseUna(message.raw_payload))
    : valueFromParsed(payload, ...fallbackKeys)
  const una = parseUna(message.raw_payload)
  const messageCode = hasWireSource ? facts.messageCode ?? '' : String(message.message_code)
  // Incoming national extras remain in raw/register evidence, but cannot
  // supply customer matching, staging or subsequent onboarding fields.
  const incomingWire = hasWireSource && message.direction === 'inbound'
  const sourceSubtype = prodatEndUserWireSubtype(messageCode, sourceSegments, una)
  const ignoredCanonicalField = (fieldNumber: CanonicalProdatBusinessProjectionField): boolean => incomingWire
    && prodatBusinessFieldIsForbidden(messageCode, sourceSubtype, fieldNumber)
  const ignoredUd = ignoredCanonicalField('END_USER_GROUP') || (incomingWire
    && isProdatFieldInInapplicableParent({ messageCode,
      subtype: sourceSubtype, fieldNumber: 'END_USER_GROUP' }))
  const ignoredIt = ignoredCanonicalField('INSTALLATION_GROUP') || (incomingWire
    && isProdatFieldInInapplicableParent({ messageCode, subtype: sourceSubtype, fieldNumber: 'INSTALLATION_GROUP' }))
  const ignoredReference = ignoredCanonicalField('319')
  const ignoredBirthDate = ignoredCanonicalField('249')
  const ignoredBusinessScalar = (fieldNumber: '261' | '306' | '212'): boolean => ignoredCanonicalField(fieldNumber)
  const ud = readProdatParty('UD', ignoredUd ? [] : sourceSegments, una)
  const it = readProdatParty('IT', ignoredIt ? [] : sourceSegments, una)
  const balanceResponsible = readProdatParty('Z02', ignoredCanonicalField('262') ? [] : sourceSegments, una)
  const partyValue = (value: string | null, ...fallbackKeys: string[]): string | null => hasWireSource
    ? value : valueFromParsed(payload, ...fallbackKeys)
  const meterPointId = hasWireSource ? selectedLine?.meteringPointId ?? null
    : valueFromParsed(payload, 'meterPointId', 'meteringPointId', 'installationId', 'facilityId')
  const contractStart = hasWireSource ? prodatDateValue('210', sourceSegments, una)
    : valueFromParsed(payload, 'contractStartDate', 'contract_start_date', 'startDate')
  const transactionType =
    characteristic('223', 'reasonForTransaction', 'reason_for_transaction', 'transactionType')
  const meteringMethod =
    ignoredCanonicalField('217') ? null : characteristic('217', 'meteringMethod', 'metering_method')
  const productCode =
    ignoredCanonicalField('242') ? null : characteristic('242', 'productCode', 'product_code')
  // 513 belongs to Z14 and is only read from the original.
  const installationType = hasWireSource && messageCode === 'Z14' && resolveProdatSourceSubtypeRequirement({ messageCode, subtype: sourceSubtype, fieldNumber: '513' }) !== 'forbidden'
    ? prodatCharacteristicValue('513', sourceSegments, una) : null
  const { direction, issue: directionIssue } = resolveProdatDirection({ productCode, reasonForTransaction: transactionType, installationType })
  const settlementMethod =
    ignoredCanonicalField('254') ? null : characteristic('254', 'settlementMethod', 'settlement_method')
  const installationStatus =
    ignoredBusinessScalar('306') ? null : characteristic('306', 'installationStatus', 'installation_status')
  const annualEnergy =
    ignoredCanonicalField('213') ? null : numberOrNull(hasWireSource ? selectedLine?.annualConsumption : valueFromParsed(payload, 'annualEnergy', 'estimatedAnnualEnergy', 'annual_consumption_kwh'))
  const referenceToMeteringPoint =
    ignoredReference ? null : reference('319', 'referenceToMeteringPoint', 'reference_to_metering_point')

  const customerId = partyValue(ud.id, 'customerId', 'endUserId')
  const customerIdQualifier =
    partyValue(ud.idQualifier, 'customerIdCodeListQualifier', 'end_user_id_code_list_qualifier')
  const customerName = partyValue(ud.name, 'customerName', 'endUserName')

  const isBusiness = customerIdQualifier === 'SE1'
  const isPerson = customerIdQualifier === 'SE2'
  // Keep unrecognised/distributor IDs as evidence, not invented national IDs.
  const nationalId = (!hasWireSource || ud.identityValid) && customerId && /^[0-9]+(?:[-+][0-9]+)?$/.test(customerId) ? normalizeDigits(customerId) : null
  const customer = {
    customerId,
    customerIdQualifier,
    customerIdLabel: edielCodeLabel('customer_id_qualifier', customerIdQualifier),
    customerType: isBusiness ? 'business' : isPerson ? 'private' : null,
    personalNumber: isPerson ? nationalId : null,
    orgNumber: isBusiness ? nationalId : null,
    birthDate: ignoredBirthDate ? null : hasWireSource ? prodatDateValue('249', sourceSegments, una) : valueFromParsed(payload, 'birthDate'),
    fullName: customerName,
    companyName: isBusiness ? customerName : null,
    firstName: !isBusiness ? customerName?.split(' ')[0] ?? null : null,
    lastName: !isBusiness ? customerName?.split(' ').slice(1).join(' ') || null : null,
    address: partyValue(ud.address, 'customerAddress'),
    postalCode: partyValue(ud.postalCode, 'customerPostalCode'),
    city: partyValue(ud.city, 'customerCity'),
    country: partyValue(ud.country, 'customerCountry'),
  }

  const site = {
    facilityId: meterPointId,
    siteName: meterPointId ? `Ediel ${meterPointId}` : 'Ediel inbound-anläggning',
    siteType: direction,
    street: partyValue(it.address, 'siteAddress', 'facilityAddress', 'installationAddress'),
    postalCode: partyValue(it.postalCode, 'sitePostalCode', 'facilityPostalCode'),
    city: partyValue(it.city, 'siteCity', 'facilityCity'),
    country: partyValue(it.country, 'siteCountry', 'facilityCountry'),
    gridAreaCode: ignoredCanonicalField('260') ? null : reference('260', 'gridAreaCode', 'networkAreaId'),
    annualEnergyKwh: annualEnergy,
    validityStartDate: ignoredCanonicalField('216') ? null : hasWireSource ? prodatDateValue('216', sourceSegments, una) : valueFromParsed(payload, 'validityStartDate'),
    contractStartDate: contractStart,
  }

  const meteringPoint = {
    meterPointId,
    identityAgency: selectedLine?.identityAgency ?? null,
    registers: objects[0]?.registers ?? [],
    observationLength: ignoredCanonicalField('508') ? null : hasWireSource ? prodatDateValue('508', sourceSegments, una) : valueFromParsed(payload, 'observationLength'),
    observationLengthFormat: ignoredCanonicalField('508') ? null : hasWireSource ? prodatDateState('508', sourceSegments, una).format : valueFromParsed(payload, 'observationLengthFormat'),
    firstMeterReadingDate: ignoredBusinessScalar('212') ? null : hasWireSource ? prodatDateValue('212', sourceSegments, una) : valueFromParsed(payload, 'firstMeterReadingDate'),
    referenceToMeteringPoint,
    meteringMethod,
    meteringMethodLabel: edielCodeLabel('metering_method', meteringMethod),
    meterNumber: ignoredCanonicalField('224') ? null : reference('224', 'meterNumber'),
    meterConstant: ignoredCanonicalField('214') ? null : numberOrNull(hasWireSource ? prodatRegisterFieldValue('214',sourceSegments,una) : valueFromParsed(payload,'meterConstant')),
    meterDigits: ignoredCanonicalField('218') ? null : numberOrNull(hasWireSource ? prodatRegisterFieldValue('218',sourceSegments,una) : valueFromParsed(payload,'meterDigits')),
    meterInterval: ignoredCanonicalField('259') ? null : hasWireSource ? prodatRegisterFieldValue('259',sourceSegments,una) : valueFromParsed(payload,'meterInterval'),
    resolution: numberOrNull(valueFromParsed(payload, 'resolution')),
    readingFrequency: ignoredCanonicalField('222') ? null : characteristic('222', 'readingFrequency'),
    measurementType: direction,
    gridOwnerEdielId: hasWireSource ? readProdatParty('FR', facts.rawSegments, una).id : valueFromParsed(payload, 'gridOwnerEdielId'),
  }

  const contract = {
    startDate: contractStart,
    agreementReference: ignoredBusinessScalar('261') ? null : reference('261', 'agreementReference'),
    balanceResponsibleId: partyValue(balanceResponsible.id, 'balanceResponsibleId'),
    gridAreaCode: ignoredCanonicalField('260') ? null : reference('260', 'gridAreaCode', 'networkAreaId'),
  }

  const production = {
    isMicroProduction: messageCode === 'Z04' && direction === 'production',
    direction,
    directionIssue,
    installationType,
    productCode,
    productCodeLabel: edielCodeLabel('product_code', productCode),
    settlementMethod,
    settlementMethodLabel: edielCodeLabel('settlement_method', settlementMethod),
    installationStatus,
    installationStatusLabel: edielCodeLabel('installation_status', installationStatus),
    referenceToMeteringPoint,
  }

  const caseType = describeProdatCaseType({
    messageCode,
    reasonForTransaction: transactionType,
    productCode,
    meteringMethod,
  })

  return {
    caseType,
    transactionType,
    customer,
    site,
    meteringPoint,
    contract,
    production,
    proposedAction: {
      objects,
      objectCount: objects.length,
      action: 'pending_admin_review',
      summary: 'Admin ska granska och godkänna innan kund/anläggning/mätpunkt skapas eller uppdateras.',
      labels: {
        messageCode: edielCodeLabel('prodat_code', messageCode),
        reasonForTransaction: edielCodeLabel('reason_for_transaction', transactionType),
        meteringMethod: edielCodeLabel('metering_method', meteringMethod),
        customerIdQualifier: edielCodeLabel('customer_id_qualifier', customerIdQualifier),
        productCode: edielCodeLabel('product_code', productCode),
        settlementMethod: edielCodeLabel('settlement_method', settlementMethod),
      },
    },
  }
}
type InboundPointCandidate = { id: string; site_id?: string | null; meter_point_id?: string | null; metering_point_id?: string | null; site_facility_id?: string | null; product_direction?: string | null; measurement_type?: string | null }

/** NY.61: the point's own id wins. A row found only through a reference column is another facility when it
 * measures fed-in energy, so a consumption id never resolves to the production point that refers to it. */
async function findPointForInboundId(companyId: string, meterPointId: string, direction: ProductDirection | null): Promise<{
  point: InboundPointCandidate | null
  opposite: InboundPointCandidate | null
}> {
  const { data, error } = await (tenantDb(companyId).from('metering_points')
    .select('id,site_id,meter_point_id,metering_point_id,site_facility_id,product_direction,measurement_type') as ScopedSelect)
    .or(postgrestEqAny(['meter_point_id', 'metering_point_id', 'ediel_reference', 'site_facility_id'], [], [meterPointId]))
    .limit(50)
  if (error) throw error
  const rows = (Array.isArray(data) ? data : []) as unknown as InboundPointCandidate[]
  const isOpposite = (row: InboundPointCandidate) => {
    const stored = storedPointDirection(row)
    return direction !== null && stored !== null && stored !== direction
  }
  const own = rows.find(row => row.meter_point_id === meterPointId) ?? rows.find(row => row.metering_point_id === meterPointId)
  if (own) return isOpposite(own) ? { point: null, opposite: own } : { point: own, opposite: null }
  const usable = pointsWithOwnId(rows, [meterPointId])
  return { point: usable.find(row => storedPointDirection(row) !== 'production' && !isOpposite(row)) ?? null, opposite: null }
}

const resolvedDirection = (production: JsonRecord): ProductDirection | null =>
  production.direction === 'production' || production.direction === 'consumption' ? production.direction : null

/** Every object whose own metering point is stored with the opposite direction. The point is never changed here. */
async function oppositeDirectionPointIds(message: EdielMessageRow, parsed: ParsedInboundProdat, companyId: string | null): Promise<string[]> {
  if (!companyId) return []
  const objects = parsed.proposedAction.objects as Array<{ meteringPointId: string | null; identityAgency: string | null; validRegisterChain: boolean }>
  const result: string[] = []
  for (const object of objects) {
    if (!object.meteringPointId) continue
    const own = objects.length === 1 ? parsed
      : object.identityAgency && object.validRegisterChain
        ? projectInboundProdatBusinessData(message, { meteringPointId: object.meteringPointId, identityAgency: object.identityAgency }, 'case') : null
    const direction = own ? resolvedDirection(own.production) : null
    if (direction && (await findPointForInboundId(companyId, object.meteringPointId, direction)).opposite) result.push(object.meteringPointId)
  }
  return result
}

async function maybeFindExistingCustomer(parsed: ParsedInboundProdat, companyId?: string | null): Promise<{
  customerId: string | null
  siteId: string | null
  meteringPointId: string | null
  confidence: number
}> {
  // Unresolved messages may be staged, but must never search tenant masterdata.
  if (!companyId) return { customerId: null, siteId: null, meteringPointId: null, confidence: 0 }

  let customerId: string | null = null
  let siteId: string | null = null
  let meteringPointId: string | null = null
  let confidence = 0
  const orgNumber = trimOrNull(parsed.customer.orgNumber)
  const personalNumber = trimOrNull(parsed.customer.personalNumber)
  const meterPointId = trimOrNull(parsed.meteringPoint.meterPointId)

  let customerSiteId: string | null = null
  if (meterPointId) {
    const found = await findPointForInboundId(companyId, meterPointId, resolvedDirection(parsed.production))
    if (found.point) {
      meteringPointId = found.point.id
      siteId = found.point.site_id ?? null
      confidence = 95
    }
    // An opposite point is never proposed, but its customer still is.
    customerSiteId = siteId ?? found.opposite?.site_id ?? null
    if (found.opposite) confidence = 80
  }

  if (customerSiteId) {
    const siteQuery = supabaseService
      .from('customer_sites')
      .select('id,customer_id')
      .eq('id', customerSiteId)
      .eq('company_id', companyId)

    const { data, error } = await siteQuery.maybeSingle()
    if (error) throw error
    customerId = (data as { customer_id?: string | null } | null)?.customer_id ?? null
  }

  if (!customerId && orgNumber) {
    const customerByOrgQuery = supabaseService
      .from('customers')
      .select('id')
      .eq('org_number', orgNumber)
      .eq('company_id', companyId)

    const { data, error } = await customerByOrgQuery
      .limit(1)
      .maybeSingle()
    if (error) throw error
    customerId = (data as { id?: string } | null)?.id ?? null
    if (customerId) confidence = Math.max(confidence, 80)
  }

  if (!customerId && personalNumber) {
    const customerByPersonQuery = supabaseService
      .from('customers')
      .select('id')
      .eq('personal_number', personalNumber)
      .eq('company_id', companyId)

    const { data, error } = await customerByPersonQuery
      .limit(1)
      .maybeSingle()
    if (error) throw error
    customerId = (data as { id?: string } | null)?.id ?? null
    if (customerId) confidence = Math.max(confidence, 80)
  }

  return { customerId, siteId, meteringPointId, confidence }
}

function isMissingTableError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      ((error as { code?: string }).code === '42P01' ||
        (error as { message?: string }).message?.includes('ediel_inbound_cases'))
  )
}

export async function createOrUpdateInboundProdatCase(params: {
  actorUserId: string
  message: EdielMessageRow
}): Promise<EdielInboundCaseRow | null> {
  const source = parseEdifactMessageFacts(params.message.raw_payload)
  const companyId = trimOrNull(params.message.company_id)
  const structural=params.message.message_family==='PRODAT'&&['Z06','Z10'].includes(params.message.message_code)
  const application=structural&&companyId&&params.message.raw_payload?await readReceivedProdatApplicationObjects({companyId,sourceMessageId:params.message.id,rawPayload:params.message.raw_payload}):null
  if(structural){
    if(!application||application.headerDecision!=='accepted')throw new Error('structural_apply_complete_own_application_required')
  }else{
    const found = validateProdatRegisterPayload({code:source.messageCode ?? '',rawSegments:source.rawSegments,una:parseUna(params.message.raw_payload),direction:params.message.direction==='outbound'?'outbound':'inbound'})
    // The same rule as when the message was judged: a wrong grey field, such as the register index (258, GR.15), is a note and
    // must not stop the case of an accepted message. Every register keeps the values of its own LIN; the index is never used
    // to place them. Other structural faults, such as a wrong LIN number (314), still stop it.
    const registerIssues = params.message.direction!=='outbound' ? greyFindingsAsInternalNotes(found) : found
    if (registerIssues.some(issue => issue.blocking)) throw new Error('PRODAT_REGISTER_STRUCTURE_INVALID: ' + registerIssues.map(issue=>issue.description).join(' | '))
  }
  const parsed = parseInboundProdatBusinessData(params.message)
  const match = structural||Number(parsed.proposedAction.objectCount) > 1 ? {customerId:null,siteId:null,meteringPointId:null,confidence:0}
    : await maybeFindExistingCustomer(parsed, companyId)
  const oppositePoints = await oppositeDirectionPointIds(params.message, parsed, companyId)

  const payload = {
    company_id: companyId,
    ediel_message_id: params.message.id,
    case_type: parsed.caseType,
    message_family: params.message.message_family,
    message_code: String(params.message.message_code),
    transaction_type: parsed.transactionType,
    status: 'pending_review',
    customer_id: match.customerId,
    site_id: match.siteId,
    metering_point_id: match.meteringPointId,
    match_confidence: match.confidence,
    parsed_customer: parsed.customer,
    parsed_site: parsed.site,
    parsed_metering_point: parsed.meteringPoint,
    parsed_contract: parsed.contract,
    parsed_production: parsed.production,
    proposed_action: {...parsed.proposedAction,registerCodeReview:registerCodeReview(params.message),...(oppositePoints.length ? {directionConflicts:oppositePoints} : {}),...(application?{structuralSourceReview:{version:1,assessmentId:application.assessmentId,
      objects:application.objects.map(object=>({objectId:object.objectId,identityAgency:object.identityAgency,lineIndex:object.registers[0].segmentIndex,applicationDecision:object.applicationDecision}))}}:{})},
    updated_by: params.actorUserId,
  }

  const { data: existing, error: existingError } = await supabaseService
    .from('ediel_inbound_cases')
    .select('*')
    .eq('ediel_message_id', params.message.id)
    .maybeSingle()

  if (existingError) {
    if (isMissingTableError(existingError)) {
      await createEdielMessageEvent({
        actorUserId: params.actorUserId,
        edielMessageId: params.message.id,
        eventType: 'manual_note',
        eventStatus: 'warning',
        message: 'Inbound case kunde inte skapas eftersom tabellen ediel_inbound_cases saknas. Kör SQL-filen som följde med filpasset.',
        payload: { missingTable: 'ediel_inbound_cases', parsedInbound: parsed },
      })
      return null
    }
    throw existingError
  }

  const preserveOrUpdateExisting = async (saved: EdielInboundCaseRow): Promise<EdielInboundCaseRow> => {
    if (saved.company_id !== companyId) throw new Error('TENANT_CONTEXT_MISMATCH')
    if (saved.review_decision?.objectApplication || ['applied','approved','rejected'].includes(saved.status)) return saved
    const update = supabaseService
      .from('ediel_inbound_cases')
      .update(payload)
      .eq('id', saved.id)
    // Unresolved tenant identity remains null; never broaden to every tenant.
    const scopedUpdate = companyId === null ? update.is('company_id', null) : update.eq('company_id', companyId)
    const { data, error } = await scopedUpdate
      .eq('updated_at', saved.updated_at)
      .eq('status', saved.status)
      .select('*')
      .maybeSingle()
    if (error) throw error
    if (!data) {
      // Another invocation may have persisted this identical source payload.
      // Re-read within the same tenant/source/id; do not overwrite manual review.
      const currentQuery = supabaseService.from('ediel_inbound_cases').select('*')
        .eq('id', saved.id).eq('ediel_message_id', params.message.id)
      const currentScoped = companyId === null ? currentQuery.is('company_id', null) : currentQuery.eq('company_id', companyId)
      const { data: current, error: currentError } = await currentScoped.maybeSingle()
      if (currentError) throw currentError
      const fresh = current as EdielInboundCaseRow | null
      if (!fresh || fresh.id !== saved.id || fresh.ediel_message_id !== params.message.id || fresh.company_id !== companyId) {
        throw new Error('PRODAT_INBOUND_CASE_CHANGED')
      }
      if (fresh.review_decision?.objectApplication || ['applied', 'approved', 'rejected'].includes(fresh.status)) return fresh
      const persisted = fresh as unknown as Record<string, unknown>
      if (Object.entries(payload).every(([key, value]) => isDeepStrictEqual(persisted[key], value))) return fresh
      throw new Error('PRODAT_INBOUND_CASE_CHANGED')
    }
    return data as EdielInboundCaseRow
  }
  if (existing) return preserveOrUpdateExisting(existing as EdielInboundCaseRow)

  const { data, error } = await supabaseService
    .from('ediel_inbound_cases')
    .insert({
      ...payload,
      created_by: params.actorUserId,
    })
    .select('*')
    .single()

  // A concurrent invocation for the same message won the unique
  // ediel_message_id slot: continue from its row instead of a second case.
  const conflict = error as { code?: unknown; constraint?: unknown; message?: unknown } | null
  if (conflict?.code === '23505' && (
    conflict.constraint === 'ux_ediel_inbound_cases_message' ||
    conflict.message === 'duplicate key value violates unique constraint "ux_ediel_inbound_cases_message"'
  )) {
    const { data: winner, error: winnerError } = await supabaseService
      .from('ediel_inbound_cases')
      .select('*')
      .eq('ediel_message_id', params.message.id)
      .maybeSingle()
    if (winnerError) throw winnerError
    if (!winner) throw error
    if ((winner as EdielInboundCaseRow).company_id !== companyId) throw new Error('TENANT_CONTEXT_MISMATCH')
    if ((winner as EdielInboundCaseRow).ediel_message_id !== params.message.id) throw error
    return preserveOrUpdateExisting(winner as EdielInboundCaseRow)
  }
  if (error) throw error

  await createEdielMessageEvent({
    actorUserId: params.actorUserId,
    edielMessageId: params.message.id,
    eventType: 'manual_note',
    eventStatus: 'warning',
    message: 'Inbound PRODAT-case skapat för admin-godkännande innan masterdata ändras.',
    payload: {
      inboundCaseId: (data as { id: string }).id,
      caseType: parsed.caseType,
      match,
      parsedCustomer: parsed.customer,
      parsedSite: parsed.site,
      parsedMeteringPoint: parsed.meteringPoint,
      parsedProduction: parsed.production,
    },
  })

  return data as EdielInboundCaseRow
}

export async function listEdielInboundCases(options: {
  status?: EdielInboundCaseStatus | 'all'
  limit?: number
} = {}): Promise<EdielInboundCaseRow[]> {
  let query = supabaseService
    .from('ediel_inbound_cases')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(options.limit ?? 30)

  if (options.status && options.status !== 'all') {
    query = query.eq('status', options.status)
  }

  const { data, error } = await query
  if (error) {
    if (isMissingTableError(error)) return []
    throw error
  }
  return (data ?? []) as EdielInboundCaseRow[]
}

export async function getEdielInboundCaseById(caseId: string): Promise<EdielInboundCaseRow | null> {
  const { data, error } = await supabaseService
    .from('ediel_inbound_cases')
    .select('*')
    .eq('id', caseId)
    .maybeSingle()

  if (error) throw error
  return (data as EdielInboundCaseRow | null) ?? null
}

/** Load a review only after the caller has authorized the source message. */
export async function getEdielInboundCaseForMessage(companyId: string, messageId: string): Promise<EdielInboundCaseRow | null> {
  const { data, error } = await (tenantDb(companyId).from('ediel_inbound_cases').select('*') as ScopedSelect)
    .eq('ediel_message_id', messageId).maybeSingle()
  if (error) throw error
  const saved=(data as EdielInboundCaseRow|null)??null
  if(!saved||saved.message_family!=='PRODAT')return saved
  const structural=['Z06','Z10'].includes(saved.message_code)
  if(!structural&&!['pending_review','failed','approved'].includes(saved.status))return saved
  const source=await getEdielMessageById(messageId)
  if(!source?.raw_payload&&!structural)return saved
  if(!source?.raw_payload||source.id!==messageId||source.company_id!==companyId)throw new Error('TENANT_CONTEXT_MISMATCH')
  const row={...saved,proposed_action:{...saved.proposed_action,registerCodeReview:registerCodeReview(source)}}
  if(!structural)return row
  const application=await readReceivedProdatApplicationObjects({companyId,sourceMessageId:messageId,rawPayload:source.raw_payload})
  let final:Awaited<ReturnType<typeof readReceivedProdatFinalResponsePlan>>=null
  if(application)try{final=await readReceivedProdatFinalResponsePlan({companyId,sourceMessageId:messageId,rawPayload:source.raw_payload})}catch{/* No protected effect proof is displayed as applied. */}
  const applied=new Set(final?.plans.flatMap(plan=>[...plan.objectLineIndices])??[])
  return {...row,proposed_action:{...row.proposed_action,structuralSourceReview:application?{version:1,assessmentId:application.assessmentId,
    objects:application.objects.map(object=>({objectId:object.objectId,identityAgency:object.identityAgency,lineIndex:object.registers[0].segmentIndex,
      applicationDecision:object.applicationDecision,applied:applied.has(object.registers[0].segmentIndex)}))}:null},
    review_decision:{...row.review_decision,structuralProjection:{appliedObjectCount:final?.plans.length??0,totalObjectCount:application?.objects.length??0,protectedEffectAvailable:final!==null}}}
}

// The protected batch matches only the physical owner code in the original's
// environment. A platform area alias is never a substitute for that evidence.
export async function getGridOwnerIdByGridArea(companyId: string, gridAreaCode: string | null,
  options: { registryArea?: boolean; environment?: string | null } = {}): Promise<string | null> {
  if (options.registryArea !== false) return selectTenantGridOwnerIdForGridArea({ companyId, gridAreaCode, registryArea: true })
  if (!gridAreaCode) return null
  if (options.environment === 'production' || options.environment === 'test') {
    const owners = await selectTenantUsableGridOwners<{ id: string }>({
      companyId, select: 'id', match: { owner_code: gridAreaCode, environment: options.environment, is_active: true },
    })
    if (owners.length > 1) throw Error('prodat_object_batch_grid_namespace_ambiguous')
    return owners[0]?.id ?? null
  }
  if (options.environment !== undefined) throw Error('prodat_object_batch_environment_required')
  const { data, error } = await supabaseService.from('grid_owners').select('id,owner_code')
    .eq('company_id', companyId).eq('owner_code', gridAreaCode).maybeSingle()
  if (error) throw error
  return data?.id ?? null
}

async function insertAuditLog(params: {
  actorUserId: string
  companyId?: string | null
  entityType: string
  entityId: string
  action: string
  newValues?: JsonRecord
  metadata?: JsonRecord
}) {
  const { error } = await supabaseService.from('audit_logs').insert({
    company_id: params.companyId ?? null,
    actor_user_id: params.actorUserId,
    entity_type: params.entityType,
    entity_id: params.entityId,
    action: params.action,
    new_values: params.newValues ?? null,
    metadata: params.metadata ?? null,
  })
  if (error) throw error
}
function inboundCustomerCommand(params: {
  inboundCase: EdielInboundCaseRow; actorUserId:string; mode:EdielInboundCaseActionMode;
  selectedCustomerId:string|null; selectedSiteId?:string|null; selectedMeteringPointId?:string|null;
  gridOwnerId:string|null; sourceId?:string; direction:ProductDirection|null; gridOwnerEdielId:string|null;
  /** Exact shape of object plans locked before NY.61/PM.14, only used to recognise and resume them. */
  legacyPlanShape?:boolean;
}): CanonicalOnboardingCommand {
  const {inboundCase,mode,selectedCustomerId,gridOwnerId,legacyPlanShape:legacy}=params
  if (!inboundCase.company_id) throw new Error('TENANT_CONTEXT_REQUIRED')
    const parsedCustomer = inboundCase.parsed_customer
    const parsedSite = inboundCase.parsed_site
    const parsedMeter = inboundCase.parsed_metering_point
    const customerType = trimOrNull(parsedCustomer.customerType) === 'business' ? 'business' : 'private'
    const fullName = trimOrNull(parsedCustomer.fullName) ?? trimOrNull(parsedCustomer.companyName) ?? 'Ediel inbound-kund'
    const meterPointId = trimOrNull(parsedMeter.meterPointId)
    if (!meterPointId) throw new Error('Mätpunkt/anläggnings-id saknas i inbound-caset.')
    const consumptionReference = trimOrNull(parsedMeter.referenceToMeteringPoint)
    const direction = params.direction
    // Direction, own identity, area and link describe a point being created. They never reach an existing point.
    const directionColumns: JsonRecord = legacy ? { ediel_reference: consumptionReference, measurement_type: direction } : {
      ...(direction ? { measurement_type: direction, metering_type: direction, product_direction: direction } : {}),
      ediel_metering_point_id: meterPointId,
      grid_area_code: trimOrNull(parsedSite.gridAreaCode),
      grid_owner_ediel_id: params.gridOwnerEdielId,
      ...(direction === 'production' ? { consumption_point_reference: consumptionReference } : {}),
    }
    const caseType = legacy ? legacyProdatCaseType(inboundCase) : inboundCase.case_type

    const command:CanonicalOnboardingCommand = {
      company_id: inboundCase.company_id,
      actor_user_id: params.actorUserId,
      channel: 'ediel_inbound',
      idempotency_key: canonicalIdempotencyKey({
        channel: 'ediel_inbound',
        companyId: inboundCase.company_id,
        sourceId: params.sourceId ?? inboundCase.id,
      }),
      matching_policy: mode === 'create_new_customer' ? 'create_separate' : 'link_selected',
      existing_customer_id: mode === 'create_new_customer' ? null : selectedCustomerId,
      existing_site_id: trimOrNull(params.selectedSiteId) ?? inboundCase.site_id,
      existing_metering_point_id: trimOrNull(params.selectedMeteringPointId) ?? inboundCase.metering_point_id,
      update_existing: mode !== 'create_new_customer',
      customer: {
        customer_type: customerType,
        status: 'draft',
        first_name: customerType === 'private' ? trimOrNull(parsedCustomer.firstName) : null,
        last_name: customerType === 'private' ? trimOrNull(parsedCustomer.lastName) : null,
        full_name: fullName,
        company_name: customerType === 'business' ? fullName : null,
        personal_number: customerType === 'private' ? trimOrNull(parsedCustomer.personalNumber) : null,
        org_number: customerType === 'business' ? trimOrNull(parsedCustomer.orgNumber) : null,
        source: 'ediel_inbound',
        metadata: {
          inboundCaseId: inboundCase.id,
          edielMessageId: inboundCase.ediel_message_id,
          caseType,
        },
        created_by: params.actorUserId,
        updated_by: params.actorUserId,
      },
      site: {
        site_name: trimOrNull(parsedSite.siteName) ?? trimOrNull(parsedSite.facilityId) ?? 'Ediel inbound-anläggning',
        facility_id: trimOrNull(parsedSite.facilityId),
        ...(direction ? { site_type: direction } : {}),
        status: 'draft',
        grid_owner_id: gridOwnerId,
        move_in_date: edifactDateToIsoDate(parsedSite.contractStartDate),
        annual_consumption_kwh: numberOrNull(parsedSite.annualEnergyKwh),
        street: trimOrNull(parsedSite.street),
        postal_code: trimOrNull(parsedSite.postalCode),
        city: trimOrNull(parsedSite.city),
        country: normalizeUpper(parsedSite.country) ?? 'SE',
        internal_notes: buildInternalNotes({
          caseType,
          transactionType: inboundCase.transaction_type,
          customer: inboundCase.parsed_customer,
          site: inboundCase.parsed_site,
          meteringPoint: inboundCase.parsed_metering_point,
          contract: inboundCase.parsed_contract,
          production: inboundCase.parsed_production,
          proposedAction: inboundCase.proposed_action,
        }, legacy ? legacyProductCodeLabel : undefined),
        created_by: params.actorUserId,
        updated_by: params.actorUserId,
      },
      metering_point: {
        meter_point_id: meterPointId,
        metering_point_id: meterPointId,
        site_facility_id: trimOrNull(parsedSite.facilityId) ?? meterPointId,
        ...directionColumns,
        status: 'draft',
        reading_frequency: trimOrNull(parsedMeter.readingFrequency) === 'D'
          ? 'daily'
          : trimOrNull(parsedMeter.readingFrequency) === 'M'
            ? 'monthly'
            : 'hourly',
        grid_owner_id: gridOwnerId,
        start_date: edifactDateToIsoDate(inboundCase.parsed_contract.startDate),
        is_settlement_relevant: true,
        created_by: params.actorUserId,
        updated_by: params.actorUserId,
      },
      application: {
        source_record_type: 'ediel_inbound_case',
        source_record_id: params.sourceId ?? inboundCase.id,
        status: 'committed',
        payload_snapshot: {
          edielMessageId: inboundCase.ediel_message_id,
          caseType,
          transactionType: inboundCase.transaction_type,
          prodatObjects: inboundCase.proposed_action.objects ?? [],
          prodatRegisters: parsedMeter.registers ?? [],
          mode,
        },
      },
    }
    // FINDINGS F114: gridex_update_jsonb_row assigns every key present in the payload, so an unresolved grid area
    // (null) would clear the grid owner already on the selected or matched site and metering point. The key is
    // omitted instead (an insert gets the column default, null); a resolved grid owner, also a different one, stays.
    // The object batch path (sourceId) keeps its replay-hashed command shape; its update modes drop nulls below.
    if (!params.sourceId && gridOwnerId === null) {
      delete command.site?.grid_owner_id
      delete command.metering_point?.grid_owner_id
    }
    if (!params.sourceId || mode==='create_new_customer') return command
    // Selected graph IDs are checked against the exact source object before any
    // RPC. The existing RPC updates selected site/meter rows even when its
    // update_existing flag is false, so link-only carries identity fields only.
    if (mode==='link_existing_only') return {...command,update_existing:false,customer:{},
      site:{facility_id:meterPointId},metering_point:{meter_point_id:meterPointId}}
    const {customer,site,meter}=wireCarriedGraphUpdate(command,inboundCase,legacy)
    // Without a selected row this command may create one, and then its direction must be explicit.
    if (!legacy && !command.existing_site_id && direction) site.site_type=direction
    if (!legacy && !command.existing_metering_point_id) {
      for (const [key,value] of Object.entries(directionColumns)) if (value!==null) meter[key]=value
    }
    return {...command,customer,site,metering_point:meter}

}

type InboundGraphRecords = { customer: JsonRecord; site: JsonRecord; meter: JsonRecord }
/** The part of an inbound graph command the received object actually carries: nulls, system fields (status,
 * creator, source, metadata) and the fallbacks that only stand in for an absent wire value are removed. The object
 * batch sends exactly this (its replay-hashed command shape); the single-object path uses it to know which keys
 * the message carries (FINDINGS F114). */
const NEW_POINT_ONLY_COLUMNS = ['product_direction','metering_type','ediel_metering_point_id','grid_area_code','grid_owner_ediel_id','consumption_point_reference'] as const
function wireCarriedGraphUpdate(command: CanonicalOnboardingCommand, inboundCase: EdielInboundCaseRow, legacy = false): InboundGraphRecords {
    const parsedCustomer = inboundCase.parsed_customer, parsedSite = inboundCase.parsed_site, parsedMeter = inboundCase.parsed_metering_point
    const withoutNulls=(value:Record<string,unknown>):Record<string,unknown>=>Object.fromEntries(Object.entries(value).filter(([,v])=>v!==null && v!==undefined))
    const customer=withoutNulls(command.customer), site=withoutNulls(command.site ?? {}), meter=withoutNulls(command.metering_point ?? {})
    for(const record of [customer,site,meter]) for(const key of ['status','created_by']) delete record[key]
    delete customer.metadata;delete customer.source
    if (!trimOrNull(parsedCustomer.customerType)) delete customer.customer_type
    if (!trimOrNull(parsedCustomer.fullName) && !trimOrNull(parsedCustomer.companyName)) {delete customer.full_name;delete customer.company_name}
    for(const key of ['site_name','site_type','internal_notes']) delete site[key]
    if (!trimOrNull(parsedSite.country)) delete site.country
    delete meter.measurement_type;delete meter.is_settlement_relevant
    if (!legacy) for(const key of NEW_POINT_ONLY_COLUMNS) delete meter[key]
    if (!['D','M'].includes(trimOrNull(parsedMeter.readingFrequency) ?? '')) delete meter.reading_frequency
    return {customer,site,meter}
}

type InboundDirection = { direction: ProductDirection | null; contradiction: boolean; meterPointId: string | null; consumptionReference: string | null; gridOwnerEdielId: string | null }
/** The database compares an object batch with fields 242 and 223 only, so field 513 decides nothing there. */
function inboundDirection(parsed: Pick<ParsedInboundProdat, 'production' | 'meteringPoint' | 'transactionType'>, objectBatch = false): InboundDirection {
  const { direction, issue } = resolveProdatDirection({ productCode: trimOrNull(parsed.production.productCode), reasonForTransaction: parsed.transactionType,
    installationType: objectBatch ? null : trimOrNull(parsed.production.installationType) })
  return { direction, contradiction: issue === 'contradiction', meterPointId: trimOrNull(parsed.meteringPoint.meterPointId),
    consumptionReference: trimOrNull(parsed.meteringPoint.referenceToMeteringPoint), gridOwnerEdielId: trimOrNull(parsed.meteringPoint.gridOwnerEdielId) }
}

/** NY.61/PM.14: a point or site is only created with a known direction, production never lands on the
 * consumption id, and an existing row with the opposite direction is never used. */
function assertDirectionForGraph(own: InboundDirection, existing: { site: JsonRecord | null; meter: JsonRecord | null }): void {
  if (own.direction === 'production' && own.consumptionReference
    && normalizeGraphIdentifier(own.consumptionReference) === normalizeGraphIdentifier(own.meterPointId)) throw new Error(PRODAT_DIRECTION_ERRORS.sameFacility)
  if (!own.direction) {
    if (existing.meter && existing.site) return
    throw new Error(own.contradiction ? PRODAT_DIRECTION_ERRORS.contradiction : PRODAT_DIRECTION_ERRORS.unknown)
  }
  const stored = [storedPointDirection(existing.meter), storedPointDirection({ measurement_type: existing.site?.site_type })]
  if (stored.some(value => value !== null && value !== own.direction)) throw new Error(PRODAT_DIRECTION_ERRORS.opposite)
}

type ExistingInboundGraph = { customer: JsonRecord | null; site: JsonRecord | null; meter: JsonRecord | null }
const isJsonRecord = (value: unknown): value is JsonRecord => typeof value === 'object' && value !== null && !Array.isArray(value)
/** gridex_normalize_facility_id / gridex_normalize_metering_point_id and gridex_normalize_personal_number /
 * gridex_normalize_org_number, which the generated normalized_* columns use. */
const normalizeGraphIdentifier = (value: unknown): string | null => typeof value === 'string' ? value.replace(/[^A-Za-z0-9]/g, '').toUpperCase() || null : null
const normalizeLegalNumber = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.replace(/[^0-9]/g, '') || null : null

/** The rows of this tenant that canonical_onboard_customer_graph will update for the command, resolved the way the
 * RPC resolves them: the selected customer, else the single customer with the command's personal or organisation
 * number; then the selected site/point of that customer, else its newest one with the command's facility/point id.
 * None is returned where the RPC inserts, refuses or reports an ambiguous match. */
async function readExistingInboundGraph(command: CanonicalOnboardingCommand): Promise<ExistingInboundGraph> {
  const db = tenantDb(command.company_id)
  const none: ExistingInboundGraph = { customer: null, site: null, meter: null }
  const select = (table: string) => db.from(table).select('*') as ScopedSelect
  const single = async (query: ScopedSelect): Promise<JsonRecord | null> => {
    const { data, error } = await query.maybeSingle()
    if (error) throw error
    return isJsonRecord(data) ? data : null
  }
  const newest = async (query: ScopedSelect): Promise<JsonRecord | null> => {
    const { data, error } = await query.order('created_at', { ascending: false }).limit(1)
    if (error) throw error
    return Array.isArray(data) && isJsonRecord(data[0]) ? data[0] : null
  }
  let customer: JsonRecord | null = null
  const selectedCustomerId = trimOrNull(command.existing_customer_id)
  if (selectedCustomerId) {
    customer = await single(select('customers').eq('id', selectedCustomerId))
  } else if (command.matching_policy === 'link_selected' || command.matching_policy === 'link_unique') {
    const candidates = new Map<string, JsonRecord>()
    for (const [column, value] of [['normalized_personal_number', normalizeLegalNumber(command.customer.personal_number)],
      ['normalized_org_number', normalizeLegalNumber(command.customer.org_number)]] as const) {
      if (!value) continue
      const { data, error } = await select('customers').eq(column, value).limit(2)
      if (error) throw error
      for (const row of Array.isArray(data) ? data : []) if (isJsonRecord(row) && typeof row.id === 'string') candidates.set(row.id, row)
    }
    // Several candidates make the RPC report an ambiguous match without writing.
    if (candidates.size === 1) customer = [...candidates.values()][0]
  }
  if (!customer || typeof customer.id !== 'string') return none
  const customerId = customer.id
  const selectedSiteId = trimOrNull(command.existing_site_id)
  const facilityId = normalizeGraphIdentifier(command.site?.facility_id)
  const site = selectedSiteId ? await single(select('customer_sites').eq('id', selectedSiteId).eq('customer_id', customerId))
    : facilityId ? await newest(select('customer_sites').eq('customer_id', customerId).eq('normalized_facility_id', facilityId)) : null
  const selectedPointId = trimOrNull(command.existing_metering_point_id)
  const pointId = normalizeGraphIdentifier(command.metering_point?.meter_point_id ?? command.metering_point?.metering_point_id)
  const meter = selectedPointId ? await single(select('metering_points').eq('id', selectedPointId).eq('customer_id', customerId))
    : pointId ? await newest(select('metering_points').eq('customer_id', customerId).eq('normalized_metering_point_id', pointId)) : null
  return { customer, site, meter }
}

/** FINDINGS F114: gridex_update_jsonb_row assigns every key present in the payload, and the single-object command is
 * shaped for a new graph (status draft, creator, source, fallbacks, nulls for every value the message lacks). For a
 * row the RPC will update, every key the message does not carry takes the row's current value instead, so an active
 * customer, site or metering point keeps its status and no existing value is erased; metadata is merged, never
 * replaced. A value the message carries still updates. Rows the RPC inserts keep the create values. The command
 * keeps its keys, so its stored snapshot shows the values written. Exact pre-read
 * rows are represented by opaque PostgreSQL JSON strings. SQL locks and compares
 * them, then preserves non-wire fields and merges metadata from its exact row.
 * Existing JSONB metadata is never copied through JavaScript numeric values. */
async function preserveExistingInboundGraph(command: CanonicalOnboardingCommand, inboundCase: EdielInboundCaseRow, projection: InboundDirection): Promise<CanonicalOnboardingCommand> {
  const existing = await readExistingInboundGraph(command)
  assertDirectionForGraph(projection, existing)
  const carried = wireCarriedGraphUpdate(command, inboundCase)
  const merge = (section: JsonRecord, row: JsonRecord, wire: JsonRecord): JsonRecord => {
    const merged: JsonRecord = {}
    for (const [key, value] of Object.entries(section)) {
      if (Object.hasOwn(wire, key)) merged[key] = value
      else if (key === 'metadata') merged[key] = value
      else if (Object.hasOwn(row, key)) merged[key] = row[key]
    }
    return merged
  }
  const { data: basis, error: basisError } = await supabaseService.rpc('ediel_inbound_graph_snapshot_basis_v1', {
    p_company_id: command.company_id,
    p_customer_id: existing.customer?.id ?? null,
    p_site_id: existing.site?.id ?? null,
    p_metering_point_id: existing.meter?.id ?? null,
  })
  if (basisError) throw basisError
  if (!isJsonRecord(basis) || Object.keys(basis).length !== 3 ||
    !['customer', 'site', 'metering_point'].every(key => Object.hasOwn(basis, key) && (basis[key] === null || typeof basis[key] === 'string'))) {
    throw new Error('ediel_inbound_graph_snapshot_basis_invalid')
  }
  const directive = (section: JsonRecord | null | undefined, wire: JsonRecord) => ({
    wire_keys: Object.keys(wire), metadata_delta: isJsonRecord(section?.metadata) ? section.metadata : {},
  })
  return {
    ...command,
    ediel_existing_graph_snapshot: { customer: basis.customer as string | null, site: basis.site as string | null, metering_point: basis.metering_point as string | null },
    ediel_existing_graph_preservation: {
      customer: directive(command.customer, carried.customer), site: directive(command.site, carried.site),
      metering_point: directive(command.metering_point, carried.meter),
    },
    customer: existing.customer ? merge(command.customer, existing.customer, carried.customer) : command.customer,
    site: existing.site && command.site ? merge(command.site, existing.site, carried.site) : command.site,
    metering_point: existing.meter && command.metering_point ? merge(command.metering_point, existing.meter, carried.meter) : command.metering_point,
  }
}

/** Pending cases can predate the incoming projection fix. Hold only obsolete
 * ignored-field slots; retain manual choices in applicable fields and do not
 * rewrite the review row while deciding whether its command is still safe. */
function assertCurrentIgnoredBusinessProjection(inboundCase: EdielInboundCaseRow, source: EdielMessageRow | null): void {
  if (source?.message_family !== 'PRODAT' || source.direction !== 'inbound' || !source.raw_payload?.trim()) return
  if (source.id !== inboundCase.ediel_message_id || source.company_id !== inboundCase.company_id) throw new Error('TENANT_CONTEXT_MISMATCH')
  const facts = parseEdifactMessageFacts(source.raw_payload)
  const code = facts.messageCode ?? ''
  const firstLine = parseProdatMessage(source).lineItems[0]
  const subtype = prodatEndUserWireSubtype(code, facts.lineItems[firstLine?.sourceOrder ?? 0]?.effectiveSegments ?? [], parseUna(source.raw_payload))
  const current = parseInboundProdatBusinessData(source)
  const slots = [
    ['213', 'parsed_site', 'site', 'annualEnergyKwh'],
    ['214', 'parsed_metering_point', 'meteringPoint', 'meterConstant'],
    ['216', 'parsed_site', 'site', 'validityStartDate'],
    ['217', 'parsed_metering_point', 'meteringPoint', 'meteringMethod'],
    ['218', 'parsed_metering_point', 'meteringPoint', 'meterDigits'],
    ['222', 'parsed_metering_point', 'meteringPoint', 'readingFrequency'],
    ['224', 'parsed_metering_point', 'meteringPoint', 'meterNumber'],
    ['242', 'parsed_production', 'production', 'productCode'],
    ['254', 'parsed_production', 'production', 'settlementMethod'],
    ['259', 'parsed_metering_point', 'meteringPoint', 'meterInterval'],
    ['260', 'parsed_site', 'site', 'gridAreaCode'],
    ['260', 'parsed_contract', 'contract', 'gridAreaCode'],
    ['262', 'parsed_contract', 'contract', 'balanceResponsibleId'],
    ['508', 'parsed_metering_point', 'meteringPoint', 'observationLength'],
    ['508', 'parsed_metering_point', 'meteringPoint', 'observationLengthFormat'],
  ] as const
  for (const [field, cachedSection, currentSection, key] of slots) {
    if (prodatBusinessFieldIsForbidden(code, subtype, field)
      && !isDeepStrictEqual(inboundCase[cachedSection][key] ?? null, current[currentSection][key] ?? null)) {
      throw new Error(`PRODAT_INBOUND_CASE_PROJECTION_OBSOLETE:${field}`)
    }
  }
}

function addInvestigations(row: EdielInboundCaseRow, entries?: RegisterInvestigation[]) {
  if (!entries?.length) return {}
  const previous = row.review_decision?.registerCodeInvestigations
  return { registerCodeInvestigations: [...(Array.isArray(previous) ? previous : []), ...entries] }
}

type ApproveInboundCaseInput = {
  registerMeanings?: Record<string, string>
  companyId?: string
  objectDecisions?: readonly EdielInboundObjectDecision[]
  structuralObjectLineIndices?: readonly number[]
  actorUserId: string
  caseId: string
  mode?: EdielInboundCaseActionMode
  selectedCustomerId?: string | null
  selectedSiteId?: string | null
  selectedMeteringPointId?: string | null
  note?: string | null
}

export async function approveEdielInboundCase(params: ApproveInboundCaseInput): Promise<EdielInboundCaseRow> {
  const approved = await approveInboundCase(params)
  // NY.62: the approval can have added what a received Z04D was waiting for.
  if (approved.status === 'applied' && approved.message_code === 'Z04') await receiveProductionAfterApproval({ actorUserId: params.actorUserId, messageId: approved.ediel_message_id })
  return approved
}

async function approveInboundCase(params: ApproveInboundCaseInput): Promise<EdielInboundCaseRow> {
  const inboundCase = await getEdielInboundCaseById(params.caseId)
  if (!inboundCase) throw new Error('Inbound-caset hittades inte.')
  if (params.companyId && params.companyId !== inboundCase.company_id) throw new Error('TENANT_CONTEXT_MISMATCH')
  const sourceMessage=await getEdielMessageById(inboundCase.ediel_message_id)
  if(sourceMessage?.message_family==='PRODAT'&&['Z06','Z10'].includes(sourceMessage.message_code)){
    if(!params.companyId||params.companyId!==inboundCase.company_id||sourceMessage.company_id!==params.companyId)throw new Error('TENANT_CONTEXT_REQUIRED')
    if(params.mode==='create_new_customer'||params.selectedCustomerId||params.selectedSiteId||params.selectedMeteringPointId)throw new Error('structural_apply_original_scope_required')
    await assertEdielTenantActor({companyId:params.companyId,actorUserId:params.actorUserId,permission:'communication.write'})
    let objectLineIndices=params.structuralObjectLineIndices?[...params.structuralObjectLineIndices]:undefined
    if(objectLineIndices&&(!objectLineIndices.length||objectLineIndices.some(index=>!Number.isSafeInteger(index)||index<0)||new Set(objectLineIndices).size!==objectLineIndices.length))throw new Error('structural_apply_requested_scope_invalid')
    if(objectLineIndices&&params.objectDecisions)throw new Error('structural_apply_requested_scope_invalid')
    if(params.objectDecisions){
      const application=sourceMessage.raw_payload?await readReceivedProdatApplicationObjects({companyId:params.companyId,sourceMessageId:sourceMessage.id,rawPayload:sourceMessage.raw_payload}):null
      if(!application||!params.objectDecisions.length)throw new Error('structural_apply_complete_own_application_required')
      objectLineIndices=params.objectDecisions.map(decision=>{
        if(decision.mode==='create_new_customer'||decision.selectedCustomerId||decision.selectedSiteId||decision.selectedMeteringPointId)throw new Error('structural_apply_original_scope_required')
        const own=application.objects.filter(object=>object.objectId===decision.meteringPointId&&object.identityAgency===decision.identityAgency)
        if(own.length!==1)throw new Error('structural_apply_requested_scope_invalid')
        return own[0].registers[0].segmentIndex
      })
      if(new Set(objectLineIndices).size!==objectLineIndices.length)throw new Error('structural_apply_requested_scope_invalid')
    }
    if(!['pending_review','failed','applied'].includes(inboundCase.status))throw new Error('structural_apply_case_not_reviewable')
    let result:Awaited<ReturnType<typeof approveSafeMasterdataChanges>>
    try{
      result=await approveSafeMasterdataChanges({actorUserId:params.actorUserId,edielMessageId:sourceMessage.id,objectLineIndices,
        ...(params.note != null ? {note:params.note} : {}), ...(params.registerMeanings ? {registerMeanings:params.registerMeanings} : {})})
    }catch(error){
      if(!isReceivedProdatMeterExchangeRefusal(error))throw error
      const {data, error:updateError}=await (tenantDb(params.companyId).from('ediel_inbound_cases').update({status:'pending_review',
        failure_reason:error.message,updated_by:params.actorUserId}) as ScopedUpdate)
        .eq('id',inboundCase.id).eq('updated_at',inboundCase.updated_at).eq('status',inboundCase.status).select('*').maybeSingle()
      if(updateError)throw updateError
      if(!data)throw new Error('PRODAT_INBOUND_CASE_CHANGED')
      return data as EdielInboundCaseRow
    }
    const ackIds=await createReceivedProdatStructuralAcks({actorUserId:params.actorUserId,companyId:params.companyId,sourceMessageId:sourceMessage.id,objectLineIndices})
    const final=sourceMessage.raw_payload?await readReceivedProdatFinalResponsePlan({companyId:params.companyId,sourceMessageId:sourceMessage.id,rawPayload:sourceMessage.raw_payload}):null
    if(!final)throw new Error('prodat_structural_response_own_effect_unavailable')
    const reviewedAt=new Date().toISOString()
    const {data,error}=await (tenantDb(params.companyId).from('ediel_inbound_cases').update({status:final.plans.length===final.totalObjectCount?'applied':'pending_review',
      review_decision:{...inboundCase.review_decision,...addInvestigations(inboundCase,result.registerCodeInvestigations),structuralApplication:{version:1,sourceMessageId:sourceMessage.id,
        objectLineIndices:objectLineIndices??null,appliedCount:result.appliedCount,skippedCount:result.skippedCount,appliedObjectCount:final.plans.length,totalObjectCount:final.totalObjectCount,ackIds},note:trimOrNull(params.note)},
      reviewed_by:params.actorUserId,reviewed_at:reviewedAt,applied_at:reviewedAt,failure_reason:null,updated_by:params.actorUserId}) as ScopedUpdate)
      .eq('id',inboundCase.id).eq('updated_at',inboundCase.updated_at).eq('status',inboundCase.status).select('*').maybeSingle()
    if(error)throw error
    if(!data)throw new Error('PRODAT_INBOUND_CASE_CHANGED')
    return data as EdielInboundCaseRow
  }
  if(params.structuralObjectLineIndices)throw new Error('structural_apply_source_required')
  // A cancellation (Z04/Z05 Z24) is owned by the native supply partition; its
  // review case never onboards or updates customer, site or metering point data.
  if(sourceMessage?.message_family==='PRODAT'&&['Z04','Z05'].includes(sourceMessage.message_code)
    &&(inboundCase.transaction_type==='Z24'||parseInboundProdatBusinessData(sourceMessage).transactionType==='Z24'))throw new Error('PRODAT_CANCELLATION_CASE_NOT_APPROVABLE')
  if (inboundCase.review_decision?.objectApplication || (Array.isArray(inboundCase.proposed_action.objects) && inboundCase.proposed_action.objects.length > 1)) {
    if (!params.objectDecisions) throw new Error('PRODAT_MULTIPLE_OBJECTS_REQUIRE_OBJECT_SCOPED_APPLICATION')
    if (!params.companyId || params.companyId !== inboundCase.company_id) throw new Error('TENANT_CONTEXT_REQUIRED')
    if (params.mode || params.selectedCustomerId || params.selectedSiteId || params.selectedMeteringPointId) throw new Error('PRODAT_OBJECT_DECISION_REQUIRED')
    return applyInboundObjects({...params,companyId:params.companyId,inboundCase,objectDecisions:params.objectDecisions})
  }
  if (!['pending_review', 'failed'].includes(inboundCase.status)) {
    throw new Error(`Inbound-caset har status ${inboundCase.status} och kan inte godkännas.`)
  }
  if (!inboundCase.company_id) {
    throw new Error('Inbound-caset saknar company_id och kan inte appliceras säkert i SaaS-läge.')
  }

  assertCurrentIgnoredBusinessProjection(inboundCase, sourceMessage)
  // NY.31: the staged register list is a display snapshot. Both the review
  // and the graph payload must refer to the same received LINs.
  const original = sourceMessage?.raw_payload?.trim() && sourceMessage.direction === 'inbound' && sourceMessage.message_family === 'PRODAT'
    ? parseInboundProdatBusinessData(sourceMessage) : null
  const registerSnapshots = [inboundCase.parsed_metering_point.registers, inboundCase.proposed_action.objects,
    inboundCase.proposed_action.registerCodeReview]
  if (!original && registerSnapshots.some(value => value != null && (!Array.isArray(value) || value.length > 0))) {
    if (!trimOrNull(inboundCase.parsed_metering_point.meterPointId)) throw new Error('Mätpunkt/anläggnings-id saknas i inbound-caset.')
    throw new Error('PRODAT_OBJECT_APPLICATION_SOURCE_REQUIRED')
  }
  if (Number(original?.proposedAction.objectCount) > 1) throw new Error('PRODAT_MULTIPLE_OBJECTS_REQUIRE_OBJECT_SCOPED_APPLICATION')
  const rows = sourceMessage ? registerCodeReview(sourceMessage) : []
  if (rows.some(row => row.status !== 'known')) {
    if (!params.companyId) throw new Error('TENANT_CONTEXT_REQUIRED')
    await assertEdielTenantActor({ companyId: params.companyId, actorUserId: params.actorUserId, permission: 'communication.write' })
  }
  const investigations = requireRegisterInvestigations(rows, params)
  const reviewedCase = original ? { ...inboundCase,
    parsed_metering_point: { ...inboundCase.parsed_metering_point, registers: original.meteringPoint.registers },
    proposed_action: { ...inboundCase.proposed_action, objects: original.proposedAction.objects },
  } : inboundCase

  try {
    const mode = params.mode ?? (inboundCase.customer_id ? 'update_existing_customer' : 'create_new_customer')
    const selectedCustomerId = trimOrNull(params.selectedCustomerId) ?? inboundCase.customer_id
    if (mode === 'link_existing_only' && !selectedCustomerId) {
      throw new Error('Välj en befintlig kund. Link existing only får aldrig skapa en ny kund.')
    }

    const gridOwnerId = await getGridOwnerIdByGridArea(inboundCase.company_id, trimOrNull(inboundCase.parsed_site.gridAreaCode))
    const tenantContext = createTenantContext({
      companyId: inboundCase.company_id,
      actorType: 'user',
      actorId: params.actorUserId,
      permissions: ['ediel.inbound.apply'],
      sourceChannel: 'ediel_inbound',
    })

    // A case staged earlier can hold a guessed direction, so the original decides whenever it exists.
    const own = inboundDirection(original ?? {
      production: inboundCase.parsed_production, meteringPoint: inboundCase.parsed_metering_point, transactionType: inboundCase.transaction_type,
    })
    const command = inboundCustomerCommand({
      ...params,inboundCase:reviewedCase,mode,selectedCustomerId,gridOwnerId,direction:own.direction,gridOwnerEdielId:own.gridOwnerEdielId,
    })
    if (mode === 'create_new_customer') assertDirectionForGraph(own, { site: null, meter: null })
    const graph = mode === 'create_new_customer' ? command : await preserveExistingInboundGraph(command, inboundCase, own)
    if (investigations.length) {
      // The graph and the review row are separate commits. Retain the evidence
      // even if the graph succeeds but its response or the case update fails.
      await createEdielMessageEvent({
        actorUserId: params.actorUserId, eventCompanyId: inboundCase.company_id, edielMessageId: inboundCase.ediel_message_id,
        eventType: 'manual_note', eventStatus: 'info',
        message: 'Handläggaren har utrett räkneverkskoder inför ändring av kundunderlaget.',
        payload: { registerCodeInvestigations: investigations },
      })
    }
    const result = await onboardCustomerGraph(graph,tenantContext)

    if (!result.ok) {
      throw new Error(`Tvetydig kundmatchning blockerade Ediel-caset. Referens: ${result.correlation_id}.`)
    }

    const reviewDecision = {
      ...addInvestigations(inboundCase, investigations),
      mode,
      note: trimOrNull(params.note),
      appliedCustomerId: result.customer_id,
      appliedSiteId: result.site_id,
      appliedMeteringPointId: result.metering_point_id,
      onboardingOperationId: result.operation_id,
      correlationId: result.correlation_id,
    }

    const { data, error } = await supabaseService
      .from('ediel_inbound_cases')
      .update({
        status: 'applied',
        customer_id: result.customer_id,
        site_id: result.site_id,
        metering_point_id: result.metering_point_id,
        review_decision: reviewDecision,
        reviewed_by: params.actorUserId,
        reviewed_at: new Date().toISOString(),
        applied_at: new Date().toISOString(),
        failure_reason: null,
        updated_by: params.actorUserId,
      })
      .eq('id', inboundCase.id)
      .eq('company_id', inboundCase.company_id)
      .select('*')
      .single()
    if (error) throw error

    await linkEdielMessage({
      actorUserId: params.actorUserId,
      edielMessageId: inboundCase.ediel_message_id,
      customerId: result.customer_id,
      siteId: result.site_id,
      meteringPointId: result.metering_point_id,
      gridOwnerId,
      switchRequestId: null,
      relatedMessageId: null,
    })

    await insertAuditLog({
      actorUserId: params.actorUserId,
      companyId: inboundCase.company_id,
      entityType: 'ediel_inbound_case',
      entityId: inboundCase.id,
      action: 'ediel_inbound_case_applied',
      newValues: reviewDecision,
      metadata: {
        edielMessageId: inboundCase.ediel_message_id,
        caseType: inboundCase.case_type,
        onboardingOperationId: result.operation_id,
        correlationId: result.correlation_id,
      },
    })

    await createEdielMessageEvent({
      actorUserId: params.actorUserId,
      edielMessageId: inboundCase.ediel_message_id,
      eventType: 'validated',
      eventStatus: 'success',
      message: 'Inbound PRODAT-case godkänt och applicerat genom kanonisk kundtransaktion.',
      payload: reviewDecision,
    })

    return data as EdielInboundCaseRow
  } catch (error) {
    const failureReason = error instanceof Error ? error.message : 'Okänt fel vid applicering.'
    const { error: updateError } = await supabaseService
      .from('ediel_inbound_cases')
      .update({
        status: 'failed',
        failure_reason: failureReason,
        updated_by: params.actorUserId,
      })
      .eq('id', inboundCase.id)
      .eq('company_id', inboundCase.company_id)
    if (updateError) throw updateError
    throw error
  }
}

const createsWrongDirection=(commands:readonly CanonicalOnboardingCommand[],decisions:readonly EdielInboundObjectDecision[],directions:readonly InboundDirection[]):boolean =>
  commands.some((command,index)=>decisions[index].mode!=='link_existing_only'
    && ((!command.existing_site_id && (command.site?.site_type ?? 'consumption') !== directions[index].direction)
      || (!command.existing_metering_point_id && (command.metering_point?.measurement_type ?? 'consumption') !== directions[index].direction)))

/** A locked plan can be rejected only when it can never be resumed and has saved nothing yet. */
async function isObsoleteUnusedPlan(row: EdielInboundCaseRow): Promise<boolean> {
  const plan=objectApplication(row)
  if (!plan || plan.receipts.length) return false
  const message=await getEdielMessageById(row.ediel_message_id)
  if (!message?.raw_payload || message.company_id!==row.company_id) return false
  // A graph write can have succeeded although its receipt was lost.
  const {data,error}=await supabaseService.from('customer_onboarding_operations').select('id').eq('company_id',row.company_id).eq('channel','ediel_inbound')
    .eq('status','completed').in('idempotency_key',plan.commands.map(command=>command.idempotency_key)).limit(1).maybeSingle()
  if (error) throw error
  if (data) return false
  return createsWrongDirection(plan.commands,plan.decisions,plan.decisions.map(decision=>inboundDirection(projectInboundProdatBusinessData(message,decision,'case'),true)))
}

export async function rejectEdielInboundCase(params: {
  actorUserId: string
  caseId: string
  companyId?: string
  note?: string | null
}): Promise<EdielInboundCaseRow> {
  const existing = await getEdielInboundCaseById(params.caseId)
  if (!existing) throw new Error('Inbound-caset hittades inte.')
  if (params.companyId && params.companyId !== existing.company_id) throw new Error('TENANT_CONTEXT_MISMATCH')
  const locked = existing.review_decision?.objectApplication
  if (locked && !await isObsoleteUnusedPlan(existing)) throw new Error('PRODAT_OBJECT_APPLICATION_IN_PROGRESS')
  if (!['pending_review','failed',...(locked ? ['approved'] : [])].includes(existing.status)) throw new Error('PRODAT_INBOUND_CASE_CHANGED')
  let update = supabaseService
    .from('ediel_inbound_cases')
    .update({
      status: 'rejected',
      review_decision: {
        note: trimOrNull(params.note),
        decision: 'rejected',
        ...(Array.isArray(existing.review_decision?.registerCodeInvestigations)
          ? { registerCodeInvestigations: existing.review_decision.registerCodeInvestigations } : {}),
        ...(locked ? { obsoleteObjectApplication: locked } : {}),
      },
      reviewed_by: params.actorUserId,
      reviewed_at: new Date().toISOString(),
      updated_by: params.actorUserId,
    })
    .eq('id', params.caseId)
    .eq('updated_at', existing.updated_at)
    .eq('status', existing.status)
  update = existing.company_id === null
    ? update.is('company_id', null)
    : update.eq('company_id', existing.company_id)
  const { data, error } = await update
    .select('*')
    .maybeSingle()

  if (error) throw error
  if (!data) throw new Error('PRODAT_INBOUND_CASE_CHANGED')
  return data as EdielInboundCaseRow
}

export type EdielInboundObjectDecision = {
  meteringPointId: string
  identityAgency: string
  mode: EdielInboundCaseActionMode
  selectedCustomerId?: string | null
  selectedSiteId?: string | null
  selectedMeteringPointId?: string | null
}

type ObjectReceipt = { key:string; result:CanonicalOnboardingSuccess }
type ObjectApplication = {
  version:1; revision:number; fingerprint:string; sourceHash:string; originalActorId:string
  decisions:EdielInboundObjectDecision[]; commands:CanonicalOnboardingCommand[]
  commandHash:string; receipts:ObjectReceipt[]
}
const objectKey = (object:Pick<EdielInboundObjectDecision,'meteringPointId'|'identityAgency'>):string => JSON.stringify([object.meteringPointId,object.identityAgency])
function stableObjectJson(value:unknown):string {
  const sort=(item:unknown):unknown=>Array.isArray(item) ? item.map(sort) : item && typeof item==='object'
    ? Object.fromEntries(Object.entries(item).sort(([a],[b])=>a<b ? -1 : a>b ? 1 : 0).map(([key,entry])=>[key,sort(entry)])) : item
  // Match JSON transport semantics, including omission of undefined properties.
  // JSONB does not preserve object key order; array order remains meaningful.
  return JSON.stringify(sort(JSON.parse(JSON.stringify(value))))
}
const digestObject = (value:unknown):string => createHash('sha256').update(stableObjectJson(value)).digest('hex')

/** Existing JSON staging envelope holds an immutable decision/command plan and
 * per-object canonical-RPC receipts. Each graph transaction remains atomic;
 * the entire message is explicitly resumable, NOT an all-or-nothing DB batch.
 * Compare-and-set writes prevent lost receipts or changed choices on retries.
 */
function objectApplication(row:EdielInboundCaseRow):ObjectApplication|null {
  const value=row.review_decision?.objectApplication
  if (value == null) return null
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('PRODAT_OBJECT_APPLICATION_PLAN_INVALID')
  const plan=value as ObjectApplication
  if (plan.version !== 1 || !Number.isSafeInteger(plan.revision) || plan.revision<1 || !Array.isArray(plan.decisions) || !Array.isArray(plan.commands) || !Array.isArray(plan.receipts) ||
    plan.decisions.length !== plan.commands.length || !plan.decisions.length || digestObject(plan.commands) !== plan.commandHash ||
    typeof plan.originalActorId !== 'string' || !plan.originalActorId) throw new Error('PRODAT_OBJECT_APPLICATION_PLAN_INVALID')
  const keys=new Set(plan.decisions.map(objectKey))
  if (keys.size !== plan.decisions.length || new Set(plan.receipts.map(receipt=>receipt.key)).size !== plan.receipts.length ||
    plan.receipts.some(receipt=>!keys.has(receipt.key) || !receipt.result?.ok || !receipt.result.operation_id || !receipt.result.customer_id || !receipt.result.site_id || !receipt.result.metering_point_id || !receipt.result.application_id)) throw new Error('PRODAT_OBJECT_APPLICATION_PLAN_INVALID')
  for (const command of plan.commands) {
    if (command.company_id !== row.company_id || command.channel !== 'ediel_inbound' || !command.idempotency_key) throw new Error('PRODAT_OBJECT_APPLICATION_PLAN_INVALID')
  }
  return plan
}

async function compareAndSetObjectCase(row:EdielInboundCaseRow, patch:JsonRecord):Promise<EdielInboundCaseRow|null> {
  const plan=objectApplication(row)
  const {data,error}=await supabaseService.rpc('ediel_compare_and_set_prodat_object_case_v1',{
    p_company_id:row.company_id,p_case_id:row.id,p_source_message_id:row.ediel_message_id,
    p_actor_user_id:patch.updated_by,p_expected_updated_at:row.updated_at,p_expected_status:row.status,
    p_expected_fingerprint:plan?.fingerprint??null,p_expected_revision:plan?.revision??null,p_patch:patch,
  })
  if (error) throw error
  if(data!==null&&(!isEvidenceRecord(data)||data.id!==row.id||data.company_id!==row.company_id||data.ediel_message_id!==row.ediel_message_id))throw new Error('PRODAT_OBJECT_APPLICATION_CASE_RECEIPT_INVALID')
  return data as EdielInboundCaseRow|null
}

async function readObjectCase(caseId:string,companyId:string):Promise<EdielInboundCaseRow> {
  const {data,error}=await (tenantDb(companyId).from('ediel_inbound_cases').select('*') as ScopedSelect).eq('id',caseId).maybeSingle()
  if (error) throw error
  if (!data) throw new Error('PRODAT_OBJECT_APPLICATION_CASE_MISSING')
  return data as EdielInboundCaseRow
}

async function mutateObjectPlan(input:{caseId:string;companyId:string;fingerprint:string;actorUserId:string}, change:(row:EdielInboundCaseRow,plan:ObjectApplication)=>JsonRecord):Promise<EdielInboundCaseRow> {
  for(let attempt=0;attempt<8;attempt++) {
    const row=await readObjectCase(input.caseId,input.companyId)
    const plan=objectApplication(row)
    if (!plan || plan.fingerprint !== input.fingerprint) throw new Error('PRODAT_OBJECT_APPLICATION_PLAN_MISMATCH')
    if (row.status === 'applied') {
      if (plan.receipts.length !== plan.commands.length) throw new Error('PRODAT_OBJECT_APPLICATION_PLAN_INVALID')
      return row
    }
    if (!['approved','failed'].includes(row.status)) throw new Error('PRODAT_OBJECT_APPLICATION_CASE_CHANGED')
    const patch=change(row,plan)
    const review=(patch.review_decision ?? row.review_decision) as JsonRecord
    const next=(review.objectApplication ?? plan) as ObjectApplication
    const saved=await compareAndSetObjectCase(row,{...patch,review_decision:{...review,objectApplication:{...next,revision:plan.revision+1}},updated_by:input.actorUserId})
    if (saved) return saved
  }
  throw new Error('PRODAT_OBJECT_APPLICATION_CONCURRENT_UPDATE')
}

/** Selection must name the same source object, not merely some graph owned by
 * the customer. The existing RPC remains the transactional tenant authority. */
async function validateSelectedObjectGraphs(companyId: string, decisions: readonly EdielInboundObjectDecision[]): Promise<Map<string, { site: JsonRecord | null; meter: JsonRecord | null }>> {
  const selected = new Map<string, { site: JsonRecord | null; meter: JsonRecord | null }>()
  const sites = new Set<string>(), meters = new Set<string>()
  for (const decision of decisions) {
    const own: { site: JsonRecord | null; meter: JsonRecord | null } = { site: null, meter: null }
    selected.set(objectKey(decision), own)
    for (const [id, seen] of [[decision.selectedSiteId, sites], [decision.selectedMeteringPointId, meters]] as const) {
      if (id && seen.has(id)) throw new Error('PRODAT_OBJECT_GRAPH_SELECTION_INVALID')
      if (id) seen.add(id)
    }
    if (decision.selectedCustomerId) {
      const { data, error } = await (tenantDb(companyId).from('customers').select('id') as ScopedSelect)
        .eq('id', decision.selectedCustomerId).maybeSingle()
      if (error) throw error
      if (!data) throw new Error('PRODAT_OBJECT_GRAPH_SELECTION_INVALID')
    }
    if (decision.selectedSiteId) {
      const { data, error } = await (tenantDb(companyId).from('customer_sites').select('id,site_type') as ScopedSelect)
        .eq('id', decision.selectedSiteId).eq('customer_id', decision.selectedCustomerId)
        .eq('facility_id', decision.meteringPointId).maybeSingle()
      if (error) throw error
      if (!data) throw new Error('PRODAT_OBJECT_GRAPH_SELECTION_INVALID')
      own.site = data as unknown as JsonRecord
    }
    if (decision.selectedMeteringPointId) {
      let query = (tenantDb(companyId).from('metering_points').select('id,product_direction,measurement_type') as ScopedSelect)
        .eq('id', decision.selectedMeteringPointId).eq('customer_id', decision.selectedCustomerId)
        .eq('meter_point_id', decision.meteringPointId)
      if (decision.selectedSiteId) query = query.eq('site_id', decision.selectedSiteId)
      const { data, error } = await query.maybeSingle()
      if (error) throw error
      if (!data) throw new Error('PRODAT_OBJECT_GRAPH_SELECTION_INVALID')
      own.meter = data as unknown as JsonRecord
    }
  }
  return selected
}

/** An unselected row the RPC would match by its own id must already have the direction of the original. */
async function matchedObjectGraph(companyId: string, decision: EdielInboundObjectDecision, selected: { site: JsonRecord | null; meter: JsonRecord | null }): Promise<{ site: JsonRecord | null; meter: JsonRecord | null }> {
  if (decision.mode === 'create_new_customer') return { site: null, meter: null }
  const matched = async (table: 'customer_sites' | 'metering_points', columns: string, idColumn: string): Promise<JsonRecord | null> => {
    const { data, error } = await (tenantDb(companyId).from(table).select(columns) as ScopedSelect)
      .eq('customer_id', decision.selectedCustomerId).eq(idColumn, decision.meteringPointId).maybeSingle()
    if (error) throw error
    return data as unknown as JsonRecord | null
  }
  const site = selected.site ?? await matched('customer_sites', 'id,site_type', 'normalized_facility_id')
  const meter = selected.meter ?? await matched('metering_points', 'id,product_direction,measurement_type', 'normalized_metering_point_id')
  // The command states a direction for a row nobody selected, so a mixed row may not be narrowed by it either.
  if ((!selected.site && site?.site_type === 'mixed') || (!selected.meter && (meter?.product_direction ?? meter?.measurement_type) === 'mixed')) {
    throw new Error(PRODAT_DIRECTION_ERRORS.opposite)
  }
  return { site, meter }
}

async function applyInboundObjects(params:{actorUserId:string;caseId:string;companyId:string;inboundCase:EdielInboundCaseRow;objectDecisions:readonly EdielInboundObjectDecision[];note?:string|null;registerMeanings?:Record<string,string>}):Promise<EdielInboundCaseRow> {
  if(params.inboundCase.status==='applied'){
    const saved=objectApplication(params.inboundCase)
    if(!saved||saved.originalActorId!==params.actorUserId)throw new Error('PRODAT_OBJECT_APPLICATION_ACTOR_MISMATCH')
    const selected=saved.decisions.map(own=>{
      const matches=params.objectDecisions.filter(d=>d?.meteringPointId===own.meteringPointId&&d.identityAgency===own.identityAgency)
      if(matches.length!==1)throw new Error('PRODAT_OBJECT_DECISION_REQUIRED')
      const d=matches[0];return{meteringPointId:d.meteringPointId,identityAgency:d.identityAgency,mode:d.mode,selectedCustomerId:trimOrNull(d.selectedCustomerId),selectedSiteId:trimOrNull(d.selectedSiteId),selectedMeteringPointId:trimOrNull(d.selectedMeteringPointId)}
    })
    if(selected.length!==params.objectDecisions.length||!isDeepStrictEqual(selected,saved.decisions))throw new Error('PRODAT_OBJECT_APPLICATION_PLAN_MISMATCH')
    const {data:completed,error:completedError}=await supabaseService.rpc('ediel_read_completed_prodat_object_batch_v1',{p_company_id:params.companyId,p_case_id:params.caseId,p_source_message_id:params.inboundCase.ediel_message_id,p_actor_user_id:params.actorUserId,p_decisions:selected})
    if(completedError)throw completedError
    if(!isEvidenceRecord(completed)||completed.id!==params.caseId||completed.company_id!==params.companyId||completed.ediel_message_id!==params.inboundCase.ediel_message_id||completed.status!=='applied')throw new Error('PRODAT_OBJECT_APPLICATION_COMPLETED_RECEIPT_REQUIRED')
    return completed as unknown as EdielInboundCaseRow
  }
  const {data,error}=await (tenantDb(params.companyId).from('ediel_messages').select('*') as ScopedSelect)
    .eq('id',params.inboundCase.ediel_message_id).maybeSingle()
  if (error) throw error
  const message=data as EdielMessageRow|null
  if (!message?.raw_payload || message.direction !== 'inbound' || message.message_family !== 'PRODAT') throw new Error('PRODAT_OBJECT_APPLICATION_SOURCE_REQUIRED')
  const facts=parseEdifactMessageFacts(message.raw_payload)
  const findings = validateProdatRegisterPayload({code:facts.messageCode ?? '',rawSegments:facts.rawSegments,una:parseUna(message.raw_payload),direction:'inbound'})
  const issues = message.message_code === 'Z04' && facts.messageCode === 'Z04' ? greyFindingsAsInternalNotes(findings) : findings
  if (issues.some(issue=>issue.blocking)) throw new Error('PRODAT_OBJECT_SELECTION_INVALID')
  const parsed=parseProdatMessage(message)
  const objects=parsedProdatObjects(parsed)
  if (objects.length < 2 || objects.some(object=>!object.meteringPointId || !object.identityAgency || !object.validRegisterChain)) throw new Error('PRODAT_OBJECT_SELECTION_INVALID')
  // The current customer graph stores one facility_id namespace. Never collapse
  // equal IDs from different agencies into that same masterdata identity.
  if (new Set(objects.map(object=>object.meteringPointId)).size !== objects.length) throw new Error('PRODAT_OBJECT_APPLICATION_NAMESPACE_UNSUPPORTED')
  // The existing canonical RPC uppercases and removes non-ASCII-alphanumerics.
  // Preserve every wire identity in staging, but never let that RPC silently
  // rewrite a local ID. Exact namespaced masterdata needs separate DB qualification.
  if (objects.some(object=>!object.meteringPointId || !/^[A-Z0-9]+$/.test(object.meteringPointId))) throw new Error('PRODAT_OBJECT_APPLICATION_IDENTITY_SCHEMA_REQUIRED')
  if (!Array.isArray(params.objectDecisions) || params.objectDecisions.length !== objects.length) throw new Error('PRODAT_OBJECT_DECISION_REQUIRED')
  const decisions=objects.map(object=>{
    const matching=params.objectDecisions.filter(decision=>decision && decision.meteringPointId===object.meteringPointId && decision.identityAgency===object.identityAgency)
    if (matching.length !== 1) throw new Error('PRODAT_OBJECT_DECISION_REQUIRED')
    const decision=matching[0]
    if (!['create_new_customer','update_existing_customer','link_existing_only'].includes(decision.mode)) throw new Error('PRODAT_OBJECT_DECISION_REQUIRED')
    const result:EdielInboundObjectDecision={meteringPointId:object.meteringPointId!,identityAgency:object.identityAgency!,mode:decision.mode,
      selectedCustomerId:trimOrNull(decision.selectedCustomerId),selectedSiteId:trimOrNull(decision.selectedSiteId),selectedMeteringPointId:trimOrNull(decision.selectedMeteringPointId)}
    if (result.mode!=='create_new_customer' && !result.selectedCustomerId) throw new Error('PRODAT_OBJECT_DECISION_REQUIRED')
    if (result.mode==='create_new_customer' && (result.selectedCustomerId || result.selectedSiteId || result.selectedMeteringPointId)) throw new Error('PRODAT_OBJECT_DECISION_REQUIRED')
    for (const id of [result.selectedCustomerId,result.selectedSiteId,result.selectedMeteringPointId]) {
      if (id && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error('PRODAT_OBJECT_SELECTION_ID_INVALID')
    }
    return result
  })
  const savedPlan=objectApplication(params.inboundCase)
  if(savedPlan&&savedPlan.originalActorId!==params.actorUserId)throw new Error('PRODAT_OBJECT_APPLICATION_ACTOR_MISMATCH')
  // The native read owns current actor, immutable INSERT original/clock,
  // captured legal role and every complete canonical facet. Public status or
  // parsed-payload flags cannot supply an application decision. The same gate
  // runs again under locks at each native first effect and conditional save.
  const {data:protectedSource,error:sourceError}=await supabaseService.rpc('ediel_read_prodat_object_batch_source_v1',{
    p_company_id:params.companyId,p_source_message_id:message.id,p_actor_user_id:params.actorUserId,
  })
  if(sourceError)throw sourceError
  const source=isEvidenceRecord(protectedSource)&&isEvidenceRecord(protectedSource.sourceMessage)?protectedSource.sourceMessage:null
  const context=source&&isEvidenceRecord(source.execution_context_snapshot)?source.execution_context_snapshot.receivedProdatContext:null
  const sourceHash=createHash('sha256').update(message.raw_payload).digest('hex')
  const application=source&&typeof source.raw_payload==='string'?bindReceivedProdatApplicationObjects(protectedSource.applicationValidation,source.raw_payload):null
  if(!source||source.id!==message.id||source.company_id!==params.companyId||source.environment!==message.environment||source.direction!=='inbound'||source.message_standard!=='edifact'||source.message_family!=='PRODAT'||source.message_code!==message.message_code
    ||source.raw_payload!==message.raw_payload||protectedSource.version!==1||protectedSource.sourcePayloadHash!==sourceHash||!isEvidenceUuid(protectedSource.assessmentId)
    ||!isEvidenceRecord(context)||context.contextOrigin!=='database_insert'||context.sourceMessageId!==message.id||context.companyId!==params.companyId||context.environment!==message.environment||context.messageCode!==message.message_code||context.payloadHash!==sourceHash
    ||parseSourceReceiptInstant(source.message_received_at)===null||parseSourceReceiptInstant(source.message_received_at)!==parseSourceReceiptInstant(context.sourceReceivedAt)
    ||!application||application.headerDecision!=='accepted'||application.objects.length!==objects.length||application.objects.some(object=>object.applicationDecision!=='accepted')
    ||!isDeepStrictEqual(application.objects.map(object=>[object.objectId,object.identityAgency]),objects.map(object=>[object.meteringPointId,object.identityAgency])))throw new Error('PRODAT_OBJECT_APPLICATION_CURRENT_SOURCE_REQUIRED')
  const fingerprint=digestObject([params.companyId,params.caseId,message.id,sourceHash,decisions])
  let current=params.inboundCase
  let plan=objectApplication(current)
  if (plan && plan.originalActorId!==params.actorUserId) throw new Error('PRODAT_OBJECT_APPLICATION_ACTOR_MISMATCH')
  if (plan && (plan.fingerprint !== fingerprint || plan.sourceHash!==sourceHash || stableObjectJson(plan.decisions)!==stableObjectJson(decisions))) throw new Error('PRODAT_OBJECT_APPLICATION_PLAN_MISMATCH')
  // Only pending graph commands can still write a register on retry.
  const completedKeys = new Set(savedPlan?.receipts.map(receipt => receipt.key))
  const pending = registerCodeReview(message).filter(row => {
    const index = application.objects.findIndex(object => object.objectId === row.objectId && object.identityAgency === row.identityAgency
      && object.registers.some(register => register.segmentIndex === row.registerLineIndex))
    if (index < 0) throw new Error('PRODAT_OBJECT_APPLICATION_CURRENT_SOURCE_REQUIRED')
    return !completedKeys.has(objectKey(decisions[index]))
  })
  const investigations = requireRegisterInvestigations(pending, params)
  for (const decision of decisions) {
    if (decision.selectedMeteringPointId && !decision.selectedSiteId) throw new Error('PRODAT_OBJECT_GRAPH_SELECTION_INVALID')
    if (decision.mode==='link_existing_only' && (!decision.selectedSiteId || !decision.selectedMeteringPointId)) throw new Error('PRODAT_OBJECT_GRAPH_SELECTION_INVALID')
  }
    const selectedGraphs=await validateSelectedObjectGraphs(params.companyId, decisions)
    let commands:CanonicalOnboardingCommand[]=[]
    const legacyCommands:CanonicalOnboardingCommand[]=[], directions:InboundDirection[]=[]
    for (const decision of decisions) {
      const projection=projectInboundProdatBusinessData(message,decision,'case')
      const scopedCase:EdielInboundCaseRow={...current,customer_id:null,site_id:null,metering_point_id:null,
        case_type:projection.caseType,transaction_type:projection.transactionType,parsed_customer:projection.customer,parsed_site:projection.site,
        parsed_metering_point:projection.meteringPoint,parsed_contract:projection.contract,parsed_production:projection.production,proposed_action:projection.proposedAction}
      const gridOwnerId=await getGridOwnerIdByGridArea(params.companyId,trimOrNull(projection.site.gridAreaCode),{ registryArea: false, environment: message.environment ?? null })
      // Object identity, not register index or array position, owns replay and
      // application identity. Changing a later decision cannot create a new key.
      const sourceId=`${current.id}:object:${digestObject([decision.meteringPointId,decision.identityAgency])}`
      const own=inboundDirection(projection,true)
      const selectedGraph=selectedGraphs.get(objectKey(decision))!, graph=await matchedObjectGraph(params.companyId,decision,selectedGraph)
      assertDirectionForGraph(own,graph)
      // The command states every new-point column for a row nobody selected, so it would overwrite a registered one.
      // A resumed plan is exempt: its own earlier attempt can have created the row.
      if (!plan && ((graph.site && !selectedGraph.site) || (graph.meter && !selectedGraph.meter))) throw new Error(PRODAT_DIRECTION_ERRORS.selectionRequired)
      directions.push(own)
      const shared={...decision,inboundCase:scopedCase,actorUserId:plan?.originalActorId ?? params.actorUserId,
        selectedCustomerId:decision.selectedCustomerId ?? null,gridOwnerId,sourceId,gridOwnerEdielId:own.gridOwnerEdielId}
      commands.push(inboundCustomerCommand({...shared,direction:own.direction}))
      if (plan) legacyCommands.push(inboundCustomerCommand({...shared,direction:legacyPlanDirection(projection,facts.messageCode),legacyPlanShape:true}))
    }
  // A plan locked before the direction rule keeps its exact commands, because receipts and replay keys are bound
  // to them. It may only continue when every row it can create gets the direction the original states.
  if (plan && digestObject(commands) !== plan.commandHash && digestObject(legacyCommands) === plan.commandHash) {
    if (createsWrongDirection(legacyCommands,decisions,directions)) throw new Error(PRODAT_DIRECTION_ERRORS.obsoletePlan)
    commands=legacyCommands
  }
  // Checksums detect accidental drift, not authority. Rebuild the only allowed
  // command shape from the wire and choices, even when stored commands are present.
  if (plan && (plan.originalActorId !== current.reviewed_by || digestObject(commands) !== plan.commandHash)) throw new Error('PRODAT_OBJECT_APPLICATION_PLAN_MISMATCH')
  if (!plan) {
    if (!['pending_review','failed'].includes(current.status)) throw new Error('PRODAT_OBJECT_APPLICATION_CASE_CHANGED')
    plan={version:1,revision:1,fingerprint,sourceHash,originalActorId:params.actorUserId,decisions,commands,commandHash:digestObject(commands),receipts:[]}
    const saved=await compareAndSetObjectCase(current,{status:'approved',review_decision:{objectApplication:plan,note:trimOrNull(params.note),...addInvestigations(current,investigations)},
      reviewed_by:params.actorUserId,reviewed_at:new Date().toISOString(),failure_reason:null,updated_by:params.actorUserId})
    current=saved ?? await readObjectCase(params.caseId,params.companyId)
    plan=objectApplication(current)
    if (!plan || plan.fingerprint !== fingerprint) throw new Error('PRODAT_OBJECT_APPLICATION_PLAN_MISMATCH')
  }
  const mutation={caseId:params.caseId,companyId:params.companyId,fingerprint,actorUserId:params.actorUserId}
  if (savedPlan && investigations.length) {
    await mutateObjectPlan(mutation, row => ({ status: 'approved', review_decision: {
      ...row.review_decision, ...addInvestigations(row, investigations),
    } }))
  }
  try {
    for (const [index,command] of commands.entries()) {
      current=await readObjectCase(params.caseId,params.companyId)
      const latest=objectApplication(current)
      if (!latest || latest.fingerprint !== fingerprint) throw new Error('PRODAT_OBJECT_APPLICATION_PLAN_MISMATCH')
      const key=objectKey(plan.decisions[index])
      if (latest.receipts.some(receipt=>receipt.key===key)) continue
      if (!['approved','failed'].includes(current.status)) throw new Error('PRODAT_OBJECT_APPLICATION_CASE_CHANGED')
      const context=createTenantContext({companyId:params.companyId,actorType:'user',actorId:params.actorUserId,permissions:['ediel.inbound.apply'],sourceChannel:'ediel_inbound'})
      const result=await onboardCustomerGraph(command,context)
      if (!result.ok) throw new Error(`PRODAT_OBJECT_APPLICATION_MATCH_UNRESOLVED: ${result.correlation_id}`)
      if ([result.operation_id,result.customer_id,result.site_id,result.metering_point_id,result.application_id].some(value=>!trimOrNull(value))) throw new Error('PRODAT_OBJECT_APPLICATION_RECEIPT_INVALID')
      current=await mutateObjectPlan(mutation,(row,record)=>{
        const previous=record.receipts.find(receipt=>receipt.key===key)
        if (previous && (previous.result.operation_id!==result.operation_id || previous.result.customer_id!==result.customer_id || previous.result.site_id!==result.site_id || previous.result.metering_point_id!==result.metering_point_id)) throw new Error('PRODAT_OBJECT_APPLICATION_RECEIPT_MISMATCH')
        return {status:'approved',failure_reason:null,review_decision:{...row.review_decision,objectApplication:{...record,receipts:previous ? record.receipts : [...record.receipts,{key,result}]}}}
      })
    }
    current=await readObjectCase(params.caseId,params.companyId)
    const completed=objectApplication(current)
    if (!completed || completed.fingerprint!==fingerprint || completed.receipts.length!==completed.commands.length) throw new Error('PRODAT_OBJECT_APPLICATION_INCOMPLETE')
    if (current.status==='applied') return current
    // The final native CAS binds real graph receipts and commits the case,
    // audit and event together. Failure retains previous per-object receipts.
    return await mutateObjectPlan(mutation,()=>({status:'applied',customer_id:null,site_id:null,metering_point_id:null,
      failure_reason:null,applied_at:new Date().toISOString()}))
  } catch (error) {
    const reason=error instanceof Error ? error.message : 'PRODAT_OBJECT_APPLICATION_FAILED'
    const row=await mutateObjectPlan(mutation,()=>({status:'failed',failure_reason:reason}))
    if (row.status==='applied') return row // An identical concurrent retry finished.
    throw error
  }
}
