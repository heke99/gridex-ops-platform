/* eslint-disable @typescript-eslint/no-explicit-any -- finite native offer/ledger test port */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { minimalPdf } from './helpers/minimalPdf'

// Staging API01.01 retest: an offer whose renewal term cannot be bound made the
// partner contract RPC fail and both partner surfaces answered 500
// partner_api_internal_error. The refusal must be a stable 4xx on the simple
// (`contract`) and the legacy (`contracts`) surface, also when an older stack
// still raises the raw contract guard message. The existing idempotency
// semantics stay: the key is marked failed (never a replayable completed 422),
// and a corrected offer is used with a new key.
const m = vi.hoisted(() => ({ rpcError: null as Record<string, unknown> | null, ledger: null as Record<string, unknown> | null, mutations: 0 }))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: vi.fn(async () => ({ ok: true, client: { id: 'client_synthetic', company_id: 'company_synthetic', metadata: {} } })),
  logIntegrationApiRequest: vi.fn(async () => {}),
  integrationCredential: () => ({ ok: false, malformedAuthorization: false }),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from(table: string) {
    let inserted: Record<string, unknown> | null = null, patch: Record<string, unknown> | null = null, removed = false
    const predicates: Array<(row: Record<string, unknown>) => boolean> = []
    const run = async () => {
      if (table === 'canonical_public_contract_diagnostics_v') {
        const offer = { company_id: 'company_synthetic', channel: 'api', visible: true, offer_reference: 'offer_public', customer_type: 'private' }
        return { data: predicates.every((predicate) => predicate(offer)) ? [offer] : [], error: null }
      }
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
  async rpc(name: string) {
    if (name === 'gridex_resolve_partner_api_offer_v1') return { data: { offer_reference: 'offer_public', energy_direction: 'consumption' }, error: null }
    if (name !== 'gridex_create_partner_contract_v1') throw new Error(`Unexpected RPC: ${name}`)
    m.mutations += 1
    if (m.rpcError) return { data: null, error: m.rpcError }
    return { data: { contract_reference: 'contract_public', customer: { customer_reference: 'customer_public' }, site: { site_reference: 'site_public' } }, error: null }
  },
  storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
} }))
import { POST } from '@/app/api/partner/v1/[[...path]]/route'

beforeEach(() => { m.rpcError = null; m.ledger = null; m.mutations = 0; vi.spyOn(console, 'error').mockImplementation(() => {}) })
function contract(legacy: boolean, key = 'renewal-term-0001') {
  const file = minimalPdf().toString('base64')
  const customer = legacy
    ? { external_customer_id: 'external_public', type: 'private', first_name: 'Synthetic', last_name: 'Person', identity_number: '199001011234', email: 'synthetic@example.invalid' }
    : { customer_type: 'PRIVATE', first_name: 'Synthetic', last_name: 'Person', soc_id: '199001011234', email: 'synthetic@example.invalid' }
  const site = legacy ? { electricity_type: 'consumption', street: 'Synthetic address', postal_code: '12345', city: 'Synthetic' } : { site_electricity_type: 'CONSUMPTION', address: 'Synthetic address', zip_code: '12345', city: 'Synthetic' }
  const poa = legacy ? { accepted: true, signer_name: 'Synthetic Person', evidence_reference: 'evidence_public', file_base64: file, file_extension: 'pdf' } : { poa_type: 'WEB', transaction_type: 'SWITCH', file_base64: file, file_extension: 'pdf' }
  const path = legacy ? 'contracts' : 'contract'
  const body = { customer, site, power_of_attorney: poa, ...(legacy ? { offer_reference: 'offer_public' } : {}) }
  return POST(new NextRequest(`https://example.invalid/api/partner/v1/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(body) }), { params: Promise.resolve({ path: [path] }) })
}

describe('Partner contract creation maps an unbindable renewal term to a stable 4xx', () => {
  it.each([
    [false, { code: '22023', message: 'partner_api_offer_renewal_term_missing' }],
    [true, { code: '22023', message: 'partner_api_offer_renewal_term_missing' }],
    [false, { code: 'P0001', message: 'auto_renew_term_months or binding_months must be set when auto_renew_enabled=true' }],
    [true, { code: 'P0001', message: 'auto_renew_term_months or binding_months must be set when auto_renew_enabled=true' }],
  ])('legacy=%s %o → 422 offer_renewal_term_missing without a completed replay receipt', async (legacy, error) => {
    m.rpcError = error
    const response = await contract(legacy)
    expect(response.status).toBe(422)
    const body = await response.json()
    expect(body.error.code).toBe('offer_renewal_term_missing')
    expect(JSON.stringify(body)).not.toMatch(/auto_renew_term_months|binding_months|partner_api_/)
    expect(m.mutations).toBe(1)
    expect(m.ledger).toMatchObject({ status: 'failed' })

    m.rpcError = null
    const sameKey = await contract(legacy)
    expect(sameKey.status).toBe(409)
    expect((await sameKey.json()).error.code).toBe('idempotency_previous_attempt_failed')
    expect(m.mutations).toBe(1)
    m.ledger = null
    expect((await contract(legacy, 'renewal-term-0002')).status).toBe(201)
    expect(m.mutations).toBe(2)
  })

  it.each([false, true])('a renewing offer the RPC accepts still returns 201 (legacy=%s)', async legacy => {
    expect((await contract(legacy)).status).toBe(201)
  })
})
