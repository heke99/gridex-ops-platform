import { tenantSelect, tenantUpdate } from '@/lib/supabase/tenantQuery'

type Row = Record<string, unknown>
type OpenTask = { id: string; task_type: string; metadata?: unknown }
type ReadyFacility = { customerId: string; siteId: string; candidateMeteringPointId?: string | null }

const record = (value: unknown): Row => (value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {})
const has = (row: Row, ...keys: string[]) => keys.some((key) => typeof row[key] === 'string' && Boolean((row[key] as string).trim()))
const signed = (contract: Row) => ['signed', 'active'].includes(String(contract.status))

type Stored = { customer: Row; site: Row; contract: Row; point: string | null }
/**
 * What each item in "Granska webbansökan" asks for, read from what is stored now. An item that is
 * not listed here (a rejected facility, protected identity, a duplicate) is always left to staff.
 */
const ANSWERED: Record<string, (stored: Stored) => boolean> = {
  'customer.email': ({ customer }) => has(customer, 'email'),
  'customer.name': ({ customer }) => has(customer, 'full_name', 'company_name', 'first_name'),
  'customer.identity': ({ customer }) => has(customer, 'personal_number', 'org_number'),
  site: ({ site }) => has(site, 'id'),
  'site.address': ({ site }) => has(site, 'street') && has(site, 'postal_code') && has(site, 'city'),
  grid_area_code: ({ site }) => has(site, 'grid_area_code'),
  price_area: ({ site }) => has(site, 'price_area_code'),
  grid_owner: ({ site }) => has(site, 'grid_owner_id'),
  metering_point_id: ({ point }) => point !== null,
  // The facility is ready for a switch: a metering point with its id and a valid, reviewed fullmakt.
  facility_verified: ({ point }) => point !== null,
  power_of_attorney: () => true,
  price_plan: ({ contract }) => signed(contract),
  terms_accepted: ({ contract }) => signed(contract),
  requested_start_date: ({ contract }) => has(contract, 'requested_start_date', 'starts_at'),
}

/**
 * Closes the review of a website application once everything it listed is in place. Only called for
 * a facility that is ready for a switch, and only for the application that the facility came from.
 */
export async function closeAnsweredApplicationReviews(input: {
  companyId: string; readiness: ReadyFacility; tasks: OpenTask[]; actorUserId: string | null
}): Promise<void> {
  const { companyId, readiness: { customerId, siteId, candidateMeteringPointId } } = input
  for (const task of input.tasks) {
    const applicationId = record(task.metadata).website_application_id
    if (task.task_type !== 'customer_data_review' || typeof applicationId !== 'string') continue

    const application = await one(tenantSelect(companyId, 'website_customer_applications', 'customer_site_id,contract_id,blocking_reasons,response_payload')
      .eq('id', applicationId).eq('customer_id', customerId).maybeSingle())
    if (application.customer_site_id !== siteId) continue
    const listed = [application.blocking_reasons, record(application.response_payload).blocking_reasons]
      .flatMap((value) => (Array.isArray(value) ? value : [])).map((issue) => String(record(issue).field ?? issue))
    if (listed.length === 0) continue

    const [customer, site, contract] = await Promise.all([
      one(tenantSelect(companyId, 'customers', 'email,full_name,company_name,first_name,personal_number,org_number').eq('id', customerId).maybeSingle()),
      one(tenantSelect(companyId, 'customer_sites', 'id,street,postal_code,city,grid_area_code,price_area_code,grid_owner_id').eq('id', siteId).eq('customer_id', customerId).maybeSingle()),
      typeof application.contract_id === 'string'
        ? one(tenantSelect(companyId, 'customer_contracts', 'status,requested_start_date,starts_at').eq('id', application.contract_id).eq('customer_id', customerId).maybeSingle())
        : Promise.resolve({} as Row),
    ])
    const stored: Stored = { customer, site, contract, point: candidateMeteringPointId ?? null }
    if (!listed.every((field) => Object.hasOwn(ANSWERED, field) && ANSWERED[field](stored))) continue

    const now = new Date().toISOString()
    const { error } = await tenantUpdate(companyId, 'customer_operation_tasks', { status: 'done', resolved_at: now, updated_at: now, updated_by: input.actorUserId })
      .eq('id', task.id).in('status', ['open', 'in_progress', 'blocked'])
    if (error) throw error
  }
}

async function one(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row> {
  const { data, error } = await query
  if (error) throw error
  return record(data)
}
