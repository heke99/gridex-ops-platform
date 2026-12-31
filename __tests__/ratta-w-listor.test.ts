// OPS-054, OPS-055, OPS-077, OPS-112, OPS-113, OPS-121, OPS-128, OPS-129 och PROD-104.
// Den verkliga koden mot en databas i minnet med driftens radtak. Bara påhittade uppgifter.
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RestMemory, Row } from './fixtures/rest-memory-write'

const io = vi.hoisted(() => ({ db: null as unknown as RestMemory, references: 0 }))
const COMPANY = '00000000-0000-4000-8000-0000000000c1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000c2'
const uuid = (group: number, n: number) => `${String(group).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`
const POINT = uuid(3, 1)

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { restMemory, restMemoryClient } = await import('./fixtures/rest-memory-write')
  io.db = restMemory()
  return { supabaseService: restMemoryClient(io.db) }
})
vi.mock('@/lib/supabase/env', async original => ({ ...await original<object>(), getSupabaseServiceEnv: () => ({ url: 'http://127.0.0.1:54321', serviceRoleKey: 'synthetic-unit-key' }) }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requirePortalRetentionAccess: vi.fn() }))
vi.mock('@/lib/integrations/publicReferences', async original => {
  const actual = await original<typeof import('@/lib/integrations/publicReferences')>()
  return { ...actual, publicReference: (...args: Parameters<typeof actual.publicReference>) => { io.references += 1; return actual.publicReference(...args) } }
})
vi.mock('@/lib/integrations/apiAuth', async original => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(), logIntegrationApiRequest: vi.fn(), currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/customer-portal/externalApi', async original => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  logCustomerPortalSuccess: vi.fn(),
  requireCustomerPortalApiContext: async () => ({
    ok: true, startedAt: Date.now(), client: { id: 'synthetic-client', company_id: COMPANY },
    identity: { id: 'synthetic-identity', customer_id: CUSTOMER, external_customer_id: 'synthetic-subject', customer: { id: CUSTOMER } },
  }),
}))

const { publicReference } = await import('@/lib/integrations/publicReferences')
const { meterValueWithinSupply, readCustomerSupplyWindows } = await import('@/lib/customer-portal/consumptionAccess')
const { listPortalMeteringValues } = await import('@/lib/customer-portal/apiData')
const { GET: getMeteringValues } = await import('@/app/api/v1/customer/metering-values/route')
const { listCustomerSupportMessagesPage, replyToCustomer } = await import('@/lib/customer-service/supportConversation')
const { listWebsiteApplicationsForCustomer } = await import('@/lib/admin/websiteIntegrationOps')
const { loadContractConfirmationState } = await import('@/lib/customer-contracts/confirmationDelivery')
const { summarizeWebhook } = await import('@/lib/website/customerApplicationStatus')

const context = { companyId: COMPANY, customerId: CUSTOMER, portalIdentityId: 'synthetic-identity' } as never
const site = (n: number) => ({ id: uuid(2, n), company_id: COMPANY, customer_id: CUSTOMER, created_at: '2026-01-01T00:00:00+00:00' })
const period = (n: number, from: string, to: string | null) => ({
  id: uuid(4, n), company_id: COMPANY, customer_id: CUSTOMER, metering_point_id: POINT, status: to ? 'ended' : 'active',
  actual_start_date: from, actual_end_date: to, end_date: null, market_start_at: `${from}T00:00:00+00:00`, market_end_at: null, market_state_version: 1,
})
const PERIODS = [period(1, '2026-01-01', '2026-01-31'), period(2, '2026-06-01', null)]
const hour = (n: number, start: number): Row => ({
  id: uuid(5, n), company_id: COMPANY, customer_id: CUSTOMER, metering_point_id: POINT, facility_id: null, price_area: 'SE3',
  period_start: new Date(start).toISOString().replace('.000Z', '+00:00'), period_end: new Date(start + 3_600_000).toISOString().replace('.000Z', '+00:00'),
  quantity_kwh: n, resolution: 'PT60M', status: 'stored', revision_status: 'current', direction: 'consumption', created_at: '2026-07-01T00:00:00+00:00',
})
const hours = (first: number, count: number, from: string) => Array.from({ length: count }, (_, i) => hour(first + i, Date.parse(from) + i * 3_600_000))

beforeEach(() => {
  const { db } = io
  db.tables = { customer_sites: [site(1)] }
  db.errors = {}
  db.maxRows = 1000
  db.requests = []
  io.references = 0
  db.rpc = { gridex_portal_consumption_authority_v1: args => {
    const own = (args.p_site_ids as string[]).includes(uuid(2, 1))
    const points = own ? [{ id: POINT, company_id: COMPANY, customer_id: CUSTOMER, site_id: uuid(2, 1), customer_site_id: uuid(2, 1), metering_point_id: null, status: 'active' }] : []
    return { points, point_count: points.length, periods: own ? PERIODS : [], period_count: own ? PERIODS.length : 0 }
  } }
})

describe('leveransfönster', () => {
  it('OPS-055: läser alla anläggningar även när databasens radtak är lägre än begärt', async () => {
    io.db.tables.customer_sites = Array.from({ length: 450 }, (_, i) => site(450 - i))
    io.db.maxRows = 200
    const asked: string[] = []
    const authority = io.db.rpc.gridex_portal_consumption_authority_v1
    io.db.rpc.gridex_portal_consumption_authority_v1 = args => { asked.push(...args.p_site_ids as string[]); return authority(args) }
    await readCustomerSupplyWindows({ companyId: COMPANY, customerId: CUSTOMER })
    expect(new Set(asked).size).toBe(450)
    expect(asked).toHaveLength(450)
  })
  it('OPS-055: stoppar läsningen vid fler än 1 000 anläggningar i stället för att utelämna en', async () => {
    io.db.tables.customer_sites = Array.from({ length: 1001 }, (_, i) => site(i + 1))
    await expect(readCustomerSupplyWindows({ companyId: COMPANY, customerId: CUSTOMER })).rejects.toThrow('leveransfönster')
  })
  it('OPS-055 motprov: en vanlig kund läses med ett enda anrop', async () => {
    expect(await readCustomerSupplyWindows({ companyId: COMPANY, customerId: CUSTOMER })).toHaveLength(2)
    expect(io.db.requests.filter(request => request.name === 'customer_sites')).toHaveLength(1)
  })
  it('OPS-112: varje kvart prövas mot den egna mätpunkten och bara den', () => {
    const scope = { companyId: COMPANY, customerId: CUSTOMER }
    let looked = 0
    const windows = Array.from({ length: 1000 }, (_, i) => {
      const reference = String(publicReference('metering_point', COMPANY, uuid(3, i + 1)))
      return { facility_reference: 'f', get metering_point_reference() { looked += 1; return reference }, from: '2026-06-01T00:00:00.000000Z', to: '2026-07-01T00:00:00.000000Z' }
    })
    io.references = 0
    const rows = hours(1, 200, '2026-06-02T00:00:00Z').map(row => ({ ...row, metering_point_id: uuid(3, 1000) }))
    expect(rows.every(row => meterValueWithinSupply(scope, row, windows))).toBe(true)
    expect(looked).toBeLessThanOrEqual(3000)
    expect(io.references).toBe(1)
    // Motprov: samma svar som förut för fel punkt, fel tid och fel kund.
    expect(meterValueWithinSupply(scope, { ...rows[0], metering_point_id: uuid(3, 5000) }, windows)).toBe(false)
    expect(meterValueWithinSupply(scope, hours(1, 1, '2026-08-02T00:00:00Z')[0], windows)).toBe(false)
    expect(() => meterValueWithinSupply(scope, { ...rows[0], customer_id: uuid(9, 9) }, windows)).toThrow('Foreign')
  })
})

describe('kundens mätvärden', () => {
  // 100 egna värden i januari, därefter 700 värden mellan två leveranser.
  const january = hours(1, 100, '2026-01-10T00:00:00Z')
  const between = hours(1001, 700, '2026-03-01T00:00:00Z')

  it('OPS-054: värden mellan två leveranser tar inte platserna i listan', async () => {
    io.db.tables.normalized_metering_values = [...january, ...between]
    const rows = await listPortalMeteringValues(context, '/test', 30)
    expect(rows).toHaveLength(30)
    expect(rows[0].id).toBe(january[99].id)
    expect(new Set(rows.map(row => row.id)).size).toBe(30)
  })
  it('OPS-054 motprov: en full första sida läses med ett anrop och samma ordning', async () => {
    io.db.tables.normalized_metering_values = hours(1, 50, '2026-06-10T00:00:00Z')
    const rows = await listPortalMeteringValues(context, '/test', 30)
    expect(rows.map(row => row.quantity_kwh)).toEqual(Array.from({ length: 30 }, (_, i) => 50 - i))
    expect(io.db.requests.filter(request => request.name === 'normalized_metering_values')).toHaveLength(1)
  })
  it('OPS-113: första sidan innehåller kundens första värde och markören fortsätter rätt', async () => {
    io.db.tables.normalized_metering_values = [...january, ...between]
    const ask = async (query: string) => (await getMeteringValues(new NextRequest(`https://ops.example.test/api/v1/customer/metering-values?${query}`))).json()
    let page = await ask('limit=50')
    expect(page.data.length).toBeGreaterThan(0)
    const seen = page.data.map((row: Row) => row.quantity_kwh)
    for (let i = 0; page.page.next_cursor && i < 20; i += 1) {
      page = await ask(`limit=50&cursor=${encodeURIComponent(page.page.next_cursor)}`)
      seen.push(...page.data.map((row: Row) => row.quantity_kwh))
    }
    expect(seen).toEqual(Array.from({ length: 100 }, (_, i) => 100 - i))
  })
  it('OPS-113 motprov: en kund utan leverans får ett tomt svar utan läsning av mätvärden', async () => {
    io.db.tables.customer_sites = []
    io.db.tables.normalized_metering_values = between
    const response = await getMeteringValues(new NextRequest('https://ops.example.test/api/v1/customer/metering-values'))
    expect((await response.json()).data).toEqual([])
    expect(io.db.requests.some(request => request.name === 'normalized_metering_values')).toBe(false)
  })
})

describe('kundens ärenden', () => {
  const CASE = uuid(6, 1)
  const message = (n: number): Row => ({
    id: uuid(7, n), company_id: COMPANY, customer_id: CUSTOMER, customer_case_id: CASE, event_type: 'support_customer_message', message: `rad ${n}`,
    payload: { visibility: 'customer', author_type: 'customer' }, created_by: null, created_at: `2026-11-01T00:00:${String(n % 60).padStart(2, '0')}.${String(n).padStart(6, '0')}+00:00`,
  })
  const scope = { companyId: COMPANY, customerId: CUSTOMER }

  it('OPS-128: markören till resten finns kvar när databasen svarar med färre rader', async () => {
    io.db.tables.customer_case_events = Array.from({ length: 620 }, (_, i) => message(i + 1))
    io.db.maxRows = 300
    const first = await listCustomerSupportMessagesPage(scope, CASE)
    expect(first.items).toHaveLength(500)
    expect(first.nextCursor).toBeTruthy()
    const second = await listCustomerSupportMessagesPage(scope, CASE, { cursor: first.nextCursor })
    expect(second.items).toHaveLength(120)
    expect(second.nextCursor).toBeNull()
  })
  it('OPS-128 motprov: en kort konversation läses en gång och har ingen markör', async () => {
    io.db.tables.customer_case_events = [message(1), message(2)]
    const page = await listCustomerSupportMessagesPage(scope, CASE)
    expect(page.items).toHaveLength(2)
    expect(page.nextCursor).toBeNull()
    expect(io.db.requests).toHaveLength(1)
  })
  it('OPS-129: ett svar från personalen läser bara ärendets id', async () => {
    io.db.tables.customer_cases = [{ id: CASE, company_id: COMPANY, customer_id: CUSTOMER, status: 'open', description: 'x'.repeat(100_000), metadata: {} }]
    const reply = await replyToCustomer({ ...scope, caseId: CASE, actorUserId: uuid(8, 1), message: 'Hej' } as never)
    expect(reply.message).toBe('Hej')
    const reads = io.db.requests.filter(request => request.name === 'customer_cases' && request.method === 'GET')
    expect(reads.map(request => request.url.searchParams.get('select'))).toEqual(['id'])
    // Motprov: fel kund når aldrig ärendet.
    await expect(replyToCustomer({ companyId: COMPANY, customerId: uuid(9, 1), caseId: CASE, actorUserId: uuid(8, 1), message: 'Hej' } as never)).rejects.toThrow('hittades inte')
  })
})

it('OPS-121: tio webbansökningar med spegelposter ger tio skilda ärenden med arbetsvyns läge', async () => {
  const at = (n: number, second: number) => `2026-11-${String(n).padStart(2, '0')}T10:00:0${second}+00:00`
  io.db.tables.website_customer_applications = Array.from({ length: 10 }, (_, i) => ({ id: uuid(11, i + 1), company_id: COMPANY, customer_id: CUSTOMER, status: 'ready_for_switch', created_at: at(i + 1, 0) }))
  io.db.tables.external_contract_intakes = [
    ...Array.from({ length: 10 }, (_, i) => ({ id: uuid(12, i + 1), company_id: COMPANY, created_customer_id: CUSTOMER, status: 'customer_created', created_at: at(i + 1, 1), payload: {} })),
    { id: uuid(12, 99), company_id: COMPANY, created_customer_id: CUSTOMER, status: 'needs_review', created_at: '2026-12-01T00:00:00+00:00', payload: {} },
  ]
  // Vyn slår ihop ansökan och spegel (bevisas mot riktig databas i website-application-read-model.test.ts).
  io.db.tables.gridex_website_application_work_items_v = [
    ...Array.from({ length: 10 }, (_, i) => ({ application_id: uuid(11, i + 1), company_id: COMPANY, source_table: 'website_customer_applications', status: 'ready_for_switch', work_state: 'open', is_pending: true, linked_external_intake_id: uuid(12, i + 1), created_at: at(i + 1, 0) })),
    { application_id: uuid(12, 99), company_id: COMPANY, source_table: 'external_contract_intakes', status: 'needs_review', work_state: 'open', is_pending: true, linked_external_intake_id: uuid(12, 99), created_at: '2026-12-01T00:00:00+00:00' },
  ]
  const rows = await listWebsiteApplicationsForCustomer(COMPANY, CUSTOMER)
  expect(rows).toHaveLength(10)
  // Motprov: den fristående ansökan finns kvar och ligger först.
  expect(rows[0].id).toBe(uuid(12, 99))
  expect(rows.slice(1).map(row => row.id)).toEqual(Array.from({ length: 9 }, (_, i) => uuid(11, 10 - i)))
  expect(rows.slice(1).every(row => row.status === 'ready_for_switch')).toBe(true)
  expect(await listWebsiteApplicationsForCustomer(uuid(1, 2), CUSTOMER)).toEqual([])
})

it('OPS-077: statussvaret klarar en mycket lång leveranshistorik', () => {
  const deliveries = Array.from({ length: 200_000 }, (_, i) => ({ status: 'failed', attempts: 1, next_attempt_at: `2026-12-01T00:00:00.${String(i).padStart(6, '0')}Z`, updated_at: `2026-11-01T00:00:00.${String(i).padStart(6, '0')}Z` }))
  expect(summarizeWebhook(deliveries as never, [], true)).toMatchObject({
    next_retry_at: '2026-12-01T00:00:00.000000Z', updated_at: '2026-11-01T00:00:00.199999Z', failed: 200_000,
  })
  // Motprov: utan rader finns ingen tid att visa.
  expect(summarizeWebhook([], [], false)).toMatchObject({ next_retry_at: null, updated_at: null, status: 'not_triggered' })
})

describe('PROD-104: läget för avtalsbekräftelsen', () => {
  const REQUEST = uuid(13, 1)
  const prepare = (log: string, outbox: string) => {
    io.db.tables.customer_contract_confirmation_deliveries = [{ company_id: COMPANY, signature_request_id: REQUEST, state: 'queued' }]
    io.db.tables.communication_logs = [{ id: uuid(14, 1), company_id: COMPANY, event_key: 'contract.confirmation_sent', status: log, metadata: { signature_request_id: REQUEST }, created_at: '2026-11-01T00:00:00Z' }]
    io.db.tables.tenant_email_outbox = [{ id: uuid(15, 1), company_id: COMPANY, communication_log_id: uuid(14, 1), status: outbox, created_at: '2026-11-01T00:00:00Z' }]
    return loadContractConfirmationState({ companyId: COMPANY, signatureRequestId: REQUEST })
  }
  it('visar misslyckad när köposten fått ett slutligt fel', async () => { expect(await prepare('failed', 'failed')).toBe('failed') })
  it('visar misslyckad när mejlet studsade', async () => { expect(await prepare('bounced', 'sent')).toBe('failed') })
  it('säger inte köad när leveransen är osäker', async () => { expect(await prepare('queued', 'delivery_uncertain')).toBeNull() })
  it('motprov: ett köat mejl är fortfarande köat', async () => { expect(await prepare('queued', 'queued')).toBe('queued') })
})
