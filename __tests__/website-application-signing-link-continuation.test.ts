// The continuation of a website application whose contract the customer must sign: it sends the
// signing link and nothing else (no confirmation, facility lookup, switch or accepted event), and
// the status answer follows the contract. Declared ports: the Data API, the mail and signing-link
// senders, the workflow transition and the event writer. Two companies.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  rows: {} as Record<string, Row[]>, links: [] as Row[], sales: [] as Row[], mails: 0, events: [] as Row[], transitions: [] as Row[], sendError: null as Error | null, withheld: false,
  mailResults: [] as Row[],
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name: string, args: Row) => { io.sales.push({ name, ...args }); return { data: { id: 'sale', customer_kind: 'consumer' }, error: null } }, from(table: string) {
  const filters: Row = {}
  let patch: Row | null = null
  const run = () => {
    const rows = (io.rows[table] ?? []).filter((row) => Object.entries(filters).every(([key, value]) => row[key] === value))
    if (patch) rows.forEach((row) => Object.assign(row, patch))
    return rows
  }
  const query: Row = {}
  Object.assign(query, {
    select: () => query, order: () => query, limit: () => query, or: () => query, in: () => query, contains: () => query, range: () => query,
    eq: (key: string, value: unknown) => { if (!key.includes('.') && !key.includes('>')) filters[key] = value; return query },
    update: (row: Row) => { patch = row; return query },
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(resolve),
  })
  return query
} } }))
vi.mock('@/lib/customer-contracts/onlineSigning', () => {
  return { SIGNATURE_SENDER_HELD_MESSAGE: 'held', sendOnlineContractSignatureRequest: async (input: Row) => {
    if (io.sendError) throw io.sendError
    io.links.push(input)
    return { held: false, request: { expires_at: '2027-01-05T12:00:00Z' } }
  } }
})
vi.mock('@/lib/website/customerApplicationCommunication', async (original) => ({ ...await original<Row>(),
  dispatchInitialWebsiteApplicationEmails: async () => { io.mails += 1; return { events: [], results: io.mailResults } } }))
vi.mock('@/lib/website/applicationWorkflow', () => ({ transitionCustomerApplicationWorkflow: async (input: Row) => { io.transitions.push(input) } }))
vi.mock('@/lib/events/domainEvents', () => ({ emitDomainEvent: async (input: Row) => { io.events.push(input) } }))
vi.mock('@/lib/website/portalAccess', () => ({ applicationDetailsWithheld: async () => io.withheld }))
vi.mock('@/lib/website/switchStatus', () => ({ loadLinkedWebsiteSwitch: async () => null }))

import { ContractTemplateSendBlockedError } from '@/lib/customer-contracts/contractTemplateSigning'
import { continueWebsiteCustomerApplication } from '@/lib/website/customerApplicationRepair'
import { loadWebsiteCustomerApplicationStatus } from '@/lib/website/customerApplicationStatus'

const company = (n: number) => `00000000-0000-4000-8000-0000000096a${n}`
function seed(n: number) {
  const company_id = company(n)
  const add = (table: string, row: Row) => { (io.rows[table] ??= []).push({ company_id, ...row }) }
  add('website_customer_applications', { id: `app-${n}`, application_number: `ANS-${n}`, customer_id: `customer-${n}`, contract_id: `contract-${n}`, api_client_id: `client-${n}`,
    status: 'processing', next_step: 'sign_contract', response_payload: {}, workflow: [{ id: `workflow-${n}`, company_id, state: 'pending_customer_data', next_action: 'sign_contract' }],
    payload: { customer: { customer_type: 'private', first_name: 'Ny', last_name: 'Kund', email: 'Sokande@example.invalid' }, settlement: { model: 'market_monthly', customer_accepts: 'pricing_model',
      energy_price_locked_at_signup: false, uses_actual_metered_consumption: true, market_data_role: 'indicative_preview_only', settlement_resolution: 'month' } } })
  add('customer_application_workflows', { id: `workflow-${n}`, customer_application_id: `app-${n}`, operation_id: `op-${n}`, contract_id: `contract-${n}`, snapshot: { customer_signature_required: true } })
  add('customers', { id: `customer-${n}`, customer_number: `K-${n}`, email: 'sparad@example.invalid' })
  add('customer_contracts', { id: `contract-${n}`, status: 'pending_signature', signed_at: null, contract_number: `AV-${n}` })
}
const run = (n: number) => continueWebsiteCustomerApplication({ companyId: company(n), applicationId: `app-${n}`, operationId: `op-${n}` })
const status = (n: number) => loadWebsiteCustomerApplicationStatus({ companyId: company(n), applicationNumber: `ANS-${n}`, includeWebhookDiagnostics: false })

beforeEach(() => {
  Object.assign(io, { rows: {}, links: [], sales: [], mails: 0, events: [], transitions: [], sendError: null, withheld: false, mailResults: [] })
  seed(1); seed(2)
})

describe('an application that waits for the customer to sign', () => {
  it.each([1, 2])('company %i: sends the link to the applicant for its own contract and nothing else', async (n) => {
    const outcome = await run(n)
    expect(outcome).toMatchObject({ status: 'completed', result: { reason_code: 'contract_signature_required' } })
    expect(io.links).toEqual([expect.objectContaining({ companyId: company(n), contractId: `contract-${n}`, customerId: `customer-${n}`, apiClientId: `client-${n}`, channel: 'website', recipientEmail: 'sokande@example.invalid' })])
    // Registered as the customer's own order on the website, before the link.
    expect(io.sales).toEqual([{ name: 'gridex_register_api_contract_sales_channel_v1', p_company_id: company(n), p_customer_id: `customer-${n}`, p_contract_id: `contract-${n}`,
      p_api_client_id: `client-${n}`, p_method: 'signing_link', p_registration: { order_source: 'web', call_at: null } }])
    expect(io.links[0]).not.toHaveProperty('actorUserId')
    expect(io.mails).toBe(0)
    expect(io.events.map((event) => event.eventType)).toEqual(['customer_application.needs_information'])
  })

  it('never sends an existing customer\'s contract to an applicant who is not proven to be the customer', async () => {
    io.withheld = true
    await run(1)
    expect(io.links.map((link) => link.recipientEmail)).toEqual(['sparad@example.invalid'])
  })

  it('uses the stored address, and staff when there is none, when the identity was not confirmed', async () => {
    io.rows.customer_application_workflows.forEach((row) => { row.snapshot = { customer_signature_required: true, customer_identity_confirmed: false } })
    await run(1)
    expect(io.links.map((link) => link.recipientEmail)).toEqual(['sparad@example.invalid'])
    io.links = []; io.rows.customers[1].email = null
    expect(await run(2)).toMatchObject({ status: 'needs_review', result: { reason_code: 'contract_signature_link_not_sent' } })
    expect(io.links).toEqual([])
  })

  it('goes to staff with what is missing when the contract template cannot be filled', async () => {
    io.sendError = new ContractTemplateSendBlockedError([{ key: 'company.address', label: 'Bolagets adress', reason: 'Fyll i den på bolagets sida.' }] as ConstructorParameters<typeof ContractTemplateSendBlockedError>[0])
    expect(await run(1)).toMatchObject({ status: 'needs_review', result: { reason_code: 'contract_signature_link_not_sent', message: expect.stringContaining('Komplettera: Bolagets adress. Fyll i den på bolagets sida.') } })
    expect(io.transitions).toEqual([expect.objectContaining({ state: 'manual_review' })])
  })

  it('lets the worker retry a temporary failure', async () => {
    io.sendError = new Error('network')
    await expect(run(1)).rejects.toThrow('network')
    expect(io.events).toEqual([])
  })

  it('answers sign_contract until the contract is signed, then goes on', async () => {
    expect(await status(1)).toMatchObject({ status: 'needs_customer_information', missing_customer_action: true, next_step: 'sign_contract', contract_status: 'pending_signature' })
    Object.assign(io.rows.customer_contracts[0], { status: 'signed', signed_at: '2026-12-22T10:00:00Z' })
    expect(await status(1)).toMatchObject({ status: 'processing', missing_customer_action: false, next_step: 'automatic_processing', signed_at: '2026-12-22T10:00:00Z' })
    expect(await status(2)).toMatchObject({ next_step: 'sign_contract' })
  })
})

// The continuation stops when a mail to the customer fails (as before) and now says why.
describe('a signed application whose mails fail', () => {
  it('carries the reason of the terms in the error, and goes on when the text is right', async () => {
    Object.assign(io.rows.customer_contracts[0], { status: 'signed', signed_at: '2026-12-22T10:00:00Z' })
    io.mailResults = [{ eventKey: 'contract.summary_sent', ok: false }, { eventKey: 'contract.package_sent', ok: false, error_code: 'contract_terms_incomplete' }, { eventKey: 'contract.confirmation_sent', ok: true }]
    await expect(run(1)).rejects.toThrow(/^initial_customer_communication_failed:contract\.summary_sent,contract\.package_sent\(contract_terms_incomplete\)$/)
    io.mailResults = [{ eventKey: 'contract.package_sent', ok: true, dispatch_status: 'queued', result: [] }]
    const outcome = await run(1).then((value) => JSON.stringify(value), (error: unknown) => String(error))
    expect(io.mails).toBe(2)
    expect(outcome).not.toContain('initial_customer_communication_failed')
  })
})
