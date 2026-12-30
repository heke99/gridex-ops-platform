import 'server-only'
import { randomUUID } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import type { JobRow } from './automation.part-1'

export type SignedSwitchReceipt = {
  company_id: string
  customer_id: string
  contract_id: string
} & ({ request_id: string; application_id?: never } | { application_id: string; request_id?: never })

/** Only wake the existing job for this signature. A duplicate click, a crash or a
 * race with the scheduled worker must never create a second job or drain a batch. */
export async function dispatchSignedSwitch(receipt: SignedSwitchReceipt) {
  const request = receipt.request_id ?? null
  const application = receipt.application_id ?? null
  if (!receipt.company_id || !receipt.customer_id || !receipt.contract_id ||
      Boolean(request) === Boolean(application)) throw new Error('signed_switch_receipt_invalid')
  const workerId = 'signed-switch-' + randomUUID()
  const { data, error } = await supabaseService.rpc('gridex_claim_signed_switch_job_v1', {
    p_company_id: receipt.company_id, p_customer_id: receipt.customer_id, p_contract_id: receipt.contract_id,
    p_request_id: request, p_application_id: application, p_worker_id: workerId,
  })
  if (error) throw error
  if (Array.isArray(data) && data.length === 0) return
  const job = Array.isArray(data) && data.length === 1 ? data[0] as JobRow : null
  if (!job || job.company_id !== receipt.company_id || job.customer_id !== receipt.customer_id ||
      !job.customer_site_id || !job.lock_token || job.locked_by !== workerId || job.status !== 'running' ||
      job.job_type !== 'start_supplier_switch' || job.idempotency_key !== 'contract-signed:' + receipt.contract_id ||
      job.payload?.contract_id !== receipt.contract_id || job.payload.trigger !== 'contract_signed' ||
      (job.payload.signature_request_id ?? null) !== request) throw new Error('signed_switch_claim_mismatch')
  const { processClaimedSignedSwitch } = await import('./automation.part-3')
  await processClaimedSignedSwitch(job)
}
