import { supabaseService } from '@/lib/supabase/service'
import { EdielExecutionFailure } from '@/lib/ediel/core/failureDisposition'
import { assertEdielTenantActor } from '@/lib/ediel/services/authorization'
import { resolveAutomationActorId } from '@/lib/customer-operations/automationConfig'
import { requireAutomationAccountInCompany } from '@/lib/customer-operations/automationAccountInCompany'
import { isCompanyWritableInTenantWorkspace } from '@/lib/tenant/lifecycle'
import type { JobRow } from '@/lib/customer-operations/automation.part-1'

type ClaimedJob = Pick<JobRow, 'id' | 'company_id' | 'customer_id' | 'customer_site_id' | 'metering_point_id'
  | 'job_type' | 'status' | 'locked_by' | 'lock_token' | 'created_by' | 'operation_id'>
type ServiceClient = typeof supabaseService
export type SupplierSwitchWorkerAuthority = Readonly<{ actorUserId: string; companyId: string }>
type Binding = { client: ServiceClient; job: ClaimedJob; actorUserId: string; purpose: 'start_supplier_switch' }
const bindings = new WeakMap<SupplierSwitchWorkerAuthority, Binding>()
const uuid = (value: unknown): value is string => typeof value === 'string'
  && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
const fields = ['id', 'company_id', 'customer_id', 'customer_site_id', 'metering_point_id', 'job_type',
  'status', 'locked_by', 'lock_token', 'created_by', 'operation_id'] as const
const forbidden = () => new Error('supplier_switch_worker_scope_forbidden')

/** The person who ordered the switch may no longer do so. Trying again does not help: someone else has to start it. */
export class SwitchOrdererNotAuthorizedError extends Error {
  constructor(message = 'supplier_switch_worker_scope_forbidden') {
    super(message)
    this.name = 'SwitchOrdererNotAuthorizedError'
  }
}

/** Job identifiers select a current claimed row; creator identity alone grants nothing. */
async function requireCurrentJob(client: ServiceClient, selected: ClaimedJob): Promise<ClaimedJob> {
  if (client !== supabaseService || !uuid(selected.id) || !uuid(selected.company_id) || !uuid(selected.customer_id)
    || !uuid(selected.customer_site_id) || !uuid(selected.lock_token) || !selected.locked_by
    || selected.status !== 'running' || !['start_supplier_switch', 'recheck_switch_readiness'].includes(selected.job_type)) throw forbidden()
  const { data, error } = await client.from('customer_operation_jobs')
    .select('id,company_id,customer_id,customer_site_id,metering_point_id,job_type,status,locked_by,lock_token,created_by,operation_id')
    .eq('id', selected.id).eq('company_id', selected.company_id)
    .eq('status', 'running').eq('lock_token', selected.lock_token).eq('locked_by', selected.locked_by).maybeSingle()
  if (error) throw error
  if (!data || fields.some(field => data[field] !== selected[field])) throw forbidden()
  return Object.freeze(Object.fromEntries(fields.map(field => [field, data[field]]))) as ClaimedJob
}

async function hasPermission(client: ServiceClient, companyId: string, actorUserId: string, permission: string): Promise<boolean> {
  const { data, error } = await client.rpc('gridex_actor_has_company_permission', {
    p_actor_user_id: actorUserId, p_company_id: companyId, p_permission: permission,
  })
  if (error) throw error
  return data === true
}

/**
 * Ägarbeslut 2026-12-22: the person who ordered the switch needs switching.write and an active, accepted membership in the
 * job's company; a person without it is refused, whatever the automation account may do. Preparing the Ediel message needs
 * communication.write. Someone who has it acts in their own name. Sales and customer service must not have it (it opens the
 * certificate and message handling), so their order is carried out by the configured automation account, which is checked
 * in full in the same company. The order stays traceable through the job's created_by.
 */
async function requireCurrentActor(client: ServiceClient, job: ClaimedJob, expectedActor?: string): Promise<string> {
  const orderedBy = resolveAutomationActorId(job.created_by)
  const { data: company, error } = await client.from('companies').select('id,status,is_active').eq('id', job.company_id).maybeSingle()
  if (error) throw error
  if (!company || company.id !== job.company_id || company.is_active === false
    || !isCompanyWritableInTenantWorkspace(company.status)) throw forbidden()
  // The account's own orders (web applications) stand still for the same set-up fault, and say so in the same way.
  if (isSwitchPerson(orderedBy)) await requireSwitchOrderer(client, job.company_id, orderedBy)
  else await requireAutomationAccountInCompany(job.company_id)
  let actorUserId = orderedBy
  if (!await hasPermission(client, job.company_id, orderedBy, 'communication.write')) {
    actorUserId = await requireAutomationAccountInCompany(job.company_id)
  }
  await assertEdielTenantActor({ companyId: job.company_id, actorUserId, permission: 'communication.write' })
  if (expectedActor && actorUserId !== expectedActor) throw forbidden()
  return actorUserId
}

/** The orderer's own access in the company, now. The automation account's missing access is a set-up fault, not a person's. */
async function requireSwitchOrderer(client: ServiceClient, companyId: string, orderedBy: string): Promise<void> {
  const refusal = (message?: string) => isSwitchPerson(orderedBy) ? new SwitchOrdererNotAuthorizedError(message) : message ? new Error(message) : forbidden()
  try {
    await assertEdielTenantActor({ companyId, actorUserId: orderedBy, permissionAnyOf: ['communication.write', 'communication.read'] })
  } catch (error) {
    throw error instanceof EdielExecutionFailure ? refusal(error.message) : error
  }
  if (!await hasPermission(client, companyId, orderedBy, 'switching.write')) throw refusal()
}

/** Someone other than the configured automation account. */
export function isSwitchPerson(userId: string | null | undefined): userId is string {
  if (!userId) return false
  try {
    return resolveAutomationActorId() !== userId
  } catch {
    return true
  }
}

/** The same check as when the job runs, before anything is created. */
export async function mayOrderSupplierSwitch(companyId: string, userId: string): Promise<boolean> {
  try {
    await requireSwitchOrderer(supabaseService, companyId, userId)
    return true
  } catch (error) {
    if (error instanceof SwitchOrdererNotAuthorizedError) return false
    throw error
  }
}

/** Internal service capability; not an HTTP action or a serializable tenant override. */
export async function authorizeSupplierSwitchWorkerJob(job: ClaimedJob, client: ServiceClient): Promise<SupplierSwitchWorkerAuthority> {
  const current = await requireCurrentJob(client, job)
  const actorUserId = await requireCurrentActor(client, current)
  const authority = Object.freeze({ companyId: current.company_id, actorUserId })
  bindings.set(authority, { client, job: current, actorUserId, purpose: 'start_supplier_switch' })
  return authority
}

/** Revalidate the claim/current authority at the business preflight boundary; consume once. */
export async function consumeSupplierSwitchWorkerAuthority(authority: SupplierSwitchWorkerAuthority, client: ServiceClient,
  target: { actorUserId: string; customerId: string; siteId?: string | null; meteringPointId?: string | null },
  purpose: 'start_supplier_switch'): Promise<string> {
  const binding = bindings.get(authority)
  if (!binding || binding.client !== client || client !== supabaseService || binding.purpose !== purpose
    || binding.actorUserId !== target.actorUserId || binding.job.customer_id !== target.customerId
    || binding.job.customer_site_id !== target.siteId
    || (binding.job.metering_point_id && binding.job.metering_point_id !== target.meteringPointId)) throw forbidden()
  bindings.delete(authority)
  const current = await requireCurrentJob(client, binding.job)
  await requireCurrentActor(client, current, binding.actorUserId)
  return current.company_id
}
