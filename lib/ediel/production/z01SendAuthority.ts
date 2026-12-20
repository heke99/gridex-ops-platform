import { isDeepStrictEqual } from 'node:util'
import { supabaseService } from '@/lib/supabase/service'
import { isContractOperationallyReadyForSite, resolveAuthorizationForOperation } from '@/lib/customer-operations/customerSiteProcessContext'
import type { EdielMessageRow } from '@/lib/ediel/types'

function hold(): never {
  throw new Error('Z01 stoppades eftersom den ursprungliga behörigheten för nätägaruppgifter inte kunde verifieras.')
}

export async function currentGridAgreement(input: {
  companyId: string; customerId: string; siteId: string; pointId: string | null
  documentId: string; contractId: string | null
}) {
  const {companyId,customerId,siteId,documentId,contractId,pointId} = input
  const {data, error} = await supabaseService.from('customer_authorization_documents')
    .select('id,document_type,power_of_attorney_id,customer_contract_id,status')
    .eq('company_id',companyId).eq('customer_id',customerId).eq('site_id',siteId).eq('id',documentId).maybeSingle()
  if (error || !data || data.id !== documentId || data.document_type !== 'complete_agreement'
    || data.power_of_attorney_id !== null || !['active','signed'].includes(data.status)
    || (data.customer_contract_id && data.customer_contract_id !== contractId)) return null
  return await hasGridScope({companyId,customerId,siteId},pointId,documentId)
    ? { contractId: data.customer_contract_id } : null
}

// The site resolver selects an ID. Check the signed scope and both site
// and contract links against the same document, even on a worker retry.
async function hasGridScope(
  { companyId, customerId, siteId }: {companyId:string; customerId:string; siteId:string},
  pointId: string | null, documentId: string,
) {
  const {resolveCurrentInfoRequestScopeAuthorization} = await import('@/lib/onboarding/infoRequestAuthorization')
  const current = await resolveCurrentInfoRequestScopeAuthorization({
    company_id:companyId,customer_id:customerId,site_id:siteId,metering_point_id:pointId,
  })
  return current.scopes.some(row => row.authorization_document_id === documentId && row.covers_grid_owner_data === true)
}

export async function assertGridScope(
  scope: {companyId:string; customerId:string; siteId:string}, pointId: string | null, documentId: string,
) {
  if (!await hasGridScope(scope, pointId, documentId)) hold()
}

function basis(m: EdielMessageRow) {
  const p = m.parsed_payload
  return {
    messageId: m.id, companyId: m.company_id, customerId: m.customer_id, siteId: m.site_id,
    ownerId: m.grid_owner_id, pointId: m.metering_point_id, requestId: m.grid_owner_data_request_id,
    intentId: m.intent_id, outboundId: m.outbound_request_id, routeId: m.communication_route_id,
    family: m.message_family, code: m.message_code, body: m.raw_payload, environment: m.environment,
    requestedPoa: p?.requested_poa_id, requestedContract: p?.requested_contract_id,
    lookupId: p?.grid_owner_information_request_id, requiresPoa: p?.requires_poa,
    operation: m.source_operation_id, linkedOperation: p?.operation_id, linkedIntent: p?.intent_id,
    draft: p?.draftType, linkedRequest: p?.gridOwnerDataRequestId,
    agreementContract: p?.agreement_contract_id,
    document: p?.authorization_document_id, poa: p?.power_of_attorney_id, contract: p?.customer_contract_id,
  }
}

async function recheckLookup(saved: ReturnType<typeof basis>) {
  const { companyId, customerId, siteId, lookupId, operation, document, poa, contract } = saved
  if (!companyId || !customerId || !siteId || !operation || !saved.intentId || !saved.outboundId || !saved.routeId
    || saved.linkedIntent !== saved.intentId || saved.linkedOperation !== operation
    || typeof lookupId !== 'string' || !lookupId || saved.linkedRequest || saved.requestId
    || saved.draft !== 'facility_lookup_prodat_z01_outbound' || typeof saved.requiresPoa !== 'boolean') hold()
  const { data, error } = await supabaseService.from('grid_owner_information_requests')
    .select('id,company_id,customer_id,customer_site_id,grid_owner_id,status,request_type,channel,dispatch_status,ediel_message_id,outbound_request_id,communication_route_id,operation_id,requires_poa,poa_id,customer_contract_id')
    .eq('company_id', companyId).eq('customer_id', customerId).eq('customer_site_id', siteId).eq('id', lookupId).maybeSingle()
  if (error || !data || data.id !== lookupId || data.company_id !== companyId || data.customer_id !== customerId
    || data.customer_site_id !== siteId || data.grid_owner_id !== saved.ownerId || data.status !== 'waiting_response'
    || data.channel !== 'ediel' || data.dispatch_status !== 'queued' || data.request_type !== 'facility_lookup'
    || data.ediel_message_id !== saved.messageId || data.outbound_request_id !== saved.outboundId
    || data.communication_route_id !== saved.routeId || data.operation_id !== operation
    || data.poa_id !== saved.requestedPoa || data.customer_contract_id !== saved.requestedContract
    || data.requires_poa !== saved.requiresPoa || (data.poa_id != null && data.poa_id !== poa)) hold()
  const scope = { companyId, customerId, siteId, contractId: data.customer_contract_id }
  if (saved.requiresPoa || poa != null || document != null) {
    const current = await resolveAuthorizationForOperation({...scope, requiredScope:'facility_information'})
    if (!poa || !document || !current.allowed || current.authorizationId !== document || current.powerOfAttorneyId !== poa) hold()
    await assertGridScope(scope, null, current.authorizationId)
  } else {
    if (typeof contract !== 'string' || !contract || (scope.contractId && scope.contractId !== contract)) hold()
    const current = await isContractOperationallyReadyForSite({...scope, contractId: contract})
    if (!current.ready || current.contractId !== contract) hold()
  }
}

// Facility lookups have a separate grid_owner_information_request. An ordinary
// data request must retain its own authority even if a newer grant now exists.
export function z01SendAuthority(message: EdielMessageRow) {
  if (message.message_family !== 'PRODAT' || message.message_code !== 'Z01') return null
  const saved = structuredClone(basis(message))
  if (saved.lookupId || saved.draft === 'facility_lookup_prodat_z01_outbound') {
    return async () => {
      await recheckLookup(saved)
      if (!isDeepStrictEqual(saved, basis(message))) hold()
    }
  }
  if (!saved.requestId && !saved.linkedRequest && saved.draft !== 'prodat_customer_masterdata_outbound') {
    if (saved.environment === 'production') hold()
    return null
  }
  return async () => {
    const { companyId, customerId, siteId, requestId, contract, document, poa } = saved
    if (!companyId || !customerId || !siteId || !requestId || saved.linkedRequest !== requestId
      || saved.draft !== 'prodat_customer_masterdata_outbound' || !saved.intentId || !saved.outboundId
      || !(contract === null || (typeof contract === 'string' && contract))) hold()
    const { data, error } = await supabaseService.from('grid_owner_data_requests')
      .select('id,company_id,customer_id,site_id,grid_owner_id,metering_point_id,authorization_document_id,status,request_scope,response_payload,request_payload')
      .eq('company_id', companyId).eq('customer_id', customerId).eq('site_id', siteId).eq('id', requestId).maybeSingle()
    const links = data?.response_payload as Record<string, unknown> | null
    if (error || !data || data.id !== requestId || data.company_id !== companyId
      || data.customer_id !== customerId || data.site_id !== siteId || data.grid_owner_id !== saved.ownerId
      || data.metering_point_id !== saved.pointId || data.authorization_document_id !== document
      || data.request_scope !== 'customer_masterdata' || data.status !== 'pending'
      || links?.edielMessageId !== saved.messageId || links.intentId !== saved.intentId
      || links.outboundRequestId !== saved.outboundId || links.routeId !== saved.routeId) hold()
    const requestedPoa = (data.request_payload as Record<string,unknown> | null)?.power_of_attorney_id
    if (requestedPoa != null && requestedPoa !== poa) hold()
    const scope = {companyId, customerId, siteId, contractId: contract}
    if (typeof document === 'string' && document && poa === null) {
      const agreement = await currentGridAgreement({...scope,pointId:saved.pointId,documentId:document})
      if (!agreement || agreement.contractId !== saved.agreementContract) hold()
    } else if (document !== null) {
      if (!document || !poa) hold()
      const current = await resolveAuthorizationForOperation({...scope, requiredScope: 'facility_information'})
      if (!current.allowed || current.authorizationId !== document || current.powerOfAttorneyId !== poa) hold()
      await assertGridScope(scope, saved.pointId, current.authorizationId)
    } else {
      if (!contract || poa !== null) hold()
      const current = await isContractOperationallyReadyForSite(scope)
      if (!current.ready || current.contractId !== contract) hold()
    }
    if (!isDeepStrictEqual(saved, basis(message))) hold()
  }
}
