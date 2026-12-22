/* eslint-disable @typescript-eslint/no-explicit-any -- finite native offer/ledger test port */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { minimalPdf } from './helpers/minimalPdf'
import { DYNAMIC_PRICE_RISK_VERSION } from '@/lib/customer-legal/dynamicPriceConsent'
import { buildPreContractInformation, ORDER_BUTTON_TEXT } from '@/lib/customer-contracts/preContractInformation'
import { summaryInput } from './helpers/agreementSummaryFixture'

// Owner decision 2026-12-20: a partner contract created already signed
// (agreement.accepted_at) must carry the customer's consent to quarter-hour
// pricing when its offer is priced or settled per quarter-hour. The route
// validates the consent and hands it to the database wrapper, which records it
// for the new contract of the calling client's own company; the database
// refuses the signed contract without it (tested in the PGlite test).
const m = vi.hoisted(() => ({
  client: { id: 'client_a', company_id: 'company_a', metadata: {} } as Record<string, unknown>,
  rpcError: null as Record<string, unknown> | null,
  calls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  ledger: null as Record<string, unknown> | null,
}))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: vi.fn(async () => ({ ok: true, client: m.client })),
  logIntegrationApiRequest: vi.fn(async () => {}),
  integrationCredential: () => ({ ok: false, malformedAuthorization: false }),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from(table: string) {
    let inserted: Record<string, unknown> | null = null, patch: Record<string, unknown> | null = null, removed = false
    const predicates: Array<(row: Record<string, unknown>) => boolean> = []
    const run = async () => {
      if (table === 'canonical_public_contract_diagnostics_v') {
        const offer = { company_id: m.client.company_id, channel: 'api', visible: true, offer_reference: 'offer_public', customer_type: 'private' }
        return { data: predicates.every((predicate) => predicate(offer)) ? [offer] : [], error: null }
      }
      if (table === 'website_contract_quotes') return { data: { quote_snapshot: { pre_contract_information: INFORMATION } }, error: null }
      if (table !== 'customer_portal_write_idempotency') throw new Error(`Unexpected business table: ${table}`)
      if (inserted) {
        if (m.ledger) return { data: null, error: { code: '23505' } }
        m.ledger = { ...inserted, id: 'ledger_synthetic' }
      }
      const matches = m.ledger && predicates.every(f => f(m.ledger!))
      if (matches && removed) { m.ledger = null; return { data: null, error: null } }
      if (matches && patch) Object.assign(m.ledger!, patch)
      return { data: matches ? m.ledger : null, error: null }
    }
    const q: any = {
      select: () => q, limit: () => q, order: () => q,
      eq: (key: string, value: unknown) => { predicates.push(row => row[key] === value); return q },
      neq: (key: string, value: unknown) => { predicates.push(row => row[key] !== value); return q },
      in: (key: string, values: unknown[]) => { predicates.push(row => values.includes(row[key])); return q },
      not: (key: string, _operator: string, value: unknown) => { predicates.push(row => row[key] !== value); return q },
      is: (key: string, value: unknown) => { predicates.push(row => row[key] === value); return q },
      insert: (row: Record<string, unknown>) => { inserted = row; return q },
      update: (row: Record<string, unknown>) => { patch = row; return q },
      delete: () => { removed = true; return q },
      maybeSingle: () => run(),
      then: (resolve: (r: unknown) => unknown, reject: (r: unknown) => unknown) => run().then(resolve, reject),
    }
    return q
  },
  async rpc(name: string, args: Record<string, unknown>) {
    if (name === 'gridex_resolve_partner_api_offer_v1') return { data: { offer_reference: 'offer_public', energy_direction: 'consumption' }, error: null }
    m.calls.push({ name, args })
    if (m.rpcError) return { data: null, error: m.rpcError }
    return { data: { contract_reference: 'contract_public', customer: { customer_reference: 'customer_public' }, site: { site_reference: 'site_public' } }, error: null }
  },
  storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
} }))
import { POST } from '@/app/api/partner/v1/[[...path]]/route'

// The partner states that the customer saw the pre-contract information; without it the contract is created unsigned.
const INFORMATION = buildPreContractInformation(summaryInput())
const SHOWN = { quote_reference: 'QUOTE-1', shown: true, sha256: INFORMATION.sha256, button_text: ORDER_BUTTON_TEXT, shown_at: '2026-12-20T10:13:00Z' }

beforeEach(() => {
  m.client = { id: 'client_a', company_id: 'company_a', metadata: {} }
  m.rpcError = null; m.calls = []; m.ledger = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

function signedContract(consent: unknown, key = 'qh-consent-0001') {
  const agreement: Record<string, unknown> = { accepted_at: '2026-12-20T10:14:00Z', signer_name: 'Synthetic Person', evidence_reference: 'evidence_public', pre_contract_information: SHOWN }
  if (consent !== undefined) agreement.dynamic_price_consent = consent
  const body = {
    offer_reference: 'offer_public', sales_channel: { channel: 'web' },
    customer: { external_customer_id: 'external_public', type: 'private', first_name: 'Synthetic', last_name: 'Person', identity_number: '199001011234', email: 'synthetic@example.invalid' },
    site: { electricity_type: 'consumption', street: 'Synthetic address', postal_code: '12345', city: 'Synthetic' },
    power_of_attorney: { accepted: true, signer_name: 'Synthetic Person', evidence_reference: 'evidence_public', file_base64: minimalPdf().toString('base64'), file_extension: 'pdf' },
    agreement,
  }
  return POST(new NextRequest('https://example.invalid/api/partner/v1/contracts', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body) }), { params: Promise.resolve({ path: ['contracts'] }) })
}

const CONSENT = { accepted: true, risk_information_version: DYNAMIC_PRICE_RISK_VERSION }

describe('partner API: samtycke till kvartspris för ett signerat avtal', () => {
  it.each([
    ['client_a', 'company_a'],
    ['client_b', 'company_b'],
  ])('ett giltigt samtycke går till databasens omslag för anropande klients eget bolag (%s)', async (client, company) => {
    m.client = { id: client, company_id: company, metadata: {} }
    expect((await signedContract(CONSENT)).status).toBe(201)
    expect(m.calls).toHaveLength(1)
    expect(m.calls[0].name).toBe('gridex_create_partner_contract_with_sales_channel_v1')
    expect(m.calls[0].args).toMatchObject({
      p_company_id: company, p_api_client_id: client,
      p_price_consent: { accepted: true, risk_information_version: DYNAMIC_PRICE_RISK_VERSION, consented_on: '2026-12-20' },
    })
  })

  it.each([
    [{ accepted: false, risk_information_version: DYNAMIC_PRICE_RISK_VERSION }, 'dynamic_price_consent_required'],
    [{ accepted: true }, 'dynamic_price_consent_required'],
    [{ accepted: true, risk_information_version: 'dynpris-risk-2026-12' }, 'dynamic_price_consent_outdated'],
    [{ accepted: true, risk_information_version: DYNAMIC_PRICE_RISK_VERSION, risk_text_sha256: 'deadbeef' }, 'dynamic_price_consent_outdated'],
  ])('ett ogiltigt samtycke %o avvisas med 422 %s utan att avtalet skapas', async (consent, code) => {
    const response = await signedContract(consent)
    expect(response.status).toBe(422)
    expect((await response.json()).error.code).toBe(code)
    expect(m.calls).toHaveLength(0)
  })

  it('utan samtycke avvisar databasen ett avtal med kvartspris; svaret är 422 med kravet, inte 500', async () => {
    m.rpcError = { code: '23514', message: 'dynamic_price_consent_required', hint: 'internal' }
    const response = await signedContract(undefined)
    expect(response.status).toBe(422)
    const body = await response.json()
    expect(body.error.code).toBe('dynamic_price_consent_required')
    expect(body.error.message).toContain(DYNAMIC_PRICE_RISK_VERSION)
    expect(m.calls[0]).toMatchObject({ name: 'gridex_create_partner_contract_with_sales_channel_v1', args: { p_price_consent: null } })
    expect(m.ledger).toMatchObject({ status: 'failed' })
  })
})

describe('partnerdokumentationen', () => {
  it('/contract beskriver samtycket till kvartspris oavsett avtalstyp och att det visas i avtalet', async () => {
    const { partnerOpenApi } = await import('@/lib/partner-api/openApi')
    const description = (partnerOpenApi as any).paths['/contract'].post.description as string
    expect(description).toContain("When the offer's price or settlement uses quarter-hour (or hourly) values, whatever its contract type")
    expect(description).toContain('422 dynamic_price_consent_required')
    expect(description).toContain('show the consent with the risk information version and the time it was given')
  })
})
