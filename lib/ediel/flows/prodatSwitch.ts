import { switchGateText } from '@/lib/ediel/production/switchGateText'
import { heldBasisMessage } from '@/lib/ediel/production/registeredBasisText'
import { assertSwitchBasisAvailable, checkUnsentZ03, discardZ03Draft } from '@/lib/ediel/production/switchBasisPreflight'
import { assertZ03ContractStart } from '@/lib/ediel/production/z03StartAuthority'
import { randomInt } from 'node:crypto'
import { assertSwitchRouteOwner } from '../prodat/legalReceiver'
import { bilateralSwitchMatches, switchPointIdentifier } from '../prodat/bilateralSwitchScope'
import { readContractRequestedMethodSource } from '../production/contractRequestedMethodSource'
import {requireBilateralSwitchAgreement} from '@/lib/ediel/production/bilateralProdatSwitchPreparation'
// lib/ediel/flows/prodatSwitch.ts
//
// Supplier-switch domain flow. A SupplierSwitchRequest may originate PRODAT
// Z03 only. Grid-owner-originated Z04/Z05/Z06/Z10 are inbound messages, while
// Z09 and Z13/Z18 require their own masterdata/permission domain entities.
// Keeping those codes out of this flow prevents a switch row from being reused
// as a generic EDIFACT payload container.

import { getGridOwnerById, getMeteringPointById, getCustomerSiteById } from '@/lib/masterdata/db'
import { createSupplierSwitchEvent, getSupplierSwitchRequestById } from '@/lib/operations/db'
import { allocateProdatSwitchWireReferences } from '@/lib/ediel/prodat'
import { prepareAndQueueSwitchCancellation } from '@/lib/ediel/flows/prodatSwitchCancellation'
import { renderAndQueueNormalSwitch, assertSwitchRenders } from '@/lib/ediel/intent/switchRenderGateway'
import { linkEdielMessage } from '@/lib/ediel/db'
import { resolveAuthorizationDocumentIdForPowerOfAttorney } from '@/lib/legal/authorizationChain'
import { evaluateSupplierSwitchSendWindow, loadSupplierSwitchPolicy } from '@/lib/operations/supplierSwitchScheduler'
import { isEdielPortalParty } from '@/lib/ediel/core/productionGuards'
import { resolveDecisionBackedOutboundContext } from '@/lib/ediel/flows/routeDecisionContext'
import { resolveSwitchRuntimeEnvironment } from '@/lib/ediel/flows/switchEnvironment'
import { createEdielMessageIntent } from '@/lib/ediel/intent/intentEngine'
import { resolveCanonicalRulePack } from '@/lib/ediel/rulebook/canonicalRulePackRegistry'
import type { EdielEnvironment, EdielMessageRow } from '@/lib/ediel/types'
import {
  ensureActorUserId,
  findOrCreateSwitchOutbound,
  makeServerClient,
} from '@/lib/ediel/flows/shared'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { supabaseService } from '@/lib/supabase/service'

export type ProdatSwitchCode = 'Z03' | 'Z04' | 'Z05' | 'Z06' | 'Z09' | 'Z10' | 'Z13' | 'Z14' | 'Z15' | 'Z18'

type PrepareProdatSwitchParams = {
  /** Server-side explicit user action. The database also requires that user's session. */
  manualZ03?: true
  actorUserId: string
  switchRequestId: string
  communicationRouteId?: string | null
  /** Sätts bara av servern när ett påbörjat ärende återupptas. Annars avgör bolagets läge. */
  environment?: EdielEnvironment
  forceRegenerate?: boolean
}

function stockholmDate(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Stockholm',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function normalizeSwitchSubtype(switchRequest: {
  status?: string | null
  request_type?: string | null
  prodat_variant?: string | null
  prodat_reason?: string | null
}): 'L' | 'LK' | 'C' | 'H' {
  const explicit = String(switchRequest.prodat_variant ?? '').trim().toUpperCase()
  const reason = String(switchRequest.prodat_reason ?? '').trim().toUpperCase()
  if(explicit==='H'||reason==='Z25'){if(explicit!=='H'||reason!=='Z25')throw Error('prodat_switch_h_variant_reason_mismatch');return 'H'}
  if (explicit === 'C' || reason === 'Z24' || String(switchRequest.status ?? '').toLowerCase() === 'cancellation_requested') return 'C'
  if (explicit === 'LK' || reason === 'Z23' || String(switchRequest.request_type ?? '').toLowerCase() === 'move_in') return 'LK'
  return 'L'
}

/** Samma fönster som "starta byte": för nära, passerat eller längre fram än branschen tillåter sänds inte på någon väg. */
function assertStartDateInSendWindow(subtype: 'L' | 'LK' | 'H', requestedStartDate: string | null) {
  // Startdagen i en egen överenskommelse med nätägaren prövas mot den överenskommelsen.
  if (subtype === 'H') return
  const window = evaluateSupplierSwitchSendWindow({ requestedStartDate, policy: loadSupplierSwitchPolicy({ subtype }) })
  if (window.windowOpen) return
  const kind = subtype === 'LK' ? 'Inflyttningen' : 'Leverantörsbytet'
  throw new Error(window.reason === 'too_early'
    ? `${kind} har inte skickats. Startdagen ${requestedStartDate} ligger mer än 14 månader fram. Välj en tidigare dag eller vänta.`
    : window.reason === 'expired'
      ? subtype === 'LK'
        ? `${kind} har inte skickats. Inflyttningsdagen ${requestedStartDate} har redan passerat. Välj ett nytt datum med kunden.`
        : `${kind} har inte skickats. Startdagen ${requestedStartDate} ligger för nära. Den måste vara minst 14 dagar fram. Välj ett nytt datum med kunden.`
      : `${kind} har inte skickats. Startdagen saknas eller är felaktig. Fyll i den och försök igen.`)
}

/** Databasens kontroll pekar ut fullmakten för just avtalet, anläggningen och mätpunkten. Ärendets egen fullmakt får aldrig vara en annan. */
async function switchAuthorization(input: {
  companyId: string; siteId: string; governingId: unknown; requestPowerId: string | null; requestDocumentId: string | null
}) {
  const governingId = typeof input.governingId === 'string' ? input.governingId : null
  if (!governingId) throw new Error('Det finns ingen giltig fullmakt för det här avtalet och den här anläggningen. Inget har skickats.')
  if (input.requestPowerId && input.requestPowerId !== governingId) {
    throw new Error('Ärendets fullmakt gäller inte det här avtalet och den här anläggningen. Inget har skickats. Välj rätt fullmakt och försök igen.')
  }
  const documentId = await resolveAuthorizationDocumentIdForPowerOfAttorney({
    companyId: input.companyId, powerOfAttorneyId: governingId, siteId: input.siteId,
  })
  if (input.requestDocumentId && input.requestDocumentId !== documentId) {
    const document = await tenantSelect(input.companyId, 'customer_authorization_documents', 'id')
      .eq('id', input.requestDocumentId).eq('power_of_attorney_id', governingId).eq('site_id', input.siteId).maybeSingle()
    if (document.error) throw document.error
    if (!document.data) {
      throw new Error('Ärendets fullmaktsdokument hör inte till fullmakten för det här avtalet och den här anläggningen. Inget har skickats.')
    }
    return { powerOfAttorneyId: governingId, documentId: input.requestDocumentId }
  }
  return { powerOfAttorneyId: governingId, documentId }
}

function reasonForSubtype(subtype: 'L' | 'LK' | 'C' | 'H'): 'Z22' | 'Z23' | 'Z24' | 'Z25' {
  if(subtype==='H')return 'Z25'
  if (subtype === 'LK') return 'Z23'
  if (subtype === 'C') return 'Z24'
  return 'Z22'
}

function defaultExternalReference(switchRequestId: string): string {
  return `SWITCH-${switchRequestId}`
}

/** Ett nytt försök får en egen referens. Annars hittas det avbrutna försökets avsikt och meddelande igen. */
function makeRetryReference(switchRequestId: string): string {
  return `${defaultExternalReference(switchRequestId)}-${new Date().toISOString().replace(/[-:TZ.]/g, '')}`
}

function makeTgtRetryReference(switchRequestId: string): string {
  const compact = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)
  const random = randomInt(36 ** 5).toString(36).padStart(5, '0').toUpperCase()
  return `TGT-Z03-${switchRequestId.slice(0, 8).toUpperCase()}-${compact}-${random}`
}

async function loadSwitchContext(switchRequestId: string) {
  const supabase = await makeServerClient()
  const switchRequest = await getSupplierSwitchRequestById(supabase, switchRequestId)
  if (!switchRequest) throw new Error('Ärendet hittades inte')

  const site = await getCustomerSiteById(supabase, switchRequest.site_id)
  if (!site) throw new Error('Anläggningen saknas på ärendet')

  const meteringPoint = await getMeteringPointById(supabase, switchRequest.metering_point_id)
  if (!meteringPoint) throw new Error('Mätpunkten saknas på ärendet')

  const gridOwner = switchRequest.grid_owner_id
    ? await getGridOwnerById(supabase, switchRequest.grid_owner_id, switchRequest.company_id ?? site.company_id)
    : null

  return { supabase, switchRequest, site, meteringPoint, gridOwner }
}

function blockedSwitchFlowCode(code: Exclude<ProdatSwitchCode, 'Z03'>): never {
  const inboundOnly = ['Z04', 'Z05', 'Z06', 'Z10', 'Z14', 'Z15'].includes(code)
  if (inboundOnly) {
    throw new Error(
      `PRODAT ${code} är inbound för Gridex i aktuell marknadsroll och får inte skapas från ett supplier_switch-ärende.`,
    )
  }
  throw new Error(
    `PRODAT ${code} får inte skapas från ett supplier_switch-ärende. Använd dedikerad ${code === 'Z09' ? 'masterdata' : 'metering_permission'}-process.`,
  )
}

export async function prepareAndQueueProdatSwitch(params: PrepareProdatSwitchParams & {
  messageCode: ProdatSwitchCode
}): Promise<EdielMessageRow> {
  if (params.messageCode !== 'Z03') return blockedSwitchFlowCode(params.messageCode)

  const actorUserId = ensureActorUserId(params.actorUserId)
  const { supabase, switchRequest, site, meteringPoint, gridOwner } = await loadSwitchContext(params.switchRequestId)
  const companyId = switchRequest.company_id ?? site.company_id ?? null
  if (!companyId) throw new Error('Ärendet och anläggningen saknar bolag. Ingen anmälan har gjorts. Kontakta support.')

  const subtype = normalizeSwitchSubtype(switchRequest)
  const replacementError = (reason: string) => new Error(params.forceRegenerate && subtype === 'H'
    ? heldBasisMessage('switch_z03_replacement_held', ['switch_z03_h_original'])
    : reason)
  if (subtype === 'C') {
    const withdrawal = await prepareAndQueueSwitchCancellation({ companyId, switchRequestId: switchRequest.id, actorUserId, preferredRouteId: params.communicationRouteId, environment: params.environment })
    if (withdrawal.status === 'held') throw new Error(`PRODAT Z03C stoppades: ${withdrawal.missing.join(', ')}`)
    return withdrawal.message
  }

  // Keep the intent bound to the same point as the signed Z03 declaration.
  // Neither the site nor the grid owner identifies a unique point area.
  if (switchRequest.company_id !== companyId || site.company_id !== companyId || meteringPoint.company_id !== companyId ||
      ('customer_site_id' in switchRequest && switchRequest.customer_site_id != null && switchRequest.customer_site_id !== site.id) ||
      meteringPoint.id !== switchRequest.metering_point_id || site.id !== switchRequest.site_id ||
      (meteringPoint.customer_site_id ?? meteringPoint.site_id) !== site.id ||
      (meteringPoint.site_id != null && meteringPoint.site_id !== site.id) ||
      site.customer_id !== switchRequest.customer_id || meteringPoint.customer_id !== switchRequest.customer_id) {
    throw replacementError('prodat_selected_customer_site_point_scope_mismatch')
  }
  assertStartDateInSendWindow(subtype, switchRequest.requested_start_date ?? null)
  const environment = await resolveSwitchRuntimeEnvironment({
    companyId, preferredRouteId: params.communicationRouteId, heldEnvironment: params.environment,
  })
  assertSwitchRouteOwner({
    companyId, environment, owner: gridOwner,
    switchOwner: switchRequest.grid_owner_id, siteOwner: site.grid_owner_id, pointOwner: meteringPoint.grid_owner_id,
  })
  const contractId =
    switchRequest.customer_contract_id
    ?? switchRequest.contract_id
  if (!contractId) throw new Error('Ärendet saknar ett bestämt avtal. Ingen anmälan har gjorts. Välj avtalet på ärendet och försök igen.')

  if (environment === 'production' && params.manualZ03 !== true) {
    await (await import('@/lib/ediel/production/firstZ03Consent')).requireZ03Automation(companyId, contractId)
  }
  const switchGate = await supabaseService.rpc('gridex_assert_supplier_switch_ready', {
    p_company_id: companyId,
    p_contract_id: contractId,
  })
  if (switchGate.error) {
    console.warn('[switch-gate]', switchGate.error.message, switchGate.error.details)
    throw new Error(switchGateText(switchGate.error), { cause: switchGate.error })
  }

  if (switchRequest.contract_id != null && switchRequest.contract_id !== contractId) {
    throw new Error('Ärendet pekar på två olika avtal. Ingen anmälan har gjorts. Välj rätt avtal och försök igen.')
  }
  const authorization = await switchAuthorization({
    companyId, siteId: site.id, governingId: (switchGate.data as { power_of_attorney_id?: unknown } | null)?.power_of_attorney_id,
    requestPowerId: switchRequest.power_of_attorney_id ?? null, requestDocumentId: switchRequest.authorization_document_id ?? null,
  })
  await assertZ03ContractStart({
    companyId, contractId, customerId: switchRequest.customer_id, siteId: site.id,
    pointId: meteringPoint.id, requestedStart: switchRequest.requested_start_date,
  })

  const reasonForTransaction = reasonForSubtype(subtype)
  const canonicalRule = await resolveCanonicalRulePack({
    family: 'PRODAT',
    messageCode: 'Z03',
    transactionSubtype: subtype,
    direction: 'outbound',
    businessDate: stockholmDate(),
    requireBuilder: true,
    requireStateMachine: true,
  })

  const routeContext = await resolveDecisionBackedOutboundContext({
    requestType: 'supplier_switch',
    gridOwner,
    preferredRouteId: params.communicationRouteId ?? null,
    companyId,
    customerId: switchRequest.customer_id,
    siteId: switchRequest.site_id,
    meteringPointId: switchRequest.metering_point_id,
    supplierSwitchRequestId: switchRequest.id,
    environment,
    messageFamily: 'PRODAT',
    messageCode: 'Z03',
    messageStandard: 'edifact',
    actorUserId,
    payload: {
      requestType: switchRequest.request_type,
      cancellation_requested: false,
      move_in: subtype === 'LK',
      transactionSubtype: subtype,
      reasonForTransaction,
      canonicalRulePackId: canonicalRule.rulePackId,
      canonicalProfileId: canonicalRule.messageProfileId,
      actorRole: 'supplier',
    },
  })

  const meteringPointIdentifier = switchPointIdentifier(meteringPoint, subtype === 'H') || null
  if (subtype === 'H') {
    const scope = { companyId, switchId: switchRequest.id, actorUserId, environment: routeContext.environment }
    const qualified = await requireBilateralSwitchAgreement(scope)
    if (qualified.rulePackId !== canonicalRule.rulePackId || qualified.messageProfileId !== canonicalRule.messageProfileId
      || qualified.sourceVersion !== canonicalRule.originalVersion || qualified.objectId !== meteringPointIdentifier
      || qualified.gridAreaCode !== meteringPoint.grid_area_code?.trim()) {
      throw replacementError('prodat_switch_actual_bilateral_profile_scope_changed')
    }
    const basis = await readContractRequestedMethodSource({ companyId, contractId, actorUserId, environment: scope.environment })
    if (basis.status !== 'authorized' || !bilateralSwitchMatches(qualified, {
      ...scope, contractId, pointId: meteringPoint.id, customerId: switchRequest.customer_id,
      siteId: site.id, requestedStartDate: switchRequest.requested_start_date ?? '',
    }, basis, canonicalRule.unhAssociationCode)) throw replacementError('prodat_switch_actual_bilateral_profile_scope_changed')
    // AV05. Överenskommelsen gäller nu. Den prövas igen när meddelandet köas och omedelbart före sändning.
  }

  const source = {
    actorUserId,
    contractId,
    senderEdielId: routeContext.senderEdielId,
    senderName: routeContext.senderName,
    receiverEdielId: routeContext.receiverEdielId,
    receiverName: routeContext.receiverName,
    receiverEmail: routeContext.receiverEmail,
    senderSubAddress: routeContext.senderSubAddress ?? null,
    receiverSubAddress: routeContext.receiverSubAddress ?? null,
    communicationRouteId: routeContext.route.id,
    mailbox: routeContext.mailbox,
    routeDefaultMessageVersion: routeContext.defaultMessageVersion,
    applicationReference: routeContext.applicationReference,
    environment: routeContext.environment,
    switchRequest,
    site,
    meteringPoint,
    gridOwner,
  }
  // Underlaget och själva meddelandet prövas först. Stoppas de har inget skapats, och ett köat försök ligger kvar orört.
  const selection = {
    companyId, contractId, customerId: switchRequest.customer_id, siteId: switchRequest.site_id, meteringPointId: switchRequest.metering_point_id,
    actorUserId, environment: routeContext.environment, requestedStartDate: switchRequest.requested_start_date,
  }
  const assertBasis = async () => {
    await assertSwitchBasisAvailable(selection, { bilateral: subtype === 'H' })
    await assertSwitchRenders({ routeContext, source })
  }
  const attempt = { companyId, switchRequestId: switchRequest.id, environment: routeContext.environment, actorUserId }
  if (params.forceRegenerate) await assertBasis()
  const replacement = params.forceRegenerate ? await checkUnsentZ03(attempt) : null
  const portal = isEdielPortalParty(routeContext.receiverEdielId)
  if (subtype === 'H' && replacement && !replacement.replacesMessageId) throw replacementError('switch_z03_release_unconfirmed')
  const forceCreateNewAttempt = Boolean(replacement) || (Boolean(params.forceRegenerate) && portal)
  const externalReference = forceCreateNewAttempt
    ? (portal ? makeTgtRetryReference : makeRetryReference)(switchRequest.id)
    : switchRequest.external_reference ?? defaultExternalReference(switchRequest.id)

  const authorizationDocumentId = authorization.documentId

  const outbound = await findOrCreateSwitchOutbound({
    companyId,
    actorUserId,
    switchRequestId: switchRequest.id,
    customerId: switchRequest.customer_id,
    siteId: switchRequest.site_id,
    meteringPointId: switchRequest.metering_point_id,
    gridOwnerId: switchRequest.grid_owner_id,
    communicationRouteId: routeContext.route.id,
    externalReference,
    forceCreateNewAttempt,
    replacesQueued: Boolean(replacement),
    environment:routeContext.environment,failOnMissingEnvironment:true,
    beforeCreate: params.forceRegenerate ? undefined : assertBasis,
    payload: {
      edielCode: 'Z03',
      transactionSubtype: subtype,
      reasonForTransaction,
      queuedFrom: 'prepare_switch_z03',
      requestType: switchRequest.request_type,
      requestedStartDate: switchRequest.requested_start_date,
      communicationRouteId: routeContext.route.id,
      authorization_document_id: authorizationDocumentId,
      power_of_attorney_id: authorization.powerOfAttorneyId,
      canonical_rule_pack_id: canonicalRule.rulePackId,
      canonical_message_profile_id: canonicalRule.messageProfileId,
      forceRegenerate: Boolean(params.forceRegenerate),
      forceCreateNewAttempt,
    },
  })

  // Även vid återanvändning av ett befintligt utskick ska avtalskällorna fortfarande vara giltiga.
  await assertSwitchBasisAvailable(selection, { bilateral: subtype === 'H', checkOnly: true })
  const wireReferences=allocateProdatSwitchWireReferences('Z03',switchRequest.id,routeContext.senderEdielId,routeContext.receiverEdielId)
  const siteRecord = site as unknown as Record<string, unknown>
  const facilityIdentifier = String(siteRecord.normalized_facility_id ?? siteRecord.facility_id ?? '').trim() || null

  const intent = await createEdielMessageIntent({
    normalSwitchInsertOnly: true,
    actorUserId,
    companyId,
    environment: routeContext.environment,
    market: 'electricity',
    messageFamily: 'PRODAT',
    messageCode: 'Z03',
    businessProcess: 'supplier_switch',
    operationId: switchRequest.id,
    direction: 'outbound',
    senderEdielId: routeContext.senderEdielId,
    senderSubaddress: routeContext.senderSubAddress ?? null,
    receiverEdielId: routeContext.receiverEdielId,
    receiverSubaddress: routeContext.receiverSubAddress ?? null,
    applicationReference: routeContext.applicationReference ?? '',
    routeProfileId: routeContext.routeDecision.edielRouteProfileId ?? '',
    communicationRouteId: routeContext.route.id,
    customerId: switchRequest.customer_id,
    customerSiteId: switchRequest.site_id,
    supplierSwitchRequestId: switchRequest.id,
    facilityId: facilityIdentifier,
    meteringPointId: meteringPointIdentifier,
    gridAreaCode: meteringPoint.grid_area_code?.trim() || null,
    requestedEffectiveDate: switchRequest.requested_start_date ?? null,
    interchangeReference: wireReferences.interchangeReference,
    messageReference: wireReferences.messageReference,
    transactionReference: wireReferences.transactionReference,
    expectedRuleVersion: canonicalRule.originalVersion,
    expectedFieldMatrixVersion: canonicalRule.fieldMatrixVersion,
    idempotencyKey: `prodat-Z03:${subtype}:${switchRequest.id}:${externalReference}`,
    payload: {
      edielCode: 'Z03',
      documentReference: wireReferences.documentReference,
      transactionSubtype: subtype,
      reasonForTransaction,
      requestType: switchRequest.request_type,
      actorRole: 'supplier',
      authorization_document_id: authorizationDocumentId,
      power_of_attorney_id: authorization.powerOfAttorneyId,
      canonical_rule_pack_id: canonicalRule.rulePackId,
      canonical_message_profile_id: canonicalRule.messageProfileId,
      canonical_profile_key: canonicalRule.profileKey,
      forceRegenerate: Boolean(params.forceRegenerate),
      ...(subtype === 'H' && replacement ? { replacesMessageId: replacement.replacesMessageId } : {}),
    },
  })

  if (intent.validationStatus === 'blocked') {
    const firstBlocker = intent.blockingReasons?.[0]
    throw new Error(
      `Ediel-intent för Z03 blockerades före rendering: ${firstBlocker?.message ?? firstBlocker?.code ?? 'intent-validering misslyckades'}`,
    )
  }

  if (routeContext.environment === 'production') {
    await (await import('@/lib/ediel/production/firstZ03Consent')).registerZ03Origin(
      companyId, contractId, switchRequest.id, intent.id, actorUserId, params.manualZ03 === true)
  }
  const {message,queuedFromDraft} = await renderAndQueueNormalSwitch({intentId:intent.id,actorUserId,outboundRequestId:outbound.id,routeContext,source:{...source,externalReference},replacement:replacement&&{...replacement,outboundRequest:outbound}}).catch(async (error: unknown) => {
    if (replacement) await discardZ03Draft({ ...attempt, intentId: intent.id })
    if (replacement && subtype === 'H' && typeof error === 'object' && error && 'message' in error &&
        ['bilateral_prodat_outbound_current_profile_required', 'bilateral_prodat_outbound_operation_conflict',
          'bilateral_prodat_outbound_operation_ambiguous'].includes(String(error.message))) {
      throw replacementError(String(error.message))
    }
    throw error
  })

  if(!queuedFromDraft)return message

  await linkEdielMessage({
    actorUserId,
    edielMessageId: message.id,
    outboundRequestId: outbound.id,
    switchRequestId: switchRequest.id,
    customerId: switchRequest.customer_id,
    siteId: switchRequest.site_id,
    meteringPointId: switchRequest.metering_point_id,
    gridOwnerId: switchRequest.grid_owner_id,
    communicationRouteId: routeContext.route.id,
  })

  await createSupplierSwitchEvent(supabase, {
    switchRequestId: switchRequest.id,
    companyId,
    eventType: 'ediel_prepared',
    eventStatus: 'queued',
    message: `Ediel PRODAT Z03${subtype} förberett enligt PRODAT ${canonicalRule.originalVersion}.`,
    payload: {
      actorUserId,
      edielMessageId: message.id,
      outboundRequestId: outbound.id,
      routeId: routeContext.route.id,
      externalReference: message.external_reference,
      edielCode: 'Z03',
      transactionSubtype: subtype,
      reasonForTransaction,
      messageVersion: message.message_version ?? null,
      canonicalRulePackId: canonicalRule.rulePackId,
      canonicalMessageProfileId: canonicalRule.messageProfileId,
    },
  })

  return message
}

export async function prepareAndQueueEdielZ03(params: PrepareProdatSwitchParams) {
  return prepareAndQueueProdatSwitch({ ...params, messageCode: 'Z03' })
}

export async function prepareAndQueueEdielZ04(_params: PrepareProdatSwitchParams) {
  return blockedSwitchFlowCode('Z04')
}
export async function prepareAndQueueEdielZ05(_params: PrepareProdatSwitchParams) {
  return blockedSwitchFlowCode('Z05')
}
export async function prepareAndQueueEdielZ06(_params: PrepareProdatSwitchParams) {
  return blockedSwitchFlowCode('Z06')
}
export async function prepareAndQueueEdielZ09(_params: PrepareProdatSwitchParams) {
  return blockedSwitchFlowCode('Z09')
}
export async function prepareAndQueueEdielZ10(_params: PrepareProdatSwitchParams) {
  return blockedSwitchFlowCode('Z10')
}
export async function prepareAndQueueEdielZ13(_params: PrepareProdatSwitchParams) {
  return blockedSwitchFlowCode('Z13')
}
export async function prepareAndQueueEdielZ14(_params: PrepareProdatSwitchParams) {
  return blockedSwitchFlowCode('Z14')
}
export async function prepareAndQueueEdielZ15(_params: PrepareProdatSwitchParams) {
  return blockedSwitchFlowCode('Z15')
}
export async function prepareAndQueueEdielZ18(_params: PrepareProdatSwitchParams) {
  return blockedSwitchFlowCode('Z18')
}
