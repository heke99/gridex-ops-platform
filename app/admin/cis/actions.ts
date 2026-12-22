// app/admin/cis/actions.ts
'use server'

import { revalidatePath } from 'next/cache'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { isPlatformAdminContext, requireAdminActionAccess, requirePlatformAdminActionAccess } from '@/lib/admin/guards'
import { supabaseService } from '@/lib/supabase/service'
import {
  bulkQueueMissingBillingUnderlays,
  bulkQueueReadySupplierSwitches,
  createOutboundRequest,
  ingestBillingUnderlay,
  ingestMeteringValue,
  saveCommunicationRoute,
  syncGridOwnerDataRequestFromOutbound,
  updateGridOwnerDataRequestBusiness,
  updateOutboundRequestBusiness,
  updatePartnerExportStatus,
} from '@/lib/cis/db'
import { listMeteringPointsBySiteIds } from '@/lib/masterdata/db'
import {
  createSupplierSwitchEvent,
  getSupplierSwitchRequestById,
  listAllSupplierSwitchRequests,
  syncCustomerOperationsForCustomer,
  updateSupplierSwitchRequestStatus,
} from '@/lib/operations/db'
import type { CustomerSiteRow } from '@/lib/masterdata/types'
import type { OutboundRequestRow } from '@/lib/cis/types'
import type { SupplierSwitchRequestRow } from '@/lib/operations/types'
import { ensureInitialSwitchEdielAutomation } from '@/lib/operations/edielAutomation'
import { ensureAndPrepareUtiltsFromDataRequest } from '@/lib/cis/edielAutomation'
import { bulkQueueReadyBillingExportsAction } from '@/app/admin/operations/control-actions'
import { assertUserCanOperateCompany, getOperationalCompanyScope } from '@/lib/tenant/scope'
import { resolveAdminSelectedCompanyReadScope } from '@/lib/tenant/adminScope'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { bulkMeteringEnvironment, loadBulkMeteringCoverage, queueStaffBulkMeteringRequests } from '@/lib/cis/bulkMeteringCoverage'

function formValue(formData: FormData, key: string): string | null {
  const value = formData.get(key)
  return typeof value === 'string' ? value : null
}

function normalizeBoolean(value: string | null): boolean {
  return value === 'true' || value === 'on'
}

function normalizeNumber(value: string | null): number | null {
  if (!value) return null
  const parsed = Number(value.replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : null
}

function normalizeMonth(value: string | null): number | null {
  const parsed = value ? Number(value) : NaN
  return Number.isInteger(parsed) ? parsed : null
}

function normalizeYear(value: string | null): number | null {
  const parsed = value ? Number(value) : NaN
  return Number.isInteger(parsed) ? parsed : null
}

function normalizeDateTime(value: string | null): string | null {
  if (!value) return null
  return value
}

function normalizeMonthInput(value: string | null): { month: number; year: number } | null {
  if (!value) return null
  const match = /^(\d{4})-(\d{2})$/.exec(value)
  if (!match) return null

  return {
    year: Number(match[1]),
    month: Number(match[2]),
  }
}

function buildMonthPeriod(monthInput: string | null): {
  periodStart: string
  periodEnd: string
  year: number
  month: number
} | null {
  const parsed = normalizeMonthInput(monthInput)
  if (!parsed) return null

  const start = new Date(Date.UTC(parsed.year, parsed.month - 1, 1))
  const end = new Date(Date.UTC(parsed.year, parsed.month, 0))

  return {
    year: parsed.year,
    month: parsed.month,
    periodStart: start.toISOString().slice(0, 10),
    periodEnd: end.toISOString().slice(0, 10),
  }
}

async function getActor() {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) throw new Error('Unauthorized')
  return user
}

async function insertAuditLog(params: {
  actorUserId: string
  companyId?: string | null
  entityType: string
  entityId: string
  action: string
  newValues?: unknown
  metadata?: unknown
}) {
  // company_id makes the entry visible in the tenant-scoped audit view.
  const { error } = await supabaseService.from('audit_logs').insert({
    actor_user_id: params.actorUserId,
    company_id: params.companyId ?? null,
    entity_type: params.entityType,
    entity_id: params.entityId,
    action: params.action,
    new_values: params.newValues ?? null,
    metadata: params.metadata ?? null,
  })

  if (error) throw error
}

async function assertEntityCompanyAccess(params: {
  actorUserId: string
  table: string
  id: string
  requiresOperationalWrite?: boolean
}): Promise<string | null> {
  const { data, error } = await supabaseService
    .from(params.table)
    .select('company_id')
    .eq('id', params.id)
    .maybeSingle()

  if (error) throw error
  if (!data) throw new Error('Raden hittades inte eller är inte tillgänglig.')

  const companyId = typeof data.company_id === 'string' ? data.company_id : null
  if (companyId) {
    await assertUserCanOperateCompany(params.actorUserId, companyId)
    if (params.requiresOperationalWrite) {
      await requireCompanyOperationalForWrites(companyId)
    }
  }

  return companyId
}


// Bulk queue actions work on the selected company only. A platform admin with
// no selected company keeps the cross-tenant view; anyone else must have one.
async function resolveBulkCompanyScope(
  access: Awaited<ReturnType<typeof requireAdminActionAccess>>
): Promise<string | null> {
  const scope = await resolveAdminSelectedCompanyReadScope(access)
  if (!scope.companyId) return null
  return assertUserCanOperateCompany(access.userId, scope.companyId)
}

async function syncCustomerOperationsAfterCisChange(
  customerId: string
): Promise<void> {
  if (!customerId) return

  const supabase = await createSupabaseServerClient()
  await syncCustomerOperationsForCustomer(supabase, customerId)
}

async function syncSwitchRequestFromOutbound(params: {
  outboundRequest: OutboundRequestRow
  actorUserId: string
}): Promise<SupplierSwitchRequestRow | null> {
  const { outboundRequest } = params

  if (
    outboundRequest.request_type !== 'supplier_switch' ||
    outboundRequest.source_type !== 'supplier_switch_request' ||
    !outboundRequest.source_id
  ) {
    return null
  }

  const supabase = await createSupabaseServerClient()
  const switchRequest = await getSupplierSwitchRequestById(
    supabase,
    outboundRequest.source_id
  )

  if (!switchRequest) {
    return null
  }

  await createSupplierSwitchEvent(supabase, {
    switchRequestId: switchRequest.id,
    eventType: 'outbound_status_sync',
    eventStatus: outboundRequest.status,
    message: `Outbound ${outboundRequest.id} uppdaterad till ${outboundRequest.status}.`,
    payload: {
      outboundRequestId: outboundRequest.id,
      outboundStatus: outboundRequest.status,
      outboundChannelType: outboundRequest.channel_type,
      externalReference: outboundRequest.external_reference,
      failureReason: outboundRequest.failure_reason,
    },
  })

  if (outboundRequest.status === 'sent') {
    if (['draft', 'queued'].includes(switchRequest.status)) {
      return updateSupplierSwitchRequestStatus(supabase, {
        requestId: switchRequest.id,
        status: 'submitted',
        externalReference:
          outboundRequest.external_reference ?? switchRequest.external_reference,
      })
    }

    return switchRequest
  }

  if (outboundRequest.status === 'acknowledged') {
    if (['draft', 'queued', 'submitted'].includes(switchRequest.status)) {
      return updateSupplierSwitchRequestStatus(supabase, {
        requestId: switchRequest.id,
        status: 'submitted',
        externalReference:
          outboundRequest.external_reference ?? switchRequest.external_reference,
      })
    }

    return switchRequest
  }

  if (
    outboundRequest.status === 'failed' ||
    outboundRequest.status === 'cancelled'
  ) {
    if (!['completed', 'rejected', 'failed'].includes(switchRequest.status)) {
      return updateSupplierSwitchRequestStatus(supabase, {
        requestId: switchRequest.id,
        status: 'failed',
        externalReference:
          outboundRequest.external_reference ?? switchRequest.external_reference,
        failureReason:
          outboundRequest.failure_reason ??
          (outboundRequest.status === 'cancelled'
            ? 'Utskicket avbröts manuellt.'
            : 'Utskicket misslyckades.'),
      })
    }

    return switchRequest
  }

  return switchRequest
}

export async function saveCommunicationRouteAction(
  formData: FormData
): Promise<void> {
  const access = await requirePlatformAdminActionAccess()

  const actor = await getActor()
  const companyScope = await getOperationalCompanyScope(access.userId)
  const formCompanyId = formValue(formData, 'company_id')
  const companyId = isPlatformAdminContext(access)
    ? formCompanyId || companyScope.companyId
    : companyScope.companyId

  if (!isPlatformAdminContext(access) && !companyId) {
    throw new Error('Välj bolag först.')
  }

  const saved = await saveCommunicationRoute({
    actorUserId: actor.id,
    companyId,
    id: formValue(formData, 'id') || undefined,
    routeName: formValue(formData, 'route_name') ?? '',
    isActive: normalizeBoolean(formValue(formData, 'is_active')),
    routeScope:
      (formValue(formData, 'route_scope') as
        | 'supplier_switch'
        | 'customer_masterdata'
        | 'meter_values'
        | 'billing_underlay'
        | null) ?? 'meter_values',
    routeType:
      (formValue(formData, 'route_type') as
        | 'partner_api'
        | 'ediel_partner'
        | 'file_export'
        | 'email_manual'
        | null) ?? 'partner_api',
    gridOwnerId: formValue(formData, 'grid_owner_id') || null,
    targetSystem: formValue(formData, 'target_system') ?? 'partner_system',
    endpoint: formValue(formData, 'endpoint') || null,
    targetEmail: formValue(formData, 'target_email') || null,
    supportedPayloadVersion:
      formValue(formData, 'supported_payload_version') || null,
    notes: formValue(formData, 'notes') || null,
  })

  await insertAuditLog({
    actorUserId: actor.id,
    entityType: 'communication_route',
    entityId: saved.id,
    action: 'communication_route_saved',
    newValues: saved,
    metadata: {
      routeScope: saved.route_scope,
      routeType: saved.route_type,
    },
  })

  revalidatePath('/admin/integrations/routes')
  revalidatePath('/admin/outbound')
  revalidatePath('/admin/ediel')
  revalidatePath('/admin/ediel/control-tower')
}

export async function queueOutboundRequestAction(
  formData: FormData
): Promise<void> {
  await requireAdminActionAccess([
    'switching.write',
    'metering.write',
    'billing_underlay.write',
  ])

  const actor = await getActor()
  const customerId = formValue(formData, 'customer_id') ?? ''

  if (!customerId) throw new Error('Kunden kunde inte hittas. Ladda om sidan och försök igen.')

  await assertEntityCompanyAccess({
    actorUserId: actor.id,
    table: 'customers',
    id: customerId,
    requiresOperationalWrite: true,
  })

  const saved = await createOutboundRequest({
    actorUserId: actor.id,
    customerId,
    siteId: formValue(formData, 'site_id') || null,
    meteringPointId: formValue(formData, 'metering_point_id') || null,
    gridOwnerId: formValue(formData, 'grid_owner_id') || null,
    requestType:
      (formValue(formData, 'request_type') as
        | 'supplier_switch'
        | 'customer_masterdata'
        | 'meter_values'
        | 'billing_underlay'
        | null) ?? 'meter_values',
    sourceType: 'manual',
    sourceId: null,
    payload: {
      note: formValue(formData, 'payload_note') || null,
    },
    periodStart: formValue(formData, 'period_start') || null,
    periodEnd: formValue(formData, 'period_end') || null,
    externalReference: formValue(formData, 'external_reference') || null,
  })

  await insertAuditLog({
    actorUserId: actor.id,
    entityType: 'outbound_request',
    entityId: saved.id,
    action: 'outbound_request_queued_manual',
    newValues: saved,
    metadata: {
      customerId,
      requestType: saved.request_type,
    },
  })

  await syncCustomerOperationsAfterCisChange(customerId)

  revalidatePath('/admin/outbound')
  revalidatePath(`/admin/customers/${customerId}`)
  revalidatePath('/admin/operations')
  revalidatePath('/admin/operations/tasks')
  revalidatePath('/admin/ediel')
  revalidatePath('/admin/ediel/control-tower')
}

export async function updateOutboundRequestStatusAction(
  formData: FormData
): Promise<void> {
  const access = await requireAdminActionAccess([
    'switching.write',
    'metering.write',
    'billing_underlay.write',
  ])

  const actor = await getActor()
  const outboundRequestId = formValue(formData, 'outbound_request_id') ?? ''
  const customerId = formValue(formData, 'customer_id') ?? ''
  const originalStatus = formValue(formData, 'original_status')
  const status = formValue(formData, 'status')

  if (!outboundRequestId || !customerId) {
    throw new Error('Utskicket kunde inte hittas. Ladda om sidan och försök igen.')
  }
  if (!originalStatus || !status) throw new Error('Ladda om utskicket innan du sparar.')

  const companyId = await assertEntityCompanyAccess({
    actorUserId: actor.id,
    table: 'outbound_requests',
    id: outboundRequestId,
    requiresOperationalWrite: ['queued', 'prepared', 'sent'].includes(status),
  })
  if (!companyId) throw new Error('Utskickets bolag kunde inte verifieras.')
  if (!isPlatformAdminContext(access)) {
    const scope = await resolveAdminSelectedCompanyReadScope(access)
    if (scope.companyId !== companyId) throw new Error('Utskicket tillhör inte det valda bolaget.')
  }

  const changes: Parameters<typeof updateOutboundRequestBusiness>[0]['changes'] = {}
  if (status !== originalStatus) {
    changes.status = status
    if (status === 'sent' || status === 'acknowledged') {
      const reference = formValue(formData, 'manual_delivery_reference')?.trim()
      if (!reference || reference.length > 240) throw new Error('Ange referensen till det manuella kvittot.')
      changes.manual_delivery_reference = reference
    }
  }

  for (const [field, column] of [
    ['external_reference', 'external_reference'],
    ['response_payload_note', 'admin_note'],
    ['dispatch_step', 'dispatch_step'],
  ] as const) {
    const value = formValue(formData, field)
    if (value !== null && value !== formValue(formData, `original_${field}`)) {
      changes[column] = value || null
    }
  }

  const failureReason = formValue(formData, 'failure_reason')
  if (failureReason !== null && failureReason !== formValue(formData, 'original_failure_reason')
    && (failureReason || isPlatformAdminContext(access))) {
    changes.failure_reason = failureReason || null
  }

  if (Object.keys(changes).length === 0) return

  const saved = await updateOutboundRequestBusiness({
    actorUserId: actor.id, companyId, customerId, outboundRequestId, originalStatus, changes,
  })
  const savedCustomerId = saved.customer_id ?? customerId

  const syncedSwitch = changes.status
    ? await syncSwitchRequestFromOutbound({ outboundRequest: saved, actorUserId: actor.id })
    : null
  const syncedGridOwnerDataRequest = changes.status
    ? await syncGridOwnerDataRequestFromOutbound({ outboundRequest: saved, actorUserId: actor.id })
    : null

  await insertAuditLog({
    actorUserId: actor.id,
    companyId: saved.company_id ?? null,
    entityType: 'outbound_request',
    entityId: saved.id,
    action: 'outbound_request_status_updated',
    newValues: saved,
    metadata: {
      customerId: savedCustomerId,
      status: saved.status,
      syncedSwitchRequestId: syncedSwitch?.id ?? null,
      syncedSwitchStatus: syncedSwitch?.status ?? null,
      syncedGridOwnerDataRequestId: syncedGridOwnerDataRequest?.id ?? null,
      syncedGridOwnerDataRequestStatus: syncedGridOwnerDataRequest?.status ?? null,
    },
  })

  if (changes.status) await syncCustomerOperationsAfterCisChange(savedCustomerId)

  revalidatePath('/admin/outbound')
  revalidatePath('/admin/outbound/missing-meter-values')
  revalidatePath('/admin/outbound/ready-switches')
  revalidatePath('/admin/outbound/unresolved')
  revalidatePath(`/admin/customers/${savedCustomerId}`)
  revalidatePath('/admin/operations')
  revalidatePath('/admin/operations/tasks')
  revalidatePath('/admin/operations/switches')
  revalidatePath('/admin/metering')
  revalidatePath('/admin/billing')
  revalidatePath('/admin/ediel')
  revalidatePath('/admin/ediel/control-tower')
}

export async function updateGridOwnerDataRequestStatusAction(
  formData: FormData
): Promise<void> {
  const access = await requireAdminActionAccess(['metering.write', 'billing_underlay.write'])

  const actor = await getActor()
  const requestId = formValue(formData, 'request_id') ?? ''
  const customerId = formValue(formData, 'customer_id') ?? ''
  const originalStatus = formValue(formData, 'original_status')
  const status = formValue(formData, 'status')

  if (!requestId || !customerId) throw new Error('Begäran till nätägaren kunde inte hittas. Ladda om sidan och försök igen.')
  if (!originalStatus || !status) throw new Error('Ladda om nätägarbegäran innan du sparar.')

  const companyId = await assertEntityCompanyAccess({
    actorUserId: actor.id,
    table: 'grid_owner_data_requests',
    id: requestId,
    requiresOperationalWrite: true,
  })
  if (!companyId) throw new Error('Begärans bolag kunde inte verifieras.')

  const changes: Parameters<typeof updateGridOwnerDataRequestBusiness>[0]['changes'] = {}
  if (status !== originalStatus) changes.status = status

  for (const [field, column] of [
    ['external_reference', 'external_reference'], ['notes', 'notes'], ['response_payload_note', 'admin_note'],
  ] as const) {
    const value = formValue(formData, field)
    if (value !== null && value !== formValue(formData, `original_${field}`)) {
      changes[column] = value || null
    }
  }

  const failureReason = formValue(formData, 'failure_reason')
  if (failureReason !== null && failureReason !== formValue(formData, 'original_failure_reason')
    && (failureReason || isPlatformAdminContext(access))) {
    changes.failure_reason = failureReason || null
  }

  if (Object.keys(changes).length === 0) return

  const saved = await updateGridOwnerDataRequestBusiness({
    actorUserId: actor.id, companyId, customerId, requestId, originalStatus, changes,
  })

  const savedCustomerId = saved.customer_id

  await insertAuditLog({
    actorUserId: actor.id,
    companyId: saved.company_id ?? null,
    entityType: 'grid_owner_data_request',
    entityId: saved.id,
    action: 'grid_owner_data_request_status_updated',
    newValues: saved,
    metadata: {
      customerId: savedCustomerId,
      status: saved.status,
    },
  })

  await syncCustomerOperationsAfterCisChange(savedCustomerId)

  revalidatePath('/admin/metering')
  revalidatePath('/admin/billing')
  revalidatePath(`/admin/customers/${savedCustomerId}`)
  revalidatePath('/admin/operations')
  revalidatePath('/admin/operations/tasks')
  revalidatePath('/admin/ediel')
  revalidatePath('/admin/ediel/control-tower')
}

export async function updatePartnerExportStatusAction(
  formData: FormData
): Promise<void> {
  const access = await requireAdminActionAccess(['partner_exports.write'])

  const actor = await getActor()
  const exportId = formValue(formData, 'export_id') ?? ''
  const customerId = formValue(formData, 'customer_id') ?? ''
  const originalStatus = formValue(formData, 'original_status')
  const status = formValue(formData, 'status')

  if (!exportId || !customerId) {
    throw new Error('Partnerexporten kunde inte hittas. Ladda om sidan och försök igen.')
  }
  if (!originalStatus || !status) throw new Error('Ladda om partnerexporten innan du sparar.')
  if (status !== originalStatus && ['sent', 'acknowledged'].includes(status)) {
    throw new Error('Partnerintegrationen ansvarar för exportens leveransstatus och kvitton.')
  }

  const companyId = await assertEntityCompanyAccess({
    actorUserId: actor.id,
    table: 'partner_exports',
    id: exportId,
    requiresOperationalWrite: ['queued', 'sent'].includes(status),
  })
  if (!companyId) throw new Error('Partnerexportens bolag kunde inte verifieras.')

  const changes: Parameters<typeof updatePartnerExportStatus>[0]['changes'] = {}
  if (status !== originalStatus) changes.status = status

  for (const [field, column] of [
    ['external_reference', 'external_reference'],
    ['response_payload_note', 'admin_note'],
  ] as const) {
    const value = formValue(formData, field)
    if (value !== null && value !== formValue(formData, `original_${field}`)) {
      changes[column] = value || null
    }
  }

  const failureReason = formValue(formData, 'failure_reason')
  if (isPlatformAdminContext(access) && failureReason !== null
    && failureReason !== formValue(formData, 'original_failure_reason')) {
    changes.failure_reason = failureReason || null
  }

  if (Object.keys(changes).length === 0) return

  const saved = await updatePartnerExportStatus({
    actorUserId: actor.id, companyId, customerId, exportId, originalStatus, changes,
  })

  const savedCustomerId = saved.customer_id

  await insertAuditLog({
    actorUserId: actor.id,
    companyId: (saved as { company_id?: string | null }).company_id ?? null,
    entityType: 'partner_export',
    entityId: saved.id,
    action: 'partner_export_status_updated',
    newValues: saved,
    metadata: {
      customerId: savedCustomerId,
      status: saved.status,
    },
  })

  if (changes.status) await syncCustomerOperationsAfterCisChange(savedCustomerId)

  revalidatePath('/admin/partner-exports')
  revalidatePath('/admin/billing')
  revalidatePath(`/admin/customers/${savedCustomerId}`)
  revalidatePath('/admin/operations')
  revalidatePath('/admin/operations/tasks')
}

export async function ingestMeteringValueAction(
  formData: FormData
): Promise<void> {
  await requireAdminActionAccess(['metering.write'])

  const actor = await getActor()
  const customerId = formValue(formData, 'customer_id') ?? ''
  const meteringPointId = formValue(formData, 'metering_point_id') ?? ''
  const valueKwh = normalizeNumber(formValue(formData, 'value_kwh'))
  const readAt =
    normalizeDateTime(formValue(formData, 'read_at')) ?? new Date().toISOString()

  if (!customerId || !meteringPointId || valueKwh === null) {
    throw new Error('Välj kund och mätpunkt och ange mätvärdet i kWh.')
  }

  await assertEntityCompanyAccess({
    actorUserId: actor.id,
    table: 'customers',
    id: customerId,
    requiresOperationalWrite: true,
  })

  const saved = await ingestMeteringValue({
    actorUserId: actor.id,
    customerId,
    siteId: formValue(formData, 'site_id') || null,
    meteringPointId,
    sourceRequestId: formValue(formData, 'source_request_id') || null,
    gridOwnerId: formValue(formData, 'grid_owner_id') || null,
    readingType:
      (formValue(formData, 'reading_type') as
        | 'consumption'
        | 'production'
        | 'estimated'
        | 'adjustment'
        | null) ?? 'consumption',
    valueKwh,
    qualityCode: formValue(formData, 'quality_code') || null,
    readAt,
    periodStart: normalizeDateTime(formValue(formData, 'period_start')),
    periodEnd: normalizeDateTime(formValue(formData, 'period_end')),
    sourceSystem: formValue(formData, 'source_system') || 'grid_owner',
    rawPayload: {
      admin_note: formValue(formData, 'raw_payload_note') || null,
    },
  })

  await insertAuditLog({
    actorUserId: actor.id,
    companyId: saved.company_id ?? null,
    entityType: 'metering_value',
    entityId: saved.id,
    action: 'metering_value_ingested',
    newValues: saved,
    metadata: {
      customerId,
      meteringPointId,
    },
  })

  await syncCustomerOperationsAfterCisChange(customerId)

  revalidatePath('/admin/metering')
  revalidatePath('/admin/billing')
  revalidatePath(`/admin/customers/${customerId}`)
  revalidatePath('/admin/operations')
  revalidatePath('/admin/operations/tasks')
}

export async function ingestBillingUnderlayAction(
  formData: FormData
): Promise<void> {
  await requireAdminActionAccess(['billing_underlay.write'])

  const actor = await getActor()
  const customerId = formValue(formData, 'customer_id') ?? ''

  if (!customerId) {
    throw new Error('Kunden kunde inte hittas. Ladda om sidan och försök igen.')
  }

  await assertEntityCompanyAccess({
    actorUserId: actor.id,
    table: 'customers',
    id: customerId,
    requiresOperationalWrite: true,
  })

  const saved = await ingestBillingUnderlay({
    actorUserId: actor.id,
    customerId,
    siteId: formValue(formData, 'site_id') || null,
    meteringPointId: formValue(formData, 'metering_point_id') || null,
    sourceRequestId: formValue(formData, 'source_request_id') || null,
    gridOwnerId: formValue(formData, 'grid_owner_id') || null,
    underlayMonth: normalizeMonth(formValue(formData, 'underlay_month')),
    underlayYear: normalizeYear(formValue(formData, 'underlay_year')),
    status:
      (formValue(formData, 'status') as
        | 'pending'
        | 'received'
        | 'validated'
        | 'exported'
        | 'failed'
        | null) ?? 'received',
    totalKwh: normalizeNumber(formValue(formData, 'total_kwh')),
    totalSekExVat: normalizeNumber(formValue(formData, 'total_sek_ex_vat')),
    currency: formValue(formData, 'currency') || 'SEK',
    sourceSystem: formValue(formData, 'source_system') || 'grid_owner',
    payload: {
      admin_note: formValue(formData, 'payload_note') || null,
    },
    failureReason: formValue(formData, 'failure_reason') || null,
  })

  await insertAuditLog({
    actorUserId: actor.id,
    entityType: 'billing_underlay',
    entityId: saved.id,
    action: 'billing_underlay_ingested',
    newValues: saved,
    metadata: {
      customerId,
      siteId: saved.site_id,
      meteringPointId: saved.metering_point_id,
    },
  })

  await syncCustomerOperationsAfterCisChange(customerId)

  revalidatePath('/admin/billing')
  revalidatePath('/admin/partner-exports')
  revalidatePath(`/admin/customers/${customerId}`)
  revalidatePath('/admin/operations')
  revalidatePath('/admin/operations/tasks')
}

export async function queueSupplierSwitchOutboundAction(
  formData: FormData
): Promise<void> {
  const access = await requireAdminActionAccess(['switching.write'])
  const scope = await resolveAdminSelectedCompanyReadScope(access)

  const actor = await getActor()
  if (actor.id !== access.userId) throw new Error('Unauthorized')
  const supabase = await createSupabaseServerClient()
  const requestId = formValue(formData, 'request_id') ?? ''
  const communicationRouteId = formValue(formData, 'communication_route_id') || null

  if (!requestId) {
    throw new Error('Leverantörsbytet kunde inte hittas. Ladda om sidan och försök igen.')
  }

  const request = await getSupplierSwitchRequestById(supabase, requestId)

  const companyId = request?.company_id
  if (!request || !companyId || (!scope.isPlatformAdmin && scope.companyId !== companyId)) {
    throw new Error('Leverantörsbytet kunde inte hittas. Ladda om sidan och försök igen.')
  }

  await assertUserCanOperateCompany(actor.id, companyId)

  // Same gate, environment and send basis as every other way to send the switch.
  const automation = await ensureInitialSwitchEdielAutomation({
    actorUserId: actor.id,
    switchRequestId: request.id,
    communicationRouteId,
  })
  if (automation.blocked) {
    throw new Error(automation.blockers[0]?.message ?? 'Bytet kan inte skickas än. Det är för tidigt, eller så saknas uppgifter.')
  }

  const { message } = automation
  if (message) {
    await insertAuditLog({
      actorUserId: actor.id,
      companyId,
      entityType: 'ediel_message',
      entityId: message.id,
      action: 'supplier_switch_ediel_prepared',
      newValues: message,
      metadata: {
        customerId: request.customer_id,
        switchRequestId: request.id,
        queuedFrom: 'operations_switches_manual',
      },
    })
  }

  await syncCustomerOperationsAfterCisChange(request.customer_id)

  revalidatePath('/admin/outbound')
  revalidatePath('/admin/outbound/ready-switches')
  revalidatePath('/admin/operations')
  revalidatePath('/admin/operations/switches')
  revalidatePath('/admin/operations/tasks')
  revalidatePath(`/admin/customers/${request.customer_id}`)
  revalidatePath('/admin/ediel')
  revalidatePath('/admin/ediel/control-tower')
}

export async function prepareGridOwnerDataRequestEdielAction(
  formData: FormData
): Promise<void> {
  await requireAdminActionAccess(['metering.write', 'billing_underlay.write'])

  const actor = await getActor()
  const requestId = formValue(formData, 'request_id') ?? ''
  const utiltsCode =
    (formValue(formData, 'utilts_code') as 'E66' | 'E73' | null) ?? 'E73'
  const communicationRouteId = formValue(formData, 'communication_route_id') || null
  const quantity = normalizeNumber(formValue(formData, 'quantity'))
  const periodStart = formValue(formData, 'period_start') || null
  const periodEnd = formValue(formData, 'period_end') || null
  const registrationTime = normalizeDateTime(formValue(formData, 'registration_time'))

  if (!requestId) {
    throw new Error('Begäran till nätägaren kunde inte hittas. Ladda om sidan och försök igen.')
  }

  await assertEntityCompanyAccess({
    actorUserId: actor.id,
    table: 'grid_owner_data_requests',
    id: requestId,
    requiresOperationalWrite: true,
  })

  const message = await ensureAndPrepareUtiltsFromDataRequest({
    actorUserId: actor.id,
    dataRequestId: requestId,
    utiltsCode,
    communicationRouteId,
    quantity,
    periodStart,
    periodEnd,
    registrationTime,
  })

  await insertAuditLog({
    actorUserId: actor.id,
    entityType: 'ediel_message',
    entityId: message.id,
    action: 'grid_owner_data_request_ediel_prepared',
    newValues: message,
    metadata: {
      requestId,
      utiltsCode,
      communicationRouteId: message.communication_route_id,
    },
  })

  revalidatePath('/admin/metering')
  revalidatePath('/admin/billing')
  revalidatePath('/admin/outbound')
  revalidatePath('/admin/operations')
  revalidatePath('/admin/ediel')
  revalidatePath('/admin/ediel/control-tower')
}

export async function bulkQueueMissingMeterValuesAction(
  formData: FormData
): Promise<{
  batchKey: string
  createdCount: number
  skippedCount: number
  periodStart: string | null
  periodEnd: string | null
}> {
  const access = await requireAdminActionAccess({ allOf: ['metering.write', 'communication.write'] })
  const environment = bulkMeteringEnvironment(formData.get('ediel_environment'))
  const selectedMonth = formValue(formData, 'period_month')
  if (!selectedMonth) throw new Error('Välj en månad innan mätvärdesbegäran köas.')

  const actor = await getActor()
  const supabase = await createSupabaseServerClient()
  const bulkCompanyId = await resolveBulkCompanyScope(access)
  const selection = await loadBulkMeteringCoverage(supabase, bulkCompanyId, selectedMonth, environment)
  const { period } = selection
  const result = await queueStaffBulkMeteringRequests({ actorUserId: actor.id, environment, selection })

  await insertAuditLog({
    actorUserId: actor.id,
    companyId: bulkCompanyId,
    entityType: 'outbound_request',
    entityId: result.batchKey,
    action: 'bulk_queue_missing_meter_values',
    metadata: { ...result, environment, periodStart: period.periodStart, periodEnd: period.periodEnd },
  })

  revalidatePath('/admin/outbound')
  revalidatePath('/admin/outbound/missing-meter-values')
  revalidatePath('/admin/metering')

  return {
    batchKey: result.batchKey,
    createdCount: result.createdCount,
    skippedCount: result.skippedCount,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
  }
}

export async function bulkQueueMissingBillingUnderlaysAction(
  formData: FormData
): Promise<{
  batchKey: string
  createdCount: number
  skippedCount: number
  year: number
  month: number
}> {
  const access = await requireAdminActionAccess(['billing_underlay.write'])

  const actor = await getActor()
  const supabase = await createSupabaseServerClient()
  const bulkCompanyId = await resolveBulkCompanyScope(access)
  const period = buildMonthPeriod(formValue(formData, 'period_month'))

  if (!period) {
    throw new Error('Välj en månad för fakturaunderlagen.')
  }

  let sitesSelect = supabase
    .from('customer_sites')
    .select('*')
    .order('created_at', { ascending: false })
  if (bulkCompanyId) sitesSelect = sitesSelect.eq('company_id', bulkCompanyId)
  const sitesQuery = await sitesSelect

  if (sitesQuery.error) throw sitesQuery.error
  const sites = (sitesQuery.data ?? []) as CustomerSiteRow[]

  const meteringPoints = await listMeteringPointsBySiteIds(
    supabase,
    sites.map((site) => site.id)
  )

  const { data: underlays, error: underlaysError } = await supabaseService
    .from('billing_underlays')
    .select('metering_point_id, underlay_year, underlay_month')
    .eq('underlay_year', period.year)
    .eq('underlay_month', period.month)

  if (underlaysError) throw underlaysError

  const existingUnderlayKeys = new Set(
    (
      (underlays ?? []) as Array<{
        metering_point_id: string | null
        underlay_year: number | null
        underlay_month: number | null
      }>
    )
      .filter((row) => row.metering_point_id && row.underlay_year && row.underlay_month)
      .map((row) => `${row.metering_point_id}:${row.underlay_year}:${row.underlay_month}`)
  )

  const result = await bulkQueueMissingBillingUnderlays({
    actorUserId: actor.id,
    sites,
    meteringPoints,
    existingUnderlayKeys,
    underlayYear: period.year,
    underlayMonth: period.month,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
  })

  await insertAuditLog({
    actorUserId: actor.id,
    entityType: 'outbound_request',
    entityId: result.batchKey,
    action: 'bulk_queue_missing_billing_underlays',
    metadata: {
      ...result,
      year: period.year,
      month: period.month,
    },
  })

  revalidatePath('/admin/outbound')
  revalidatePath('/admin/outbound/missing-billing-underlays')
  revalidatePath('/admin/billing')

  return {
    batchKey: result.batchKey,
    createdCount: result.createdCount,
    skippedCount: result.skippedCount,
    year: period.year,
    month: period.month,
  }
}

export async function bulkQueueReadySupplierSwitchesAction(): Promise<{
  batchKey: string
  createdCount: number
  skippedCount: number
}> {
  const access = await requireAdminActionAccess(['switching.write'])

  const actor = await getActor()
  const supabase = await createSupabaseServerClient()
  const bulkCompanyId = await resolveBulkCompanyScope(access)

  let sitesSelect = supabase
    .from('customer_sites')
    .select('*')
    .order('created_at', { ascending: false })
  if (bulkCompanyId) sitesSelect = sitesSelect.eq('company_id', bulkCompanyId)
  const sitesQuery = await sitesSelect

  if (sitesQuery.error) throw sitesQuery.error
  const sites = (sitesQuery.data ?? []) as CustomerSiteRow[]

  const meteringPoints = await listMeteringPointsBySiteIds(
    supabase,
    sites.map((site) => site.id)
  )

  const switchRequests = await listAllSupplierSwitchRequests(supabase, {
    status: 'all',
    requestType: 'all',
    query: '',
  })

  const result = await bulkQueueReadySupplierSwitches({
    actorUserId: actor.id,
    switchRequests,
    sites,
    meteringPoints,
  })

  await insertAuditLog({
    actorUserId: actor.id,
    entityType: 'outbound_request',
    entityId: result.batchKey,
    action: 'bulk_queue_ready_supplier_switches',
    metadata: result,
  })

  revalidatePath('/admin/outbound')
  revalidatePath('/admin/outbound/ready-switches')
  revalidatePath('/admin/operations/switches')

  return result
}

export async function queueReadyBillingExportsFromBillingAction(
  formData: FormData
): Promise<void> {
  await bulkQueueReadyBillingExportsAction(formData)
}
