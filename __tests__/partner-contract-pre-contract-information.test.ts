/* eslint-disable @typescript-eslint/no-explicit-any -- finite Data API port */
// A partner may register a signed contract only when it states that the customer saw the
// pre-contract information of the company's own quote for the same offer. Otherwise the contract is
// created unsigned and the customer gets the signing link. Real route; the Data API, the database
// function that creates the contract and the mail of the signing link are ports. Two companies.
import { createRequire } from 'node:module'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildPreContractInformation, ORDER_BUTTON_TEXT } from '@/lib/customer-contracts/preContractInformation'

type Row = Record<string, any>
const m = vi.hoisted(() => ({ client: {} as Row, rows: {} as Record<string, Row[]>, rpc: [] as Row[], links: [] as Row[], sales: [] as Row[], linkError: false }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: vi.fn(async () => ({ ok: true, client: m.client })),
  logIntegrationApiRequest: vi.fn(async () => {}),
  integrationCredential: () => ({ ok: false, malformedAuthorization: false }),
}))
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({
  SIGNATURE_SENDER_HELD_MESSAGE: 'held',
  sendOnlineContractSignatureRequest: async (input: Row) => {
    if (m.linkError) throw new Error('mail down')
    m.links.push(input)
    return { held: false, request: { expires_at: '2027-01-05T12:00:00Z' } }
  },
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from(table: string) {
    const filters: Array<(row: Row) => boolean> = []
    let inserted: Row | null = null, patch: Row | null = null, removed = false
    const run = async () => {
      const rows = (m.rows[table] ??= [])
      if (inserted) {
        if (rows.some((row) => row.idempotency_key === inserted!.idempotency_key && row.company_id === inserted!.company_id)) return { data: null, error: { code: '23505' } }
        rows.push({ id: `row-${rows.length}`, ...inserted })
        return { data: rows.at(-1), error: null }
      }
      const found = rows.filter((row) => filters.every((filter) => filter(row)))
      if (removed) m.rows[table] = rows.filter((row) => !found.includes(row))
      if (patch) found.forEach((row) => Object.assign(row, patch))
      return { data: found[0] ?? null, error: null }
    }
    const q: any = {
      select: () => q, limit: () => q, order: () => q, not: () => q, is: () => q,
      eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return q },
      neq: (key: string, value: unknown) => { filters.push((row) => row[key] !== value); return q },
      in: (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return q },
      insert: (row: Row) => { inserted = row; return q }, update: (row: Row) => { patch = row; return q }, delete: () => { removed = true; return q },
      maybeSingle: () => run(), single: () => run(),
      then: (resolve: any, reject: any) => run().then(({ data, error }) => ({ data: data ? [data] : [], error })).then(resolve, reject),
    }
    return q
  },
  async rpc(name: string, args: Row) {
    if (name === 'gridex_resolve_partner_api_offer_v1') return { data: { offer_reference: 'offer_public', energy_direction: 'consumption' }, error: null }
    if (name === 'gridex_register_api_contract_sales_channel_v1') { m.sales.push(args); return { data: { id: 'sale', customer_kind: 'consumer' }, error: null } }
    m.rpc.push({ name, ...args })
    return { data: { contract_reference: `contract-${m.client.company_id}`, status: args.p_payload.agreement?.accepted_at ? 'signed' : 'pending_signature',
      customer: { customer_reference: 'customer_public' }, site: { site_reference: 'site_public' } }, error: null }
  },
} }))
import { GET, POST } from '@/app/api/partner/v1/[[...path]]/route'

const { validateResponse } = createRequire(import.meta.url)('../scripts/lib/openapi-schema-validator.cjs') as {
  validateResponse: (document: unknown, path: string, value: unknown, method: string, status: string) => string[] }

const INFORMATION = buildPreContractInformation({
  customerKind: 'private', company: { name: 'Alpha El AB', organizationNumber: null, address: null, phone: null, website: null, email: null },
  contract: { contractType: 'variable_monthly', startsOn: null, endsOn: null, bindingMonths: 0, noticeDays: null, noticeMonths: 1, automaticRenewal: null, priceArea: 'SE3' },
  pricingSnapshot: { vat_rate: 0.25 }, paymentMethod: null,
})
let key = 0
const post = (path: string, body: Row) => POST(new NextRequest(`https://example.invalid/api/partner/v1/${path}`, { method: 'POST',
  headers: { 'content-type': 'application/json', 'idempotency-key': `pre-contract-${String(key += 1).padStart(4, '0')}` }, body: JSON.stringify(body) }), { params: Promise.resolve({ path: [path] }) })
const statement = (extra: Row = {}) => ({ quote_reference: 'QUOTE-A', shown: true, sha256: INFORMATION.sha256, button_text: ORDER_BUTTON_TEXT, shown_at: '2026-12-22T09:59:00Z', ...extra })
const WEB = { channel: 'web' }
const contract = (information?: Row, acceptedAt = '2026-12-22T10:00:00Z', sale: Row | null = WEB) => post('contracts', {
  ...(sale ? { sales_channel: sale } : {}),
  offer_reference: 'offer_public',
  customer: { external_customer_id: 'external_public', type: 'private', first_name: 'Synthetic', last_name: 'Person', identity_number: '199001011234', email: 'synthetic@example.invalid' },
  site: { electricity_type: 'consumption', street: 'Synthetic address', postal_code: '12345', city: 'Synthetic' },
  agreement: { accepted_at: acceptedAt, signer_name: 'Synthetic Person', evidence_reference: 'evidence_public', ...(information ? { pre_contract_information: information } : {}) },
})

beforeEach(() => {
  Object.assign(m, { client: { id: 'client_a', company_id: 'company_a', metadata: {} }, rpc: [], links: [], sales: [], linkError: false, rows: {
    canonical_public_contract_diagnostics_v: ['company_a', 'company_b'].map((company_id) => ({ company_id, channel: 'api', visible: true, offer_reference: 'offer_public', customer_type: 'private' })),
    website_contract_quotes: [{ company_id: 'company_a', quote_reference: 'QUOTE-A', offer_reference: 'offer_public', quote_snapshot: { pre_contract_information: INFORMATION } },
      { company_id: 'company_a', quote_reference: 'QUOTE-OTHER-OFFER', offer_reference: 'offer_other', quote_snapshot: { pre_contract_information: INFORMATION } }],
    customer_contracts: ['a', 'b'].map((n) => ({ id: `contract_id_${n}`, company_id: `company_${n}`, customer_id: `customer_${n}`, customer_contract_reference: `contract-company_${n}` })),
    customers: ['a', 'b'].map((n) => ({ id: `customer_${n}`, company_id: `company_${n}`, email: `sparad-${n}@example.invalid` })),
  } })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('a signed contract from a partner', () => {
  it('is registered as signed when the partner states what the customer saw', async () => {
    const response = await contract(statement())
    expect(response.status).toBe(201)
    expect(m.rpc[0].p_payload.agreement).toMatchObject({ accepted_at: '2026-12-22T10:00:00Z', pre_contract_information: { sha256: INFORMATION.sha256 } })
    expect(m.rpc[0].p_payload.metadata.pre_contract_information).toEqual({ version: INFORMATION.version, sha256: INFORMATION.sha256,
      button_text: ORDER_BUTTON_TEXT, shown_at: '2026-12-22T09:59:00.000Z', quote_reference: 'QUOTE-A' })
    expect((await response.json()).data).not.toHaveProperty('contract_signature')
    expect(m.rpc[0]).toMatchObject({ name: 'gridex_create_partner_contract_with_sales_channel_v1', p_sales_method: 'api_agreement',
      p_sales_registration: { order_source: 'web', withdrawal_information_confirmed: true, customer_signed_at: '2026-12-22T10:00:00.000Z' } })
    expect(m.rpc[0].p_payload).not.toHaveProperty('sales_channel')
    expect(m.links).toEqual([])
  })

  it.each([
    ['states nothing', undefined, 'not_stated'],
    ['names a quote for another offer', { quote_reference: 'QUOTE-OTHER-OFFER' }, 'not_available'],
    ['showed other information', { sha256: 'b'.repeat(64) }, 'other_information'],
    ['showed it after the acceptance', { shown_at: '2026-12-22T11:00:00Z' }, 'invalid_time'],
  ])('is created unsigned with a signing link when the partner %s', async (_label, extra, reason) => {
    const response = await contract(extra ? statement(extra) : undefined)
    expect(response.status).toBe(201)
    expect(m.rpc[0].p_payload.agreement).toEqual({})
    expect((await response.json()).data).toMatchObject({ status: 'pending_signature', contract_signature: { status: 'customer_signature_required', reason, signing_link: { status: 'sent' } } })
    expect(m.links).toEqual([expect.objectContaining({ companyId: 'company_a', contractId: 'contract_id_a', apiClientId: 'client_a', channel: 'partner_api', recipientEmail: 'sparad-a@example.invalid' })])
  })

  it('refuses an acceptance time that is not a time, and creates nothing', async () => {
    const response = await contract(statement(), 'igår')
    expect(response.status).toBe(422)
    expect((await response.json()).error.code).toBe('agreement_accepted_at_invalid')
    expect(m.rpc).toEqual([])
  })

  it('cannot use another company\'s quote', async () => {
    m.client = { id: 'client_b', company_id: 'company_b', metadata: {} }
    expect((await (await contract(statement())).json()).data.contract_signature).toMatchObject({ reason: 'not_available' })
    expect(m.links).toEqual([expect.objectContaining({ companyId: 'company_b', contractId: 'contract_id_b' })])
  })

  it('stays created and says so when the link could not be sent', async () => {
    m.linkError = true
    const response = await contract()
    expect(response.status).toBe(201)
    expect((await response.json()).data.contract_signature.signing_link).toEqual({ status: 'not_sent', expires_at: null })
  })
})

// Lag (2005:59) 2 kap. 3 a and 5 §§, for contracts a partner sold.
describe('how the partner sold the contract', () => {
  const CALL = { channel: 'telephone_company_initiative', call_at: '2026-12-22T08:00:00Z' }
  const OFFER = { offer_sent_at: '2026-12-22T09:00:00Z', offer_sent_method: 'email', invalidity_notice_confirmed: true }

  it.each([
    ['is missing', null, 'sales_channel_required', 'sales_channel'],
    ['is unknown', { channel: 'other' }, 'sales_channel_required', 'sales_channel.channel'],
    ['is a call without its time', { channel: 'telephone_company_initiative' }, 'sales_channel_call_time_required', 'sales_channel.call_at'],
    ['has an offer before the call', { ...CALL, ...OFFER, offer_sent_at: '2026-12-22T07:00:00Z' }, 'sales_channel_offer_before_call', 'sales_channel.offer_sent_at'],
    ['has a time without time zone', { ...CALL, call_at: '2026-12-22T08:00:00' }, 'sales_channel_time_invalid', 'sales_channel.call_at'],
    ['has a time in the future', { ...CALL, call_at: '2999-01-01T08:00:00Z' }, 'sales_channel_time_in_future', 'sales_channel.call_at'],
    ['has evidence for another channel', { channel: 'web', call_at: CALL.call_at }, 'sales_channel_invalid', 'sales_channel.call_at'],
  ])('is refused when the statement %s, and nothing is created', async (_label, sale, code, field) => {
    const response = await contract(statement(), undefined, sale)
    expect(response.status).toBe(422)
    expect((await response.json()).error).toMatchObject({ code, field })
    expect(m.rpc).toEqual([])
    expect(m.links).toEqual([])
  })

  it.each([
    ['a call with a written offer the customer then accepted', { ...CALL, ...OFFER }],
    ['a visit with the information on paper', { channel: 'off_premises', information_form: 'paper' }],
    ['a call from the customer', { channel: 'telephone_customer_initiative' }],
    ['a sale in a shop', { channel: 'business_premises' }],
  ])('binds the customer after %s', async (_label, sale) => {
    const response = await contract(statement(), undefined, sale)
    expect(response.status).toBe(201)
    expect((await response.json()).data.status).toBe('signed')
    expect(m.rpc[0]).toMatchObject({ p_sales_method: 'api_agreement', p_sales_registration: { order_source: sale.channel } })
  })

  it.each([
    ['a call without a written offer', CALL, 'sales_channel_offer_required'],
    ['an offer without the notice', { ...CALL, ...OFFER, invalidity_notice_confirmed: false }, 'sales_channel_invalidity_notice_required'],
    ['an acceptance before the offer', { ...CALL, ...OFFER, offer_sent_at: '2026-12-22T10:30:00Z' }, 'sales_channel_signed_before_offer'],
    ['a visit without paper or consent', { channel: 'off_premises' }, 'sales_channel_information_form_required'],
  ])('lets the customer sign on the link after %s', async (_label, sale, reason) => {
    const response = await contract(statement(), undefined, sale)
    expect((await response.json()).data).toMatchObject({ status: 'pending_signature', contract_signature: { status: 'customer_signature_required', reason, signing_link: { status: 'sent' } } })
    expect(m.rpc[0]).toMatchObject({ p_sales_method: 'signing_link', p_price_consent: null, p_payload: { agreement: {} } })
    // The mail carries the notice of a company call; the registration precedes the link.
    expect(m.sales).toEqual([expect.objectContaining({ p_method: 'signing_link', p_api_client_id: 'client_a', p_registration: { order_source: sale.channel, call_at: 'call_at' in sale ? '2026-12-22T08:00:00.000Z' : null } })])
    expect(m.links[0].salesChannel).toMatchObject({ sales_channel: sale.channel, customer_kind: 'consumer' })
  })
})

describe('POST /contract with send_signing_link', () => {
  const simple = (extra: Row = {}) => post('contract', {
    customer: { first_name: 'Synthetic', last_name: 'Person', soc_id: '199001011234', customer_type: 'PRIVATE', email: 'synthetic@example.invalid' },
    site: { address: 'Synthetic address', zip_code: '12345', city: 'Synthetic', site_electricity_type: 'CONSUMPTION' }, ...extra })

  it('sends the link only when asked, and the answer follows the documentation', async () => {
    const without = await (await simple()).json()
    expect(without).not.toHaveProperty('signing_link')
    expect(m.links).toEqual([])
    const body = await (await simple({ send_signing_link: true, sales_channel: WEB })).json()
    expect(body.signing_link).toEqual({ status: 'sent', expires_at: '2027-01-05T12:00:00Z' })
    const document = await (await GET(new NextRequest('https://example.invalid/api/partner/v1/openapi.json'), { params: Promise.resolve({ path: ['openapi.json'] }) })).json()
    expect(validateResponse(document, '/contract', body, 'post', '201')).toEqual([])
  })

  it('needs to know how the contract was sold before the link is sent', async () => {
    const response = await simple({ send_signing_link: true })
    expect(response.status).toBe(422)
    expect((await response.json()).error.code).toBe('sales_channel_required')
    expect(m.rpc).toEqual([])
  })

  it('refuses a value that is not a boolean', async () => {
    const response = await simple({ send_signing_link: 'yes' })
    expect(response.status).toBe(422)
    expect((await response.json()).error.code).toBe('send_signing_link_invalid')
    expect(m.rpc).toEqual([])
  })
})
