import { databaseSearch, readByIds } from '@/lib/db/completeRead'
import { isBillingPartner, protectedCustomerIds } from '@/lib/customers/protectedIdentity'
import { isUnderlayWriteBusy, underlayWriteError } from '@/lib/billing/underlayPeriodOverlap'
import { loadMeteringResolutionRequirements } from '@/lib/metering/contractMeteringResolution'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { supabaseService } from '@/lib/supabase/service'
import type { UtiltsConsumptionContract } from '@/lib/ediel/utilts/consumptionContract'
import type {
  BillingUnderlayRow,
  GridOwnerDataRequestRow,
  GridOwnerDataRequestScope,
  MeteringValueRow,
  OutboundRequestRow,
  PartnerExportRow,
} from '@/lib/cis/types'
import type { CustomerSiteRow, MeteringPointRow } from '@/lib/masterdata/types'
import {
  createOutboundRequest,
  findOpenOutboundBySourceOrPeriod,
} from './db-outbound'
import {
  buildBatchKey,
  buildContractPayload,
  buildCustomerIdentityPayload,
  buildMeteringPointPayload,
  buildSitePayload,
  getCustomerExportContext,
  requireContextCompanyId,
  mergeJsonObjects,
} from './db-shared'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import {
  buildBillingReadinessMap,
  evaluateBillingUnderlayReadiness,
  isUnderlayCorrectionBlock,
  UNDERLAY_CORRECTION_ISSUE,
  type BillingReadinessResult,
} from './billingReadiness'

export async function listGridOwnerDataRequestsByCustomerId(
  customerId: string,
  options: { companyId?: string | null; limit?: number } = {}
): Promise<GridOwnerDataRequestRow[]> {
  let query = supabaseService
    .from('grid_owner_data_requests')
    .select('*')
    .eq('customer_id', customerId)

  if (options.companyId) {
    query = query.eq('company_id', options.companyId)
  }

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(options.limit ?? 50)

  if (error) throw error
  return (data ?? []) as GridOwnerDataRequestRow[]
}

export async function listAllGridOwnerDataRequests(options: {
  status?: string | null
  scope?: string | null
  query?: string | null
  companyId?: string | null
  limit?: number
} = {}): Promise<GridOwnerDataRequestRow[]> {
  let requestQuery = supabaseService
    .from('grid_owner_data_requests')
    .select('*')
    .order('created_at', { ascending: false })

  if (options.status && options.status !== 'all') {
    requestQuery = requestQuery.eq('status', options.status)
  }

  if (options.scope && options.scope !== 'all') {
    requestQuery = requestQuery.eq('request_scope', options.scope)
  }

  if (options.companyId) {
    requestQuery = requestQuery.eq('company_id', options.companyId)
  }

  const search = databaseSearch(options.query, {
    ids: ['id', 'customer_id', 'site_id', 'metering_point_id', 'grid_owner_id'],
    texts: ['request_scope', 'status', 'external_reference', 'notes', 'failure_reason'],
  })
  if (search) requestQuery = requestQuery.or(search)

  const { data, error } = await requestQuery.limit(options.limit ?? 200)
  if (error) throw error

  return (data ?? []) as GridOwnerDataRequestRow[]
}

async function withGridOwnerRequestLinks(values: MeteringValueRow[]): Promise<MeteringValueRow[]> {
  const rows = values.map((value) => ({ ...value, grid_owner_request_link_id: null as string | null }))
  const ids = rows.filter((row) => row.source_request_id !== null).map((row) => row.id)
  if (ids.length === 0) return rows

  type Link = { id: string; company_id: string; customer_id: string; request_id: string }
  let found: Link[]
  try {
    found = await readByIds<Link>(ids, (chunk) => supabaseService.from('gridex_operator_meter_request_links_v1')
      .select('id, company_id, customer_id, request_id').eq('source', 'meter_value').in('id', chunk))
  } catch (error) {
    console.warn('[metering-values] Kunde inte verifiera ursprungsbegärans länk', (error as { code?: string }).code)
    return rows
  }
  const links = new Map(found.map((row) => [row.id, row]))
  return rows.map((row) => {
    const link = links.get(row.id)
    if (!link || link.company_id !== row.company_id || link.customer_id !== row.customer_id) return row
    return { ...row, grid_owner_request_link_id: link.request_id }
  })
}

export async function listMeteringValuesByCustomerId(
  customerId: string,
  options: { companyId?: string | null; limit?: number } = {}
): Promise<MeteringValueRow[]> {
  if (!options.companyId) return []
  const query = supabaseService
    .from('metering_values_list_readable_v1')
    .select('*')
    .eq('company_id', options.companyId)
    .eq('customer_id', customerId)

  const { data, error } = await query
    .order('read_at', { ascending: false })
    .limit(options.limit ?? 100)

  if (error) throw error
  return withGridOwnerRequestLinks((data ?? []) as MeteringValueRow[])
}

export async function listAllMeteringValues(options: {
  query?: string | null
  companyId?: string | null
  limit?: number
} = {}): Promise<MeteringValueRow[]> {
  if (!options.companyId) return []
  let query = supabaseService
    .from('metering_values_list_readable_v1')
    .select('*')
    .eq('company_id', options.companyId)

  const search = databaseSearch(options.query, {
    ids: ['id', 'customer_id', 'site_id', 'metering_point_id', 'grid_owner_id'],
    texts: ['reading_type', 'quality_code', 'source_system'],
  })
  if (search) query = query.or(search)

  const { data, error } = await query
    .order('read_at', { ascending: false })
    .limit(options.limit ?? 200)

  if (error) throw error
  return withGridOwnerRequestLinks((data ?? []) as MeteringValueRow[])
}

/** De underlag som visade exporter pekar på, oavsett hur gamla de är. */
export async function listBillingUnderlaysByIds(ids: string[], companyId?: string | null): Promise<BillingUnderlayRow[]> {
  return readByIds<BillingUnderlayRow>(ids, (chunk, from, to) => {
    const query = supabaseService.from('billing_underlays').select('*').in('id', chunk)
    return (companyId ? query.eq('company_id', companyId) : query).order('id', { ascending: true }).range(from, to)
  })
}

export async function listBillingUnderlaysByCustomerId(
  customerId: string,
  options: { companyId?: string | null; limit?: number } = {}
): Promise<BillingUnderlayRow[]> {
  let query = supabaseService
    .from('billing_underlays')
    .select('*')
    .eq('customer_id', customerId)

  if (options.companyId) {
    query = query.eq('company_id', options.companyId)
  }

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(options.limit ?? 100)

  if (error) throw error
  return (data ?? []) as BillingUnderlayRow[]
}

export async function listPartnerExportsByCustomerId(
  customerId: string,
  options: { companyId?: string | null; limit?: number } = {}
): Promise<PartnerExportRow[]> {
  let query = supabaseService
    .from('partner_exports')
    .select('*')
    .eq('customer_id', customerId)

  if (options.companyId) {
    query = query.eq('company_id', options.companyId)
  }

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(options.limit ?? 100)

  if (error) throw error
  return (data ?? []) as PartnerExportRow[]
}

export async function createGridOwnerDataRequest(input: {
  actorUserId: string | null
  customerId: string
  siteId?: string | null
  meteringPointId?: string | null
  gridOwnerId?: string | null
  requestScope: GridOwnerDataRequestScope
  requestedPeriodStart?: string | null
  requestedPeriodEnd?: string | null
  externalReference?: string | null
  notes?: string | null
  automationOrigin?: string | null
  automationKey?: string | null
  operationId?: string | null
  authorizationDocumentId?: string | null
  requestPayload?: Record<string, unknown> | null
}): Promise<GridOwnerDataRequestRow> {
  const context = await getCustomerExportContext({
    actorUserId: input.actorUserId,
    customerId: input.customerId,
    siteId: input.siteId ?? null,
    meteringPointId: input.meteringPointId ?? null,
  })

  const companyId = requireContextCompanyId(context, 'Skapa nätägarbegäran')
  await requireCompanyOperationalForWrites(companyId)

  // Metering values are requested at the resolution the customer's contract
  // needs (month / hour / quarter-hour), capped by what the meter delivers.
  let resolutionPayload: Record<string, unknown> = {}
  if (input.requestScope === 'meter_values' && input.meteringPointId && !input.requestPayload?.requested_resolution) {
    // Resolve the contract on the Swedish delivery day without changing the UTC period key.
    const start = input.requestedPeriodStart
    const requirement = (
      await loadMeteringResolutionRequirements({
        companyId,
        meteringPointIds: [input.meteringPointId],
        customerByPoint: new Map([[input.meteringPointId, input.customerId]]),
        onDate: start && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(start)
          ? stockholmDateForInstant(start)
          : start?.slice(0, 10) ?? null,
      })
    ).get(input.meteringPointId)
    if (requirement) {
      resolutionPayload = {
        requested_resolution: requirement.requestResolution,
        requested_resolution_source: requirement.source,
        contract_resolution: requirement.contractResolution,
        meter_cannot_deliver_contract_resolution: requirement.meterCannotDeliver,
      }
    }
  }

  const requestPayload = mergeJsonObjects({ ...resolutionPayload, ...(input.requestPayload ?? {}) }, {
    company_id: companyId,
    request_scope: input.requestScope,
    requested_period_start: input.requestedPeriodStart ?? null,
    requested_period_end: input.requestedPeriodEnd ?? null,
    external_reference: input.externalReference ?? null,
    operation_id: input.operationId ?? null,
    authorization_document_id: input.authorizationDocumentId ?? null,
    ...buildCustomerIdentityPayload(context),
    ...buildSitePayload(context.site),
    ...buildMeteringPointPayload(context.meteringPoint),
    ...buildContractPayload(context.contract),
  })

  const insertPayload = {
    customer_id: input.customerId,
    site_id: input.siteId ?? null,
    metering_point_id: input.meteringPointId ?? null,
    grid_owner_id: input.gridOwnerId ?? null,
    authorization_document_id: input.authorizationDocumentId ?? null,
    request_scope: input.requestScope,
    requested_period_start: input.requestedPeriodStart ?? null,
    requested_period_end: input.requestedPeriodEnd ?? null,
    external_reference: input.externalReference ?? null,
    operation_id: input.operationId ?? null,
    notes: input.notes ?? null,
    request_payload: requestPayload,
    response_payload: {},
    automation_origin: input.automationOrigin ?? null,
    automation_key: input.automationKey ?? null,
    created_by: input.actorUserId,
    updated_by: input.actorUserId,
  }

  // Tenant, ownership and dedupe (automation key / operation scope) are enforced in one transaction.
  const { data, error } = await supabaseService.rpc('gridex_create_grid_owner_data_request_v1', {
    p_company_id: companyId,
    p_request: insertPayload,
  })
  if (error) throw error
  const request = (data as { request?: GridOwnerDataRequestRow } | null)?.request
  if (!request) throw new Error('grid_owner_data_request_not_created')
  // Automation keys can outlive a change of customer at the same point.
  if (request.company_id !== companyId || request.customer_id !== insertPayload.customer_id
    || request.request_scope !== insertPayload.request_scope || request.site_id !== insertPayload.site_id
    || request.metering_point_id !== insertPayload.metering_point_id || request.grid_owner_id !== insertPayload.grid_owner_id
    || request.authorization_document_id !== insertPayload.authorization_document_id) {
    throw new Error('grid_owner_data_request_scope_mismatch')
  }
  return request
}

export async function createPartnerExport(input: {
  actorUserId: string | null
  customerId: string
  siteId?: string | null
  meteringPointId?: string | null
  billingUnderlayId?: string | null
  exportKind: 'billing_underlay' | 'meter_values' | 'customer_snapshot'
  targetSystem: string
  externalReference?: string | null
  exportBatchKey?: string | null
  idempotencyKey?: string | null
  adapterKey?: string | null
  payloadVersion?: string | null
  payload?: Record<string, unknown>
  notes?: string | null
}): Promise<PartnerExportRow> {
  const context = await getCustomerExportContext({
    actorUserId: input.actorUserId,
    customerId: input.customerId,
    siteId: input.siteId ?? null,
    meteringPointId: input.meteringPointId ?? null,
  })

  const companyId = requireContextCompanyId(context, 'Skapa partnerexport')
  await requireCompanyOperationalForWrites(companyId)
  // R19. The billing partner gets all details, others get nothing about a protected customer.
  // The database refuses the row as well; asked here so the person gets a clear answer.
  const billingPartner = isBillingPartner(input.targetSystem)
  if (!billingPartner && (await protectedCustomerIds(companyId)).has(input.customerId)) {
    throw new Error('Exporten kan bara lämnas till faktureringspartnern. Kunden hanteras av behörig handläggare.')
  }

  const enrichedPayload = mergeJsonObjects(input.payload ?? {}, {
    company_id: companyId,
    export_kind: input.exportKind,
    target_system: input.targetSystem,
    payload_version: input.payloadVersion ?? 'partner_export_v4c',
    adapter_key: input.adapterKey ?? 'gridex_billing_partner_v1',
    idempotency_key: input.idempotencyKey ?? null,
    external_reference: input.externalReference ?? null,
    billing_underlay_id: input.billingUnderlayId ?? null,
    notes: input.notes ?? null,
    ...buildCustomerIdentityPayload(context, { billingPartner }),
    ...buildSitePayload(context.site, { billingPartner }),
    ...buildMeteringPointPayload(context.meteringPoint),
    ...buildContractPayload(context.contract),
  })

  const { data, error } = await supabaseService
    .from('partner_exports')
    .insert({
      company_id: companyId,
      customer_id: input.customerId,
      site_id: input.siteId ?? null,
      metering_point_id: input.meteringPointId ?? null,
      billing_underlay_id: input.billingUnderlayId ?? null,
      export_kind: input.exportKind,
      target_system: input.targetSystem,
      status: 'queued',
      external_reference: input.externalReference ?? null,
      export_batch_key: input.exportBatchKey ?? null,
      idempotency_key: input.idempotencyKey ?? null,
      adapter_key: input.adapterKey ?? 'gridex_billing_partner_v1',
      payload_version: input.payloadVersion ?? 'partner_export_v4c',
      payload: enrichedPayload,
      response_payload: {},
      created_by: input.actorUserId,
      updated_by: input.actorUserId,
    })
    .select('*')
    .single()

  if (error) throw error
  return data as PartnerExportRow
}

export async function listAllBillingUnderlays(options: {
  status?: string | null
  query?: string | null
  companyId?: string | null
  limit?: number
} = {}): Promise<BillingUnderlayRow[]> {
  let queryBuilder = supabaseService
    .from('billing_underlays')
    .select('*')
    .order('created_at', { ascending: false })

  if (options.status && options.status !== 'all') {
    queryBuilder = queryBuilder.eq('status', options.status)
  }

  if (options.companyId) {
    queryBuilder = queryBuilder.eq('company_id', options.companyId)
  }

  const search = databaseSearch(options.query, {
    ids: ['id', 'customer_id', 'site_id', 'metering_point_id', 'grid_owner_id'],
    texts: ['status', 'source_system', 'failure_reason'],
  })
  if (search) queryBuilder = queryBuilder.or(search)

  const { data, error } = await queryBuilder.limit(options.limit ?? 200)
  if (error) throw error

  return (data ?? []) as BillingUnderlayRow[]
}

/** Exporterna för just de här underlagen, oavsett hur många senare exporter bolaget har. */
/** Bolagets exporter. Utan valt bolag läser plattformens översikt alla bolag, som tidigare. */
function partnerExports(companyId: string | null | undefined) {
  const query = supabaseService.from('partner_exports').select('*')
  return companyId ? query.eq('company_id', companyId) : query
}

export async function listPartnerExportsForUnderlays(companyId: string | null, underlayIds: string[]): Promise<PartnerExportRow[]> {
  const rows: PartnerExportRow[] = []
  for (let index = 0; index < underlayIds.length; index += 50) {
    const { data, error } = await partnerExports(companyId)
      .in('billing_underlay_id', underlayIds.slice(index, index + 50)).order('created_at', { ascending: false })
    if (error) throw error
    rows.push(...((data ?? []) as PartnerExportRow[]))
  }
  return rows
}

export async function listAllPartnerExports(options: {
  status?: string | null
  exportKind?: string | null
  query?: string | null
  companyId?: string | null
  limit?: number
} = {}): Promise<PartnerExportRow[]> {
  let queryBuilder = partnerExports(options.companyId)
    .order('created_at', { ascending: false })

  if (options.status && options.status !== 'all') {
    queryBuilder = queryBuilder.eq('status', options.status)
  }

  if (options.exportKind && options.exportKind !== 'all') {
    queryBuilder = queryBuilder.eq('export_kind', options.exportKind)
  }

  const search = databaseSearch(options.query, {
    ids: ['id', 'customer_id', 'site_id', 'metering_point_id', 'billing_underlay_id'],
    texts: ['export_kind', 'status', 'target_system', 'external_reference', 'failure_reason'],
  })
  if (search) queryBuilder = queryBuilder.or(search)

  const { data, error } = await queryBuilder.limit(options.limit ?? 200)
  if (error) throw error

  return (data ?? []) as PartnerExportRow[]
}

export async function updateGridOwnerDataRequestBusiness(input: {
  actorUserId: string
  companyId: string
  customerId: string
  requestId: string
  originalStatus: string
  changes: Partial<Record<'status' | 'external_reference' | 'failure_reason' | 'notes' | 'admin_note', string | null>>
}): Promise<GridOwnerDataRequestRow> {
  const { data, error } = await supabaseService.rpc('gridex_update_grid_owner_request_business_v1', {
    p_request_id: input.requestId,
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_actor_id: input.actorUserId,
    p_original_status: input.originalStatus,
    p_changes: input.changes,
  })
  if (error) throw error
  if (!data) throw new Error('Begäran kunde inte sparas.')
  return data as GridOwnerDataRequestRow
}

export async function updateGridOwnerDataRequestStatus(input: {
  actorUserId: string
  requestId: string
  status: 'pending' | 'sent' | 'received' | 'failed' | 'cancelled'
  externalReference?: string | null
  failureReason?: string | null
  responsePayload?: Record<string, unknown>
  notes?: string | null
}): Promise<GridOwnerDataRequestRow> {
  const now = new Date().toISOString()

  const payload: Record<string, unknown> = {
    status: input.status,
    external_reference: input.externalReference ?? null,
    failure_reason: input.failureReason ?? null,
    updated_by: input.actorUserId,
    last_partner_response_at: now,
  }

  if (input.responsePayload !== undefined) {
    payload.response_payload = input.responsePayload
  }

  if (input.notes !== undefined) {
    payload.notes = input.notes ?? null
  }

  if (input.status === 'sent') payload.sent_at = now
  if (input.status === 'received') payload.received_at = now
  if (input.status === 'failed') payload.failed_at = now

  const { data, error } = await supabaseService
    .from('grid_owner_data_requests')
    .update(payload)
    .eq('id', input.requestId)
    .select('*')
    .single()

  if (error) throw error
  return data as GridOwnerDataRequestRow
}

export async function applyGridOwnerProviderStatus(input: {
  actorUserId: string
  companyId: string
  requestId: string
  sourceId: string
  kind: 'outbound' | 'ediel_received' | 'ediel_ack_positive' | 'ediel_ack_negative'
  failureReason?: string | null
  responsePatch?: Record<string, unknown>
}): Promise<GridOwnerDataRequestRow> {
  const { data, error } = await supabaseService.rpc('gridex_apply_grid_owner_provider_status_v1', {
    p_request_id: input.requestId,
    p_company_id: input.companyId,
    p_actor_id: input.actorUserId,
    p_source_id: input.sourceId,
    p_kind: input.kind,
    p_failure_reason: input.failureReason ?? null,
    p_response_patch: input.responsePatch ?? {},
  })
  if (error) throw error
  return data as GridOwnerDataRequestRow
}

export async function syncGridOwnerDataRequestFromOutbound(input: {
  actorUserId: string
  outboundRequest: OutboundRequestRow
  extraResponsePayload?: Record<string, unknown>
}): Promise<GridOwnerDataRequestRow | null> {
  const { outboundRequest } = input
  if (outboundRequest.source_type !== 'grid_owner_data_request' || !outboundRequest.source_id) return null
  if (!outboundRequest.company_id) throw new Error('Utskickets bolag saknas för nätägarbegäran.')

  return applyGridOwnerProviderStatus({
    actorUserId: input.actorUserId,
    companyId: outboundRequest.company_id,
    requestId: outboundRequest.source_id,
    sourceId: outboundRequest.id,
    kind: 'outbound',
    responsePatch: input.extraResponsePayload,
  })
}

export async function syncGridOwnerDataRequestReceivedFromEdiel(input: {
  actorUserId: string
  companyId: string
  requestId: string
  edielMessageId: string
  parsedPayload?: Record<string, unknown>
  ingestedMeterValueId?: string | null
  extraResponsePayload?: Record<string, unknown>
}): Promise<GridOwnerDataRequestRow> {
  return applyGridOwnerProviderStatus({
    actorUserId: input.actorUserId,
    companyId: input.companyId,
    requestId: input.requestId,
    sourceId: input.edielMessageId,
    kind: 'ediel_received',
    responsePatch: {
      edielMessageId: input.edielMessageId,
      parsedPayload: input.parsedPayload ?? {},
      ingestedMeterValueId: input.ingestedMeterValueId ?? null,
      receivedVia: 'inbound_ediel',
      ...(input.extraResponsePayload ?? {}),
    },
  })
}

export async function updatePartnerExportStatus(input: {
  actorUserId: string
  companyId: string
  customerId: string
  exportId: string
  originalStatus: string
  changes: Partial<Record<'status' | 'external_reference' | 'failure_reason' | 'admin_note', string | null>>
}): Promise<PartnerExportRow> {
  const { data, error } = await supabaseService.rpc('gridex_update_partner_export_business_v1', {
    p_export_id: input.exportId,
    p_company_id: input.companyId,
    p_customer_id: input.customerId,
    p_actor_id: input.actorUserId,
    p_original_status: input.originalStatus,
    p_changes: input.changes,
  })
  if (error) throw error
  return data as PartnerExportRow
}

function extractStringFromPayload(payload: Record<string, unknown> | undefined, keys: string[]): string | null {
  if (!payload) return null
  for (const key of keys) {
    const value = payload[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

function buildMeteringDedupeKey(input: {
  companyId: string
  meteringPointId: string
  readingType: string
  readAt: string
  periodStart?: string | null
  periodEnd?: string | null
}): string {
  return [
    input.companyId,
    input.meteringPointId,
    input.readingType,
    input.readAt,
    input.periodStart ?? 'no-period-start',
    input.periodEnd ?? 'no-period-end',
  ].join('|')
}

function isCorrectionInput(input: {
  readingType: string
  qualityCode?: string | null
  rawPayload?: Record<string, unknown>
}): boolean {
  const quality = String(input.qualityCode ?? '').toLowerCase()
  const rawCorrection = extractStringFromPayload(input.rawPayload, [
    'correctionReason',
    'correction_reason',
    'replacementReason',
    'replacement_reason',
  ])

  return (
    input.readingType === 'adjustment' ||
    quality.includes('correct') ||
    quality.includes('korr') ||
    quality.includes('rätt') ||
    Boolean(rawCorrection)
  )
}

export async function ingestMeteringValue(input: {
  actorUserId: string | null
  customerId: string
  siteId?: string | null
  meteringPointId: string
  sourceRequestId?: string | null
  gridOwnerId?: string | null
  readingType: 'consumption' | 'production' | 'estimated' | 'adjustment'
  valueKwh: number
  qualityCode?: string | null
  readAt: string
  periodStart?: string | null
  periodEnd?: string | null
  sourceSystem?: string
  rawPayload?: Record<string, unknown>
}): Promise<MeteringValueRow> {
  const context = await getCustomerExportContext({
    actorUserId: input.actorUserId,
    customerId: input.customerId,
    siteId: input.siteId ?? null,
    meteringPointId: input.meteringPointId,
  })
  const companyId = requireContextCompanyId(context, 'Registrera mätvärde')
  await requireCompanyOperationalForWrites(companyId)
  const sourceEdielMessageId = extractStringFromPayload(input.rawPayload, [
    'edielMessageId',
    'sourceEdielMessageId',
    'source_ediel_message_id',
  ])
  const canonicalDedupeKey = buildMeteringDedupeKey({
    companyId,
    meteringPointId: input.meteringPointId,
    readingType: input.readingType,
    readAt: input.readAt,
    periodStart: input.periodStart ?? null,
    periodEnd: input.periodEnd ?? null,
  })
  const isCorrection = isCorrectionInput({
    readingType: input.readingType,
    qualityCode: input.qualityCode ?? null,
    rawPayload: input.rawPayload ?? {},
  })

  const { data: existingData, error: existingError } = await supabaseService
    .from('metering_values')
    .select('*')
    .eq('company_id', companyId)
    .eq('canonical_dedupe_key', canonicalDedupeKey)
    .eq('is_current', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (existingError) throw existingError

  const existing = (existingData as MeteringValueRow | null) ?? null
  const existingValue = existing ? Number(existing.value_kwh) : null
  const shouldReplaceExisting = Boolean(
    existing &&
      (isCorrection ||
        existingValue === null ||
        Math.abs(existingValue - input.valueKwh) > 0.000001 ||
        existing.quality_code !== (input.qualityCode ?? null))
  )

  if (existing && !shouldReplaceExisting) {
    return existing
  }

  if (existing && shouldReplaceExisting) {
    const { error: replaceError } = await supabaseService
      .from('metering_values')
      .update({
        is_current: false,
        value_status: 'replaced',
        correction_reason:
          extractStringFromPayload(input.rawPayload, ['correctionReason', 'correction_reason']) ??
          'Nytt mätvärde ersatte tidigare rad med samma periodnyckel.',
      })
      .eq('id', existing.id)

    if (replaceError) throw replaceError
  }

  const revisionNumber = existing ? Number(existing.revision_number ?? 1) + 1 : 1
  const insertPayload: Record<string, unknown> = {
    company_id: companyId,
    customer_id: input.customerId,
    site_id: input.siteId ?? null,
    metering_point_id: input.meteringPointId,
    source_request_id: input.sourceRequestId ?? null,
    grid_owner_id: input.gridOwnerId ?? null,
    reading_type: input.readingType,
    value_kwh: input.valueKwh,
    quality_code: input.qualityCode ?? null,
    read_at: input.readAt,
    period_start: input.periodStart ?? null,
    period_end: input.periodEnd ?? null,
    source_system: input.sourceSystem ?? 'grid_owner',
    raw_payload: {
      ...(input.rawPayload ?? {}),
      tenant: {
        company_id: companyId,
        issues: context.tenantIssues,
      },
      canonical_dedupe_key: canonicalDedupeKey,
      previous_value_id: existing?.id ?? null,
    },
    source_ediel_message_id: sourceEdielMessageId,
    canonical_dedupe_key: canonicalDedupeKey,
    is_current: true,
    previous_value_id: existing?.id ?? null,
    revision_number: revisionNumber,
    correction_reason:
      existing || isCorrection
        ? extractStringFromPayload(input.rawPayload, ['correctionReason', 'correction_reason']) ??
          'Korrigerat eller ersatt mätvärde enligt mätvärdesflöde.'
        : null,
    value_status: 'current',
    created_by: input.actorUserId,
  }

  const { data, error } = await supabaseService
    .from('metering_values')
    .insert(insertPayload)
    .select('*')
    .single()

  if (error) throw error

  const row = data as MeteringValueRow

  if (existing) {
    await supabaseService
      .from('metering_values')
      .update({ replaced_by_value_id: row.id })
      .eq('id', existing.id)
  }

  return row
}

export async function ingestBillingUnderlay(input: {
  actorUserId: string | null
  customerId: string
  siteId?: string | null
  meteringPointId?: string | null
  sourceRequestId?: string | null
  gridOwnerId?: string | null
  underlayMonth?: number | null
  underlayYear?: number | null
  status: 'pending' | 'received' | 'validated' | 'exported' | 'failed'
  totalKwh?: number | string | null
  totalSekExVat?: number | null
  currency?: string
  sourceSystem?: string
  payload?: Record<string, unknown>
  failureReason?: string | null
  expectedCompanyId?: string
  immutableAttribution?: boolean
  boundSourceMessageId?: string
  boundContracts?: readonly UtiltsConsumptionContract[]
}): Promise<BillingUnderlayRow> {
  if (typeof input.totalKwh === 'string' && !input.immutableAttribution) throw new Error('utilts_consumption_binding_conflict:unbound_decimal')
  const now = new Date().toISOString()
  const context = await getCustomerExportContext({
    actorUserId: input.actorUserId,
    customerId: input.customerId,
    siteId: input.siteId ?? null,
    meteringPointId: input.meteringPointId ?? null,
  })
  const companyId = requireContextCompanyId(context, 'Registrera faktureringsunderlag')
  if (input.immutableAttribution) {
    if (!input.expectedCompanyId || companyId !== input.expectedCompanyId || context.customer?.id !== input.customerId ||
      (input.siteId && (!context.site || context.site.customer_id !== input.customerId || (context.site.grid_owner_id ?? null) !== (input.gridOwnerId ?? null))) ||
      (input.meteringPointId && (!context.meteringPoint || context.meteringPoint.customer_id !== input.customerId ||
        (context.meteringPoint.site_id ?? context.meteringPoint.customer_site_id ?? null) !== (input.siteId ?? null) || (context.meteringPoint.customer_site_id ?? context.meteringPoint.site_id ?? null) !== (input.siteId ?? null) ||
        (context.meteringPoint.grid_owner_id ?? null) !== (input.gridOwnerId ?? null)))) {
      throw new Error('utilts_consumption_binding_conflict:billing_ownership_changed')
    }
    if (!input.sourceRequestId) throw new Error('utilts_consumption_binding_conflict:billing_request_missing')
    const { data: request, error: requestError } = await supabaseService.from('grid_owner_data_requests')
      .select('company_id,customer_id,site_id,metering_point_id,grid_owner_id,request_scope').eq('id', input.sourceRequestId).eq('company_id', companyId).maybeSingle()
    if (requestError) throw requestError
    if (!request || request.customer_id !== input.customerId || request.site_id !== (input.siteId ?? null) ||
      request.metering_point_id !== (input.meteringPointId ?? null) || request.grid_owner_id !== (input.gridOwnerId ?? null) || request.request_scope !== 'billing_underlay') {
      throw new Error('utilts_consumption_binding_conflict:billing_request_changed')
    }
  }
  await requireCompanyOperationalForWrites(companyId)

  if (input.immutableAttribution) {
    if (!input.boundSourceMessageId || !input.boundContracts?.length) throw new Error('utilts_consumption_binding_conflict:billing_binding_missing')
    // Stored contracts, complete contributor membership and ownership locks are
    // resolved again in the same database transaction as the authoritative insert.
    const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_consume_utilts_billing_v1', args: {
      p_company_id: string; p_source_message_id: string; p_actor_id: string | null; p_expected_contracts: readonly UtiltsConsumptionContract[]
    }) => PromiseLike<{ data: unknown; error: unknown }>
    const args = { p_company_id: companyId, p_source_message_id: input.boundSourceMessageId, p_actor_id: input.actorUserId, p_expected_contracts: input.boundContracts }
    let { data, error } = await rpc('gridex_consume_utilts_billing_v1', args)
    // En samtidig export eller rättelse av samma underlag får inte fälla meddelandet.
    for (let attempt = 1; attempt <= 3 && isUnderlayWriteBusy(error); attempt++) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 250));
      ({ data, error } = await rpc('gridex_consume_utilts_billing_v1', args))
    }
    if (error) throw underlayWriteError(error)
    if (!data || typeof data !== 'object' || !('id' in data)) throw new Error('utilts_consumption_binding_conflict:billing_result_missing')
    return data as BillingUnderlayRow
  }

  const insertPayload: Record<string, unknown> = {
    company_id: companyId,
    customer_id: input.customerId,
    site_id: input.siteId ?? null,
    metering_point_id: input.meteringPointId ?? null,
    source_request_id: input.sourceRequestId ?? null,
    grid_owner_id: input.gridOwnerId ?? null,
    underlay_month: input.underlayMonth ?? null,
    underlay_year: input.underlayYear ?? null,
    status: input.status,
    total_kwh: input.totalKwh ?? null,
    total_sek_ex_vat: input.totalSekExVat ?? null,
    currency: input.currency ?? 'SEK',
    source_system: input.sourceSystem ?? 'grid_owner',
    payload: {
      ...(input.payload ?? {}),
      tenant: {
        company_id: companyId,
        issues: context.tenantIssues,
      },
    },
    failure_reason: input.failureReason ?? null,
    readiness_status: 'not_checked',
    readiness_issues: [],
    created_by: input.actorUserId,
    updated_by: input.actorUserId,
  }

  if (input.status === 'received') insertPayload.received_at = now
  if (input.status === 'validated') insertPayload.validated_at = now
  if (input.status === 'exported') insertPayload.exported_at = now

  const { data, error } = await supabaseService
    .from('billing_underlays')
    .insert(insertPayload)
    .select('*')
    .single()

  if (error) throw underlayWriteError(error)
  return data as BillingUnderlayRow
}


export async function updateBillingUnderlayReadiness(input: {
  actorUserId: string
  underlayId: string
  readiness: BillingReadinessResult
}): Promise<void> {
  const { error } = await supabaseService
    .from('billing_underlays')
    .update({
      readiness_status: input.readiness.status,
      readiness_issues: input.readiness.issues,
      updated_by: input.actorUserId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.underlayId)

  if (error) throw error
}

export async function queueReadyBillingUnderlayExports(input: {
  actorUserId: string
  underlays: BillingUnderlayRow[]
  meterValues: MeteringValueRow[]
  partnerExports: PartnerExportRow[]
  targetSystem?: string | null
  batchKey: string
}): Promise<{
  created: PartnerExportRow[]
  readinessByUnderlayId: Map<string, BillingReadinessResult>
  createdCount: number
  skippedCount: number
  flaggedCount: number
  blockedCount: number
  candidateCount: number
}> {
  const readinessByUnderlayId = buildBillingReadinessMap({
    underlays: input.underlays,
    meterValues: input.meterValues,
    partnerExports: input.partnerExports,
  })
  const created: PartnerExportRow[] = []

  for (const underlay of input.underlays) {
    const readiness = readinessByUnderlayId.get(underlay.id) ?? evaluateBillingUnderlayReadiness({
      underlay,
      meterValues: input.meterValues,
      existingExport: null,
    })

    await updateBillingUnderlayReadiness({
      actorUserId: input.actorUserId,
      underlayId: underlay.id,
      readiness,
    })

    if (!readiness.isExportable) continue

    let exportRow: PartnerExportRow
    try {
      exportRow = await createPartnerExport({
        actorUserId: input.actorUserId,
        customerId: underlay.customer_id,
        siteId: underlay.site_id,
        meteringPointId: underlay.metering_point_id,
        billingUnderlayId: underlay.id,
        exportKind: 'billing_underlay',
        targetSystem: input.targetSystem || 'billing_partner',
        exportBatchKey: input.batchKey,
        payload: {
          exportBatchKey: input.batchKey,
          underlayYear: underlay.underlay_year,
          underlayMonth: underlay.underlay_month,
          sourceSystem: underlay.source_system,
          readinessStatus: readiness.status,
          readinessIssues: readiness.issues,
          matchedMeterValueCount: readiness.matchedMeterValueCount,
          exportMode: 'partial_batch_ready_rows_only',
        },
        notes: `Köad via 6C-readiness. Ofullständiga rader i samma period flaggas men stoppar inte färdiga rader. Batch ${input.batchKey}.`,
      })
    } catch (error) {
      if (!isUnderlayCorrectionBlock(error)) throw error
      // En rättelse stoppar bara den egna raden, även när den sparas efter att listan lästes.
      const blocked: BillingReadinessResult = { ...readiness, status: 'blocked', label: 'Ej redo', isExportable: false, issues: [...readiness.issues, UNDERLAY_CORRECTION_ISSUE], targetAction: 'review' }
      readinessByUnderlayId.set(underlay.id, blocked)
      await updateBillingUnderlayReadiness({ actorUserId: input.actorUserId, underlayId: underlay.id, readiness: blocked })
      continue
    }

    created.push(exportRow)
  }

  const readinessValues = Array.from(readinessByUnderlayId.values())

  return {
    created,
    readinessByUnderlayId,
    createdCount: created.length,
    skippedCount: Math.max(0, input.underlays.length - created.length),
    flaggedCount: readinessValues.filter((row) => row.status === 'warning').length,
    blockedCount: readinessValues.filter((row) => row.status === 'blocked' || row.status === 'requires_correction').length,
    candidateCount: input.underlays.length,
  }
}

export async function bulkQueueMissingMeterValues(params: {
  actorUserId: string
  sites: CustomerSiteRow[]
  meteringPoints: MeteringPointRow[]
  existingMeterValuePointIds: Set<string>
  periodStart?: string | null
  periodEnd?: string | null
}): Promise<{
  batchKey: string
  createdCount: number
  skippedCount: number
}> {
  const batchKey = buildBatchKey('meter_values')
  let createdCount = 0
  let skippedCount = 0

  for (const point of params.meteringPoints) {
    if (!point.id) {
      skippedCount += 1
      continue
    }

    if (params.existingMeterValuePointIds.has(point.id)) {
      skippedCount += 1
      continue
    }

    const site = params.sites.find((row) => row.id === point.site_id)
    if (!site) {
      skippedCount += 1
      continue
    }

    const existing = await findOpenOutboundBySourceOrPeriod({
      requestType: 'meter_values',
      customerId: site.customer_id,
      siteId: site.id,
      meteringPointId: point.id,
      periodStart: params.periodStart ?? null,
      periodEnd: params.periodEnd ?? null,
    })

    if (existing) {
      skippedCount += 1
      continue
    }

    await createOutboundRequest({
      actorUserId: params.actorUserId,
      customerId: site.customer_id,
      siteId: site.id,
      meteringPointId: point.id,
      gridOwnerId: point.grid_owner_id ?? site.grid_owner_id ?? null,
      requestType: 'meter_values',
      sourceType: 'bulk_generation',
      sourceId: null,
      periodStart: params.periodStart ?? null,
      periodEnd: params.periodEnd ?? null,
      payload: {
        automation: 'missing_meter_values',
        meter_point_id: point.meter_point_id,
      },
      dispatchBatchKey: batchKey,
    })

    createdCount += 1
  }

  return { batchKey, createdCount, skippedCount }
}

export async function bulkQueueMissingBillingUnderlays(params: {
  actorUserId: string
  sites: CustomerSiteRow[]
  meteringPoints: MeteringPointRow[]
  existingUnderlayKeys: Set<string>
  underlayYear: number
  underlayMonth: number
  periodStart: string
  periodEnd: string
}): Promise<{
  batchKey: string
  createdCount: number
  skippedCount: number
}> {
  const batchKey = buildBatchKey('billing_underlay')
  let createdCount = 0
  let skippedCount = 0

  for (const point of params.meteringPoints) {
    if (!point.id) {
      skippedCount += 1
      continue
    }

    const key = `${point.id}:${params.underlayYear}:${params.underlayMonth}`
    if (params.existingUnderlayKeys.has(key)) {
      skippedCount += 1
      continue
    }

    const site = params.sites.find((row) => row.id === point.site_id)
    if (!site) {
      skippedCount += 1
      continue
    }

    const existing = await findOpenOutboundBySourceOrPeriod({
      requestType: 'billing_underlay',
      customerId: site.customer_id,
      siteId: site.id,
      meteringPointId: point.id,
      periodStart: params.periodStart,
      periodEnd: params.periodEnd,
    })

    if (existing) {
      skippedCount += 1
      continue
    }

    await createOutboundRequest({
      actorUserId: params.actorUserId,
      customerId: site.customer_id,
      siteId: site.id,
      meteringPointId: point.id,
      gridOwnerId: point.grid_owner_id ?? site.grid_owner_id ?? null,
      requestType: 'billing_underlay',
      sourceType: 'bulk_generation',
      sourceId: null,
      periodStart: params.periodStart,
      periodEnd: params.periodEnd,
      payload: {
        automation: 'missing_billing_underlay',
        underlayYear: params.underlayYear,
        underlayMonth: params.underlayMonth,
        meter_point_id: point.meter_point_id,
      },
      dispatchBatchKey: batchKey,
    })

    createdCount += 1
  }

  return { batchKey, createdCount, skippedCount }
}
