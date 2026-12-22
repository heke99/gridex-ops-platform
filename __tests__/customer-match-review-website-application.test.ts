// The website application views expose the customer match review case of a public
// contract intake. While the case is open the intake's created_case_id points at
// it; after an operator decision (20261224120000) created_case_id points at the
// operation task like any created application, and the case is still reached
// through the intake's onboarding operation. Synthetic ids, no personal data.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ tables: {} as Record<string, Array<Record<string, unknown>>> }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  const filters: Array<[string, unknown]> = []
  let take = 1000
  const rows = () => (io.tables[table] ?? []).filter((row) => filters.every(([key, value]) =>
    Array.isArray(value) ? value.includes(row[key]) : row[key] === value)).slice(0, take)
  const q = {
    select: () => q, order: () => q,
    limit: (count: number) => { take = count; return q },
    eq: (key: string, value: unknown) => { filters.push([key, value]); return q },
    in: (key: string, value: unknown) => { filters.push([key, value]); return q },
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null }),
  }
  return q
} } }))
import { getWebsiteApplicationAdminRow, listWebsiteApplications, listWebsiteApplicationsForCustomer } from '@/lib/admin/websiteIntegrationOps'

beforeEach(() => { io.tables = {} })

function work(id: string) {
  return { application_id: id, company_id: 'company', source_table: 'external_contract_intakes', status: 'pending_review', work_state: 'action_required', is_pending: true, linked_external_intake_id: id }
}

function decidedIntake(operationCompany = 'company', caseCompany = 'company') {
  io.tables.external_contract_intakes = [{ id: 'e', company_id: 'company', status: 'needs_review', created_customer_id: 'customer', created_case_id: 'task' }]
  io.tables.gridex_website_application_work_items_v = [work('e')]
  io.tables.customer_operation_tasks = [{ id: 'task', company_id: 'company' }]
  io.tables.customer_onboarding_operations = [{ id: 'operation', company_id: operationCompany, channel: 'external_contract', idempotency_key: 'external_contract:e' }]
  io.tables.customer_match_review_cases = [{ id: 'review-case', company_id: caseCompany, onboarding_operation_id: 'operation' }]
}

it('keeps the decided review case visible next to the operation task in detail, list and customer card', async () => {
  decidedIntake()

  const detail = await getWebsiteApplicationAdminRow('e', { companyId: 'company', sourceTable: 'external_contract_intakes' })
  expect(detail).toMatchObject({ customer_operation_task_id: 'task', customer_match_review_case_id: 'review-case' })
  expect(detail?.reference_resolution_issues ?? []).toEqual([])
  expect((await listWebsiteApplications({ companyId: 'company' }))[0]).toMatchObject({ customer_operation_task_id: 'task', customer_match_review_case_id: 'review-case' })
  expect((await listWebsiteApplicationsForCustomer('company', 'customer'))[0]).toMatchObject({ customer_match_review_case_id: 'review-case' })
})

it('never attaches a review case reached through another company', async () => {
  decidedIntake('foreign-company')
  expect(await getWebsiteApplicationAdminRow('e', { companyId: 'company', sourceTable: 'external_contract_intakes' }))
    .toMatchObject({ customer_operation_task_id: 'task', customer_match_review_case_id: null })

  decidedIntake('company', 'foreign-company')
  expect(await getWebsiteApplicationAdminRow('e', { companyId: 'company', sourceTable: 'external_contract_intakes' }))
    .toMatchObject({ customer_operation_task_id: 'task', customer_match_review_case_id: null })
})

it('ignores operations of other channels with the same key', async () => {
  decidedIntake()
  io.tables.customer_onboarding_operations = [{ id: 'operation', company_id: 'company', channel: 'admin', idempotency_key: 'external_contract:e' }]
  expect(await getWebsiteApplicationAdminRow('e', { companyId: 'company', sourceTable: 'external_contract_intakes' }))
    .toMatchObject({ customer_match_review_case_id: null })
})

it('an intake without any review case keeps a null case and needs no extra lookup', async () => {
  io.tables.external_contract_intakes = [{ id: 'e', company_id: 'company', status: 'needs_review', created_case_id: 'task' }]
  io.tables.gridex_website_application_work_items_v = [work('e')]
  io.tables.customer_operation_tasks = [{ id: 'task', company_id: 'company' }]
  expect(await getWebsiteApplicationAdminRow('e', { companyId: 'company', sourceTable: 'external_contract_intakes' }))
    .toMatchObject({ customer_operation_task_id: 'task', customer_match_review_case_id: null })
})

it('attaches the case of a website application through its own channel, within its company', async () => {
  const website = (operationCompany: string, channel = 'website') => {
    io.tables.website_customer_applications = [{ id: 'w', company_id: 'company', status: 'manual_review', payload: {}, response_payload: {} }]
    io.tables.gridex_website_application_work_items_v = [{ ...work('w'), source_table: 'website_customer_applications', linked_external_intake_id: null }]
    io.tables.customer_onboarding_operations = [{ id: 'operation', company_id: operationCompany, channel, idempotency_key: 'website:w' }]
    io.tables.customer_match_review_cases = [{ id: 'review-case', company_id: 'company', onboarding_operation_id: 'operation' }]
  }
  const load = async () => (await getWebsiteApplicationAdminRow('w', { companyId: 'company', sourceTable: 'website_customer_applications' }))?.customer_match_review_case_id
  website('company')
  expect(await load()).toBe('review-case')
  website('foreign-company')
  expect(await load() ?? null).toBeNull()
  website('company', 'admin')
  expect(await load() ?? null).toBeNull()
})
