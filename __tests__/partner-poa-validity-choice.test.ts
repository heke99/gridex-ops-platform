// Fullmakt validity through the partner API (owner decision 2026-12-19): an
// optional validity choice is validated on the server, applied to the stored
// fullmakt and returned; without one the response returns the default period.
/* eslint-disable @typescript-eslint/no-explicit-any -- stateful PostgREST test port */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { minimalPdf } from './helpers/minimalPdf'

const state = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  ledger: null as Record<string, unknown> | null,
  uploads: 0,
  removals: 0,
}))
vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: vi.fn(async (request: Request) => {
    const company = request.headers.get('x-test-company') ?? 'company_synthetic'
    return { ok: true, client: { id: `client_${company}`, company_id: company } }
  }),
  logIntegrationApiRequest: vi.fn(async () => {}),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from(table: string) {
    const filters: Array<[string, unknown]> = []
    let inserted: Record<string, unknown> | null = null
    let patch: Record<string, unknown> | null = null
    const matches = (row: Record<string, unknown>) => filters.every(([key, value]) => row[key] === value)
    const q: any = {
      select: () => q,
      eq: (key: string, value: unknown) => { filters.push([key, value]); return q },
      is: (key: string, value: unknown) => { filters.push([key, value]); return q },
      insert: (value: Record<string, unknown>) => { inserted = value; return q },
      update: (value: Record<string, unknown>) => { patch = value; return q },
      single: () => q.maybeSingle(),
      async maybeSingle() {
        // Only company_synthetic owns customer_public; another company's partner finds nothing.
        if (filters.some(([key, value]) => key === 'company_id' && value !== 'company_synthetic')) return { data: null, error: null }
        if (table === 'customers') return { data: { id: 'customer_synthetic', company_id: 'company_synthetic', customer_reference: 'customer_public', customer_type: 'private', first_name: 'Synthetic', last_name: 'Person', identity_number: '199001011234' }, error: null }
        if (table === 'customer_sites') {
          const reference = filters.find(([key]) => key === 'facility_reference')?.[1]
          return { data: { id: `internal:${reference}`, company_id: 'company_synthetic', customer_id: 'customer_synthetic', facility_reference: reference }, error: null }
        }
        if (table === 'powers_of_attorney') {
          if (inserted) {
            const row = { ...inserted, power_of_attorney_reference: `poa_public_${state.rows.length + 1}` }
            state.rows.push(row)
            // The database keeps a chosen period and fills the default 12 months otherwise (20261219420000, 20261219180000).
            const stored = row as Record<string, unknown>
            return { data: { power_of_attorney_reference: row.power_of_attorney_reference, scope: stored.scope, evidence_payload: stored.evidence_payload,
              signed_scope_snapshot: stored.signed_scope_snapshot ?? [],
              valid_from: stored.valid_from ?? '2027-01-15', valid_to: stored.valid_to ?? '2028-01-14', valid_until: stored.valid_until ?? '2028-01-14' }, error: null }
          }
          return { data: state.rows.find(matches) ?? null, error: null }
        }
        if (table === 'customer_portal_write_idempotency') {
          if (inserted) {
            if (state.ledger) return { data: null, error: { code: '23505' } }
            state.ledger = { ...inserted, id: 'ledger_synthetic' }
            return { data: state.ledger, error: null }
          }
          if (patch && state.ledger && matches(state.ledger)) Object.assign(state.ledger, patch)
          return { data: state.ledger && matches(state.ledger) ? state.ledger : null, error: null }
        }
        throw new Error(`Unexpected table: ${table}`)
      },
      then: (resolve: (result: unknown) => unknown) => resolve({ data: null, error: null }),
    }
    return q
  },
  storage: { from: () => ({
    upload: async () => { state.uploads += 1; return { error: null } },
    remove: async () => { state.removals += 1; return { error: null } },
  }) },
} }))
import { handleSimplePartnerApi } from '@/lib/partner-api/simple'
import { partnerOpenApi } from '@/lib/partner-api/openApi'
import { partnerPoaPurposes } from '@/lib/partner-api/poaScope'

// What a switch fullmakt covers (owner decision 2026-12-19, 20261219570000).
const SWITCH_PURPOSES = partnerPoaPurposes(['supplier_switch'])

beforeEach(() => {
  state.rows = []; state.ledger = null; state.uploads = 0; state.removals = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-01-15T10:00:00Z'))
})
afterEach(() => { vi.useRealTimers() })

function createPoa(validity: unknown, company?: string, key = 'synthetic-poa-validity-0001') {
  const path = ['customer', 'customer_public', 'site', 'site_A', 'powerofattorney']
  return handleSimplePartnerApi(new NextRequest(`https://example.invalid/api/partner/v1/${path.join('/')}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key, ...(company ? { 'x-test-company': company } : {}) },
    body: JSON.stringify({ poa_type: 'WEB', transaction_type: 'SWITCH', file_base64: minimalPdf().toString('base64'), file_extension: 'pdf',
      ...(validity === undefined ? {} : { validity }) }),
  }), 'POST', path)
}

describe('partner fullmakt validity', () => {
  it('applies a chosen period, records the choice and returns the period', async () => {
    const response = (await createPoa({ starts: 'fixed_date', start_date: '2027-02-01', ends: 'months', months: 6 }))!
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ entity_id: 'poa_public_1', valid_from: '2027-02-01', valid_until: '2027-07-31', purposes: SWITCH_PURPOSES })
    expect(state.rows[0]).toMatchObject({ company_id: 'company_synthetic', valid_from: '2027-02-01', valid_to: '2027-07-31', valid_until: '2027-07-31',
      evidence_payload: { validity_choice: { schema: 'gridex_poa_validity_choice_v1', starts: 'fixed_date', start_date: '2027-02-01', ends: 'months', months: 6 } } })
  })

  it('without a choice stores no period itself and returns the default period', async () => {
    const response = (await createPoa(undefined))!
    expect(response.status).toBe(201)
    expect(await response.json()).toEqual({ entity_id: 'poa_public_1', valid_from: '2027-01-15', valid_until: '2028-01-14', purposes: SWITCH_PURPOSES })
    expect(state.rows[0]).not.toHaveProperty('valid_to')
    expect(state.rows[0].evidence_payload).not.toHaveProperty('validity_choice')
  })

  it.each([
    ['a start before today', { starts: 'fixed_date', start_date: '2027-01-14', ends: 'months', months: 12 }, 'power_of_attorney_validity_invalid'],
    ['too many months', { ends: 'months', months: 37 }, 'power_of_attorney_validity_invalid'],
    ['an unknown key', { ends: 'months', months: 12, forever: true }, 'power_of_attorney_validity_invalid'],
    ['not an object', '12 months', 'power_of_attorney_validity_invalid'],
  ])('refuses %s with 422 before any upload or write', async (_name, validity, code) => {
    const response = (await createPoa(validity))!
    expect(response.status).toBe(422)
    expect((await response.json()).error).toMatchObject({ code, field: 'validity' })
    expect(state.uploads).toBe(0)
    expect(state.rows).toHaveLength(0)
  })

  it('another company cannot create a fullmakt on this customer, with or without a choice', async () => {
    const response = (await createPoa({ ends: 'months', months: 6 }, 'company_other', 'synthetic-poa-validity-0002'))!
    expect(response.status).toBe(404)
    expect(state.rows).toHaveLength(0)
    expect(state.uploads).toBe(0)
  })
})

describe('partner API documentation', () => {
  it('documents the optional validity and the returned period', () => {
    const schemas = (partnerOpenApi as any).components.schemas
    expect(schemas.PowerOfAttorneyInput.properties.validity).toEqual({ $ref: '#/components/schemas/PowerOfAttorneyValidityInput' })
    expect(schemas.PowerOfAttorneyInput.required).not.toContain('validity')
    expect(Object.keys(schemas.PowerOfAttorneyValidityInput.properties).sort()).toEqual(['end_date', 'ends', 'months', 'start_date', 'starts'])
    expect(schemas.PowerOfAttorneyCreated.required).toEqual(['entity_id', 'valid_from', 'valid_until', 'purposes'])
    const post = (partnerOpenApi as any).paths['/customer/{customer_id}/site/{site_id}/powerofattorney'].post
    expect(post.responses['201'].content['application/json'].schema).toEqual({ $ref: '#/components/schemas/PowerOfAttorneyCreated' })
  })
})
