import { payloadContractId } from '@/lib/customer-operations/payloadContract'
import { isSwitchPerson } from '@/lib/operations/businessActions/supplierSwitchWorkerAuthority'
import { tenantInsert, tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'

/** Ägarbeslut 2026-12-22: ett byte går bara vidare så länge den som beställde det får beställa byten. */
export const SWITCH_ORDERER_TASK_TYPE = 'switch_orderer_review'
export const SWITCH_ORDERER_CODE = 'switch_orderer_not_authorized'
export const SWITCH_ORDERER_MESSAGE = 'Den som beställde bytet har inte längre behörighet. Öppna kunden och starta bytet.'
const OPEN = ['open', 'in_progress', 'blocked']

type Site = { companyId: string; customerId: string; siteId: string }
type Row = Record<string, unknown>
const text = (value: unknown) => typeof value === 'string' && value ? value : null

/**
 * The person whose order a switch on the site rests on: who is stored on its latest switch job, or on the switch itself.
 * Null when nobody in the staff has ordered it, as for a customer's own application on the website. A job for another
 * contract is another order.
 */
export async function readSwitchOrderer(input: Site & { contractId?: string | null; switchRequestId?: string | null }): Promise<string | null> {
  let contractId = input.contractId ?? null
  let request: Row = {}
  if (input.switchRequestId) {
    const { data, error } = await tenantSelect(input.companyId, 'supplier_switch_requests', 'id,created_by,created_at,contract_id,customer_contract_id,metadata')
      .eq('id', input.switchRequestId).eq('customer_id', input.customerId).maybeSingle()
    if (error) throw error
    request = (data ?? {}) as Row
    contractId ??= payloadContractId(request)
  }
  const { data, error } = await tenantSelect(input.companyId, 'customer_operation_jobs', 'id,created_by,payload,created_at')
    .eq('customer_id', input.customerId).eq('customer_site_id', input.siteId).in('job_type', ['start_supplier_switch', 'recheck_switch_readiness'])
    .not('created_by', 'is', null).order('created_at', { ascending: false }).limit(50)
  if (error) throw error
  const enteredBy = [text(request.created_by), text((request.metadata as Row | null)?.ordered_by)].find(isSwitchPerson) ?? null
  for (const job of (data ?? []) as unknown as Row[]) {
    const other = payloadContractId(job.payload)
    if (contractId && other && other !== contractId) continue
    if (!isSwitchPerson(text(job.created_by))) continue
    // A switch created after that job is the later order.
    return enteredBy && Date.parse(String(request.created_at)) > Date.parse(String(job.created_at)) ? enteredBy : text(job.created_by)
  }
  return enteredBy
}

/** One open task per site; the database refuses a second one. */
export async function openSwitchOrdererTask(input: Site): Promise<void> {
  const { error } = await tenantInsert(input.companyId, 'customer_operation_tasks', {
    customer_id: input.customerId, site_id: input.siteId, task_type: SWITCH_ORDERER_TASK_TYPE, status: 'open', priority: 'high',
    title: 'Starta leverantörsbytet igen', description: SWITCH_ORDERER_MESSAGE,
    metadata: { source: 'supplier_switch', actionUrl: `/admin/customers/${input.customerId}?tab=supplier-switch` },
  })
  if (error && (error as { code?: string }).code !== '23505') throw error
}

/** Someone with access has taken over the order. A switch entered by hand closes the task in the database. */
export async function closeSwitchOrdererTask(input: Site & { actorUserId: string | null }): Promise<void> {
  const now = new Date().toISOString()
  const { error } = await tenantUpdate(input.companyId, 'customer_operation_tasks', { status: 'done', resolved_at: now, updated_at: now, updated_by: input.actorUserId })
    .eq('customer_id', input.customerId).eq('site_id', input.siteId).eq('task_type', SWITCH_ORDERER_TASK_TYPE).in('status', OPEN)
  if (error) throw error
}
