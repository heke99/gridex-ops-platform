// A completed switch is only a receipt for its own original job. This read path
// cannot create a request, change delivery or admit any message to transport.
import { readAcceptedEdielTransportProjection } from '@/lib/ediel/transport/acceptedProjection'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { isUuid } from '@/lib/validation/uuid'
import type { JobRow } from './automation.part-1'

type Row = Record<string, unknown>
const uuid = (value: unknown): value is string => typeof value === 'string' && value === value.trim() && isUuid(value)
async function unique(query: PromiseLike<{ data: unknown; error: unknown; status: number }>): Promise<Row | null> {
  const { data, error, status } = await query
  if (error) throw error
  if (status !== 200 || !Array.isArray(data)) throw new Error('signed_switch_receipt_unavailable')
  return data.length === 1 ? data[0] : null
}

export async function completedSignedSwitch(job: JobRow, actorUserId: string, contract: string, site: string, point: string) {
  const { company_id: company, customer_id: customer } = job
  if (![company, customer, site, point, contract, job.id, actorUserId, job.lock_token].every(uuid) ||
      !job.locked_by || job.status !== 'running' || job.job_type !== 'start_supplier_switch' ||
      job.customer_site_id !== site || job.metering_point_id !== point ||
      job.idempotency_key !== 'contract-signed:' + contract || job.payload?.trigger !== 'contract_signed' ||
      job.payload.contract_id !== contract || job.payload.supplier_switch_request_id != null) return null

  const owned = (row: Row | null): row is Row => !!row && row.company_id === company && row.customer_id === customer
  const claim = await unique(tenantSelect(company, 'customer_operation_jobs',
    'id,company_id,customer_id,customer_site_id,metering_point_id,idempotency_key,payload,status,locked_by,lock_token,job_type,created_at')
    .eq('customer_id', customer).eq('id', job.id).limit(2))
  const payload = claim?.payload as JobRow['payload']
  if (!owned(claim) || claim.id !== job.id || claim.job_type !== job.job_type || claim.status !== 'running' ||
      claim.customer_site_id !== site || claim.metering_point_id !== job.metering_point_id ||
      claim.locked_by !== job.locked_by || claim.lock_token !== job.lock_token || claim.idempotency_key !== job.idempotency_key ||
      payload?.contract_id !== contract || payload.trigger !== 'contract_signed' || payload.supplier_switch_request_id != null) return null

  const agreement = await unique(tenantSelect(company, 'customer_contracts',
    'id,company_id,customer_id,customer_site_id,site_id,metering_point_id,status,signed_at')
    .eq('customer_id', customer).eq('id', contract).limit(2))
  if (!owned(agreement) || agreement.id !== contract || agreement.status !== 'active' || !agreement.signed_at ||
      agreement.site_id !== site || agreement.customer_site_id !== site || agreement.metering_point_id !== point) return null

  const request = await unique(tenantSelect(company, 'supplier_switch_requests',
    'id,company_id,customer_id,site_id,customer_site_id,metering_point_id,contract_id,customer_contract_id,status,request_type,process_type,completed_at,confirmed_start_date,outbound_z03_message_id,inbound_z04_message_id,lifecycle_blocked,paused_at')
    .eq('customer_id', customer).eq('site_id', site).or(`contract_id.eq.${contract},customer_contract_id.eq.${contract}`)
    .eq('status', 'completed').limit(2))
  if (!owned(request) || !uuid(request.id) || request.status !== 'completed' || !request.completed_at ||
      request.request_type !== 'switch' || request.process_type !== 'supplier_switch_existing_site' ||
      !(Date.parse(String(claim.created_at)) <= Date.parse(String(request.completed_at))) ||
      request.lifecycle_blocked !== false || request.paused_at !== null ||
      request.site_id !== site || request.customer_site_id !== site || request.metering_point_id !== point ||
      request.contract_id !== contract || request.customer_contract_id !== contract || !request.confirmed_start_date ||
      !uuid(request.inbound_z04_message_id) || !uuid(request.outbound_z03_message_id)) return null

  const period = await unique(tenantSelect(company, 'customer_supply_periods',
    'id,company_id,customer_id,metering_point_id,contract_id,customer_contract_id,status,source,source_process,source_switch_request_id,source_message_id,start_date,actual_start_date,market_start_at,market_end_at')
    .eq('source_switch_request_id', request.id).limit(2))
  if (!owned(period) || !uuid(period.id) || period.metering_point_id !== point ||
      period.contract_id !== contract || period.customer_contract_id !== contract || period.status !== 'active' ||
      period.source !== 'ediel_qualified_source' || period.source_process !== 'supplier_switch_confirmation' ||
      period.source_switch_request_id !== request.id || period.source_message_id !== request.inbound_z04_message_id ||
      period.start_date !== request.confirmed_start_date || period.actual_start_date !== period.start_date ||
      !(Date.parse(String(period.market_start_at)) <= Date.now()) || period.market_end_at !== null) return null

  const [original, answer] = await Promise.all([request.outbound_z03_message_id, request.inbound_z04_message_id]
    .map(id => unique(tenantSelect(company, 'ediel_messages',
      'id,company_id,customer_id,site_id,metering_point_id,switch_request_id,message_family,message_code,direction,environment,immutable_payload_hash,status,related_message_id')
      .eq('id', id).limit(2))))
  if (!owned(original) || original.id !== request.outbound_z03_message_id || original.switch_request_id !== request.id ||
      original.site_id !== site || original.metering_point_id !== point || original.message_family !== 'PRODAT' ||
      original.status !== 'sent' || original.direction !== 'outbound' || original.message_code !== 'Z03' || !original.immutable_payload_hash ||
      (original.environment !== 'production' && original.environment !== 'test') ||
      !answer || answer.id !== request.inbound_z04_message_id || answer.company_id !== company ||
      answer.environment !== original.environment || answer.message_family !== 'PRODAT' ||
      answer.status !== 'parsed' || answer.direction !== 'inbound' || answer.message_code !== 'Z04' ||
      (answer.switch_request_id !== null && answer.switch_request_id !== request.id) ||
      answer.customer_id !== customer || answer.site_id !== site ||
      (answer.related_message_id !== null && answer.related_message_id !== original.id) ||
      (answer.metering_point_id !== null && answer.metering_point_id !== point)) return null

  const receipt = await readAcceptedEdielTransportProjection({
    companyId: company, actorUserId, environment: original.environment, messageId: request.outbound_z03_message_id,
  })
  if (!receipt || !uuid(receipt.attemptId) || receipt.originalHash !== original.immutable_payload_hash ||
      receipt.deliveryProven !== false) return null
  return { reason_code: 'signed_switch_already_completed', supplier_switch_request_id: request.id, supply_period_id: period.id }
}
