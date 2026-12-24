import { requireUuid } from '@/lib/validation/uuid'
import type {Z01WireReferences} from '@/lib/ediel/prodat/z01WireReferences'
import { prodatMessageTypeToken } from '@/lib/ediel/prodat/registry'
import {requireZ01LegalSender,requireZ01LegalReceiver} from '@/lib/ediel/prodat/z01LegalParties'
import {rememberCustomerMasterdataDraft} from '@/lib/ediel/prodat/customerMasterdataDraft'
import {createCustomerMasterdataAddressFacts} from '@/lib/ediel/prodat/customerMasterdataAuthority'
import { getCustomerExportContext, requireContextCompanyId } from '@/lib/cis/db-shared'
import { buildDefaultApplicationReference } from '@/lib/ediel/config'
import type { resolveCanonicalOutboundContext } from '@/lib/ediel/core/kernel'
import { isEdielPortalParty } from '@/lib/ediel/core/productionGuards'
import { buildEdifactEnvelope } from '@/lib/ediel/messages'
import { inferEdielFileName } from '@/lib/ediel/classify'
import { resolveSwedishProdatEndUserExport, prodatAddressFactsFromExportContext } from '@/lib/ediel/prodat/customerIdentity'
import { renderProdat } from '@/lib/ediel/prodatEngine'
import { computeOutboundAckDueAt, deriveEdielAckDefaults } from '@/lib/ediel/references'
import { statedPointId, storedPointDirection } from '@/lib/ediel/prodat/productDirection'
import type { CreateEdielMessageInput } from '@/lib/ediel/types'
import {
  resolveAuthorizationForOperation,
  resolveCustomerSiteProcessContext,
  resolveProdatCustomerProcessVariant,
} from '@/lib/customer-operations/customerSiteProcessContext'

type JsonRecord = Record<string, unknown>

type RouteContext = Awaited<ReturnType<typeof resolveCanonicalOutboundContext>>

export type CustomerMasterdataZ01RenderRequest = {
  id: string
  company_id?: string | null
  customer_id: string
  site_id: string | null
  metering_point_id: string | null
  grid_owner_id: string | null
  authorization_document_id?: string | null
  external_reference?: string | null
  requested_at?: string | null
  request_scope?: string | null
  request_payload?: JsonRecord | null
}

function clean(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

async function openSwitches(site: {companyId: string; customerId: string; siteId: string}) {
  const siteId = requireUuid(site.siteId, 'customer_site_id')
  const { supabaseService } = await import('@/lib/supabase/service')
  const { data, error } = await supabaseService.from('supplier_switch_requests')
    .select('id,site_id,customer_site_id,metering_point_id,contract_id,customer_contract_id,requested_start_date,request_type,status,metadata')
    .eq('company_id', site.companyId)
    .eq('customer_id', site.customerId)
    .or(`site_id.eq.${siteId},customer_site_id.eq.${siteId}`)
    .in('status', ['draft', 'queued', 'validated', 'ready_to_send', 'submitted', 'waiting_response', 'manual_followup_required'])
    .limit(2)
  if (error || !data) throw new Error('Z01 kunde inte kontrollera öppna bytesärenden.')
  return data.map(({ metadata, ...row }) => {
    const source = metadata as JsonRecord | null
    const process = source?.process_type ?? source?.processType ?? source?.customer_process_type ?? source?.customerProcessType
    return { ...row, process: clean(process) }
  })
}

// Check both site columns. The site query matches either one, which can
// otherwise admit a case whose second link points to a different facility.
async function unambiguousSwitch(site: Awaited<ReturnType<typeof resolveCustomerSiteProcessContext>>, before: Awaited<ReturnType<typeof openSwitches>>) {
  if ('selectionReady' in site && site.selectionReady !== true) return false
  const data = await openSwitches(site)
  if (data.length > 1 || data.length !== before.length) return false
  if (data.length) {
    const keys = Object.keys(before[0]) as Array<keyof typeof before[number]>
    if (keys.some(key => before[0][key] !== data[0][key])) return false
  }
  const sources = site.evidence?.field_sources as JsonRecord | undefined
  if (sources && sources.switch_request !== (data.length ? `supplier_switch_requests:${data[0].id}` : null)) return false
  if (!data.length) return true
  const row = data[0]
  if ([row.site_id, row.customer_site_id].some(id => id && id !== site.siteId)) return false
  if (row.metering_point_id && row.metering_point_id !== site.meteringPointId) return false
  if (row.requested_start_date && row.requested_start_date !== site.requestedStartDate) return false
  const links = [clean(row.contract_id), clean(row.customer_contract_id)].filter(Boolean)
  return links.length ? links.every(id => id === site.contractId) : !site.contractId
}

function date102(value?: string | null): string | null {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits.length >= 8 ? digits.slice(0, 8) : null
}

export function meterPointIdentifier(context: Pick<Awaited<ReturnType<typeof getCustomerExportContext>>, 'meteringPoint' | 'site'>): string | null {
  // NY.61: neither ediel_reference nor the id of a consumption site is ever sent as a production point's own.
  const own = clean(statedPointId(context.meteringPoint))
  if (own || (context.meteringPoint && storedPointDirection(context.meteringPoint) === 'production' && context.site?.site_type !== 'production')) return own
  return clean(context.site?.normalized_facility_id)
    ?? clean(context.site?.facility_id)
}

function gridAreaIdentifier(
  context: Awaited<ReturnType<typeof getCustomerExportContext>>,
  gridOwner: JsonRecord | null,
): string | null {
  return clean(context.meteringPoint?.grid_area_code)
    ?? clean(context.site?.grid_area_code)
    ?? clean(gridOwner?.owner_code)
}

export async function buildCustomerMasterdataZ01Draft(input: {
  actorUserId: string
  wireReferences: Z01WireReferences
  routeContext: RouteContext
  dataRequest: CustomerMasterdataZ01RenderRequest
  gridOwner: JsonRecord | null
  externalReference: string
  transactionReference: string
  messageVersion: string
  operationId?: string | null
}): Promise<CreateEdielMessageInput> {
  if (!input.dataRequest.site_id) {
    throw new Error('z01_customer_masterdata_site_required')
  }
  const requestedCompanyId = clean(input.dataRequest.company_id)
  if (!requestedCompanyId) throw new Error('z01_customer_masterdata_company_required')

  const context = await getCustomerExportContext({
    companyId: requestedCompanyId,
    actorUserId: input.actorUserId,
    environment: input.routeContext.environment,
    requireCustomerMasterdata: true,
    customerId: input.dataRequest.customer_id,
    siteId: input.dataRequest.site_id,
    meteringPointId: input.dataRequest.metering_point_id,
  })
  const companyId = requireContextCompanyId(context, 'Bygg canonical PRODAT Z01')
  const legalSenderId=requireZ01LegalSender(input.routeContext,companyId)

  if (clean(input.dataRequest.company_id) && clean(input.dataRequest.company_id) !== companyId) {
    throw new Error('z01_customer_masterdata_tenant_mismatch')
  }

  // The legacy resolver does not expose the selected request ID. Compare
  // both reads to catch removal or a cleared date during resolution.
  const before = await openSwitches({companyId, customerId: input.dataRequest.customer_id, siteId: input.dataRequest.site_id})
  const siteProcess = await resolveCustomerSiteProcessContext({
    companyId,
    customerId: input.dataRequest.customer_id,
    siteId: input.dataRequest.site_id,
    operationId: input.operationId ?? null,
  })
  const variant = resolveProdatCustomerProcessVariant(siteProcess.processType)
  if (!variant.supported || !variant.z01Variant || !variant.z01Reason || !variant.expectedZ02Variant) {
    throw new Error(variant.blockerCode ?? 'z01_process_variant_not_resolved')
  }

  const endUser = resolveSwedishProdatEndUserExport({
    customer: (context.customer ?? null) as unknown as JsonRecord | null,
    customerLifeEvent: context.customerLifeEvent,
    customerMasterdata: context.customerMasterdata,
  })
  const customer = endUser.identity
  if (!customer.id || !customer.qualifier || !customer.name) {
    throw new Error('z01_customer_legal_identity_required')
  }

  const meterPointId = meterPointIdentifier(context)
  if (!meterPointId || !/^\d{18}$/.test(meterPointId)) {
    throw new Error('PRODAT Z01 kan inte byggas utan anläggnings-id/mätpunkt.')
  }

  if (!(await unambiguousSwitch(siteProcess, before))) {
    throw new Error('Z01 kräver ett entydigt val av anläggning, mätpunkt och ärende.')
  }
  let agreementContract: string | null = null
  const requestedPoa = input.dataRequest.request_payload?.power_of_attorney_id
  if (requestedPoa != null && (!clean(requestedPoa) || !input.dataRequest.authorization_document_id)) {
    throw new Error('Z01 kräver en fullmaktsreferens med ett verifierbart dokument.')
  }
  let verifiedPoa: string | null = null
  if (input.dataRequest.authorization_document_id != null) {
    // A grid-owner request needs access to facility information. A grant
    // covering only the current supplier contract is insufficient.
    const grant = await resolveAuthorizationForOperation({
      companyId,
      customerId: input.dataRequest.customer_id,
      siteId: input.dataRequest.site_id,
      contractId: siteProcess.contractId,
      requiredScope: 'facility_information',
    })
    if (grant.allowed && grant.authorizationId === input.dataRequest.authorization_document_id && grant.powerOfAttorneyId) {
      const { assertGridScope } = await import('@/lib/ediel/production/z01SendAuthority')
      await assertGridScope({companyId,customerId:input.dataRequest.customer_id,siteId:input.dataRequest.site_id},
        input.dataRequest.metering_point_id, input.dataRequest.authorization_document_id)
      verifiedPoa = grant.powerOfAttorneyId
      if (requestedPoa && requestedPoa !== verifiedPoa) throw new Error('Z01 har motstridiga fullmakter.')
    } else {
      const { currentGridAgreement } = await import('@/lib/ediel/production/z01SendAuthority')
      const agreement = await currentGridAgreement({
        companyId, customerId:input.dataRequest.customer_id, siteId:input.dataRequest.site_id,
        contractId:siteProcess.contractId, pointId:input.dataRequest.metering_point_id,
        documentId:input.dataRequest.authorization_document_id,
      })
      if (requestedPoa || !agreement) throw new Error('Z01 saknar giltig behörighet för nätägaruppgifter på angivet dokument.')
      agreementContract = agreement.contractId
    }
  } else if (!siteProcess.contractReady || !siteProcess.contractId) {
    throw new Error('Z01 saknar verifierat avtal eller fullmakt.')
  }
  const requestedPoint = clean(input.dataRequest.metering_point_id)
  const requestedOwner = clean(input.dataRequest.grid_owner_id)
  if ((requestedPoint && requestedPoint !== clean(siteProcess.meteringPointId))
    || (requestedOwner && requestedOwner !== clean(siteProcess.gridOwnerId))) {
    throw new Error('Mätpunkten eller nätägaren i Z01-begäran stämmer inte med anläggningen.')
  }

  const addressObjects=context.customerMasterdata?createCustomerMasterdataAddressFacts({projection:context.customerMasterdata,meteringPointId:meterPointId,identityAgency:'9'}):prodatAddressFactsFromExportContext({companyId,reference:`customer-export-context:${input.dataRequest.customer_id}/${input.dataRequest.site_id}`,
    meterPointId,identityAgency:'9',customer,addressLines:endUser.addressLines})
  const endUserAddressAvailable = addressObjects[0].availability==='available'
  const installationAddressAvailable = Boolean(clean(context.site?.street))

  const isTgt = isEdielPortalParty(input.routeContext.receiverEdielId)
  const senderSubAddress = isTgt ? 'PRODAT' : input.routeContext.senderSubAddress
  const receiverSubAddress = isTgt ? 'PRODAT' : input.routeContext.receiverSubAddress
  const applicationReference = input.routeContext.applicationReference
    ?? buildDefaultApplicationReference({ actorSubAddress: senderSubAddress, process: 'PRODAT' })
  const legalReceiver=await requireZ01LegalReceiver(input.routeContext,companyId,applicationReference)
  // UNH-token ur registret (PRODAT-VERSION-SAND via guideregistret); okänd eller ocertifierad version stoppar.
  const messageTypeToken = prodatMessageTypeToken(input.messageVersion)

  const rendered = renderProdat({
    code: 'Z01',
    variant: variant.z01Variant,
    mode: 'production',
    actor: {
      senderEdielId: input.routeContext.senderEdielId,
      receiverEdielId: input.routeContext.receiverEdielId,
    },
    route: {
      senderSubAddress,
      receiverSubAddress,
      applicationReference,
      communicationRouteId: input.routeContext.route.id,
      receiverEmail: input.routeContext.receiverEmail,
      mailbox: input.routeContext.mailbox,
      routeDecisionReason: 'canonical_customer_site_process',
    },
    version: {
      selectedVersion: input.messageVersion,
      messageTypeToken,
      acceptedVersions: [input.messageVersion, messageTypeToken.split(':').at(-1)!],
    },
    context: {
      code: 'Z01',
      legalSenderId,
      legalReceiverId:legalReceiver.legalEdielId,
      legalReceiverCountry:legalReceiver.countryCode,
      bgmReference: input.wireReferences.documentReference,
      transactionReference: input.wireReferences.transactionReference,
      senderEdielId: input.routeContext.senderEdielId,
      receiverEdielId: input.routeContext.receiverEdielId,
      customerName: customer.name,
      customerNameLines: endUser.nameLines,
      customerId: customer.id,
      customerIdCodeListQualifier: customer.qualifier,
      meterPointId,
      gridAreaId: gridAreaIdentifier(context, input.gridOwner),
      startDate:
        date102(siteProcess.requestedStartDate)
        ?? date102(context.site?.move_in_date)
        ?? date102(input.dataRequest.requested_at),
      customerAddressLines: endUser.addressLines,
      customerPostalCode: endUser.postalCode,
      customerCity: endUser.city,
      customerCountry: endUser.country,
      siteAddress: context.site?.street ?? null,
      sitePostalCode: context.site?.postal_code ?? null,
      siteCity: context.site?.city ?? null,
      siteCountry: context.site?.country ?? null,
      reasonForTransaction: variant.z01Reason,
      powerOfAttorneyReference: input.dataRequest.external_reference ?? input.externalReference,
      // PRODAT 26-A marks fields 229/233/234 as dependent (D). These facts are
      // projected from the canonical customer/site snapshot rather than guessed
      // from rendered segment presence. A missing value is an explicit false;
      // when present the production validator can deterministically require it.
      dependentConditionFacts: {
        endUserAddressAvailable,
        endUserAddressObjects:addressObjects,
        byCell: {
          'Z01:233': Boolean(meterPointId),
          'Z01:234': installationAddressAvailable,
        },
      },
    },
  })

  const ack = deriveEdielAckDefaults({ family: 'PRODAT', code: 'Z01' })

  const envelope = buildEdifactEnvelope({
    interchangeReference: input.wireReferences.interchangeReference,
    messageReference: input.wireReferences.messageReference,
    acknowledgementRequest: ack.requiresContrl,
    senderEdielId: input.routeContext.senderEdielId,
    senderSubAddress,
    receiverEdielId: input.routeContext.receiverEdielId,
    receiverSubAddress,
    applicationReference,
    testFlag: input.routeContext.environment === 'production' ? 0 : 1,
    messageTypeToken,
    segments: rendered.segments,
    companyId,customerMasterdataProjection:context.customerMasterdata??undefined,
    parsedPayload:{prodatEngine:rendered.diagnostics},
  })

  return rememberCustomerMasterdataDraft({
    actorUserId: input.actorUserId,
    companyId,
    sourceOperationId: input.operationId??null,
    direction: 'outbound',
    messageStandard: 'edifact',
    messageFamily: 'PRODAT',
    messageCode: 'Z01',
    messageVersion: input.messageVersion,
    // process_type is the canonical business process. Keep the legacy request
    // label only in parsedPayload for audit/backward-compatible UI semantics.
    processType: 'customer_masterdata',
    environment: input.routeContext.environment,
    testFlag: input.routeContext.environment === 'production' ? 0 : 1,
    status: 'draft',
    transportType: 'smtp',
    mailbox: input.routeContext.mailbox,
    senderEdielId: input.routeContext.senderEdielId,
    senderName: input.routeContext.senderName,
    receiverEdielId: input.routeContext.receiverEdielId,
    receiverName: input.routeContext.receiverName,
    senderSubAddress,
    receiverSubAddress,
    receiverEmail: input.routeContext.receiverEmail,
    subject: `PRODAT Z01${variant.z01Variant} ${input.externalReference}`,
    fileName: inferEdielFileName({ family: 'PRODAT', code: 'Z01', direction: 'outbound', extension: 'edi' }),
    mimeType: 'application/edifact',
    interchangeReference: envelope.interchangeReference,
    applicationReference,
    externalReference: input.wireReferences.documentReference,
    transactionReference: input.wireReferences.transactionReference,
    communicationRouteId: input.routeContext.route.id,
    gridOwnerDataRequestId: input.dataRequest.id,
    customerId: input.dataRequest.customer_id,
    siteId: input.dataRequest.site_id,
    meteringPointId: input.dataRequest.metering_point_id,
    gridOwnerId: input.dataRequest.grid_owner_id,
    rawPayload: envelope.raw,
    parsedPayload: {
      customerMasterdataSourceContextId: endUser.sourceContextId,
      draftType: 'prodat_customer_masterdata_outbound',
      processLabel: 'customer_masterdata_request',
      prodatCode: 'Z01',
      prodatVariant: variant.z01Variant,
      reasonForTransaction: variant.z01Reason,
      expectedZ02Variant: variant.expectedZ02Variant,
      canonicalProcessType: siteProcess.processType,
      gridOwnerDataRequestId: input.dataRequest.id,
      requestScope: input.dataRequest.request_scope ?? null,
      customerId: input.dataRequest.customer_id,
      siteId: input.dataRequest.site_id,
      meteringPointId: input.dataRequest.metering_point_id,
      gridOwnerId: input.dataRequest.grid_owner_id,
      meterPointId,
      gridOwnerEdielId: clean(input.gridOwner?.ediel_id),
      gridOwnerOwnerCode: clean(input.gridOwner?.owner_code),
      authorization_document_id: input.dataRequest.authorization_document_id ?? null,
      agreement_contract_id: agreementContract,
      power_of_attorney_id: verifiedPoa,
      customer_contract_id: siteProcess.contractId,
      operation_id: input.operationId ?? null,
      prodatEngine: rendered.diagnostics,
      prodatAckExpectation: rendered.ackExpectation ?? null,
    },
    validationReport: {
      status: rendered.issues.some((issue) => issue.severity === 'error') ? 'blocked' : 'ready',
      checkedAt: new Date().toISOString(),
      canonicalProcessType: siteProcess.processType,
      prodatVariant: variant.z01Variant,
      expectedZ02Variant: variant.expectedZ02Variant,
      prodatEngine: rendered.diagnostics,
      prodatAckExpectation: rendered.ackExpectation ?? null,
      engineIssues: rendered.issues,
      payloadPreflight: envelope.payloadPreflight,
    },
    requiresContrl: ack.requiresContrl,
    requiresAperak: ack.requiresAperak,
    contrlStatus: ack.contrlStatus,
    aperakStatus: ack.aperakStatus,
    utiltsErrStatus: ack.utiltsErrStatus,
    ackDueAt: computeOutboundAckDueAt({
      requiresContrl: ack.requiresContrl,
      requiresAperak: ack.requiresAperak,
      contrlStatus: ack.contrlStatus,
      aperakStatus: ack.aperakStatus,
      utiltsErrStatus: ack.utiltsErrStatus,
    }),
    syntaxCheckStatus: 'not_checked',
    functionalCheckStatus: 'not_checked',
  },context.customerMasterdata)
}
