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
  const {resolveCurrentInfoRequestScopeAuthorization} = await import('@/lib/onboarding/infoRequestAuthorization')
  const current = await resolveCurrentInfoRequestScopeAuthorization({
    company_id:companyId,customer_id:customerId,site_id:siteId,metering_point_id:pointId,
  })
  return current.scopes.some(row => row.authorization_document_id === documentId && row.covers_grid_owner_data === true)
    ? { contractId: data.customer_contract_id } : null
}

function basis(m: EdielMessageRow) {
  const p = m.parsed_payload
  return {
    messageId: m.id, companyId: m.company_id, customerId: m.customer_id, siteId: m.site_id,
    ownerId: m.grid_owner_id, pointId: m.metering_point_id, requestId: m.grid_owner_data_request_id,
    intentId: m.intent_id, outboundId: m.outbound_request_id, routeId: m.communication_route_id,
    family: m.message_family, code: m.message_code, body: m.raw_payload, environment: m.environment,
    draft: p?.draftType, linkedRequest: p?.gridOwnerDataRequestId,
    agreementContract: p?.agreement_contract_id,
    document: p?.authorization_document_id, poa: p?.power_of_attorney_id, contract: p?.customer_contract_id,
  }
}

// Facility lookups have a separate grid_owner_information_request. An ordinary
// data request must retain its own authority even if a newer grant now exists.
export function z01SendAuthority(message: EdielMessageRow) {
  if (message.message_family !== 'PRODAT' || message.message_code !== 'Z01') return null
  const saved = structuredClone(basis(message))
  if (!saved.requestId && !saved.linkedRequest && saved.draft !== 'prodat_customer_masterdata_outbound') {
    if (saved.environment === 'production' && saved.draft !== 'facility_lookup_prodat_z01_outbound') hold()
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
    } else {
      if (!contract || poa !== null) hold()
      const current = await isContractOperationallyReadyForSite(scope)
      if (!current.ready || current.contractId !== contract) hold()
    }
    if (!isDeepStrictEqual(saved, basis(message))) hold()
  }
}
