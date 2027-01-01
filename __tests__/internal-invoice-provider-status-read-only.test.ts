import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  writes: [] as Record<string, unknown>[],
  invoiceFails: false, partial: false, auditFails: false,
  audits: [] as Record<string, unknown>[],

  observedStatus: 2, observedFinance: 2 as unknown,
  providerEnvironments: [] as string[],
}))

vi.mock('@/lib/admin/apiGuards', () => ({ requireAdminApiAccess: async () => ({ guard: { userId: 'synthetic-actor', companyId: 'synthetic-company' } }), requireAdminReadableCompany: async () => 'synthetic-company' }))
vi.mock('@/lib/tenant/scope', () => ({ requireOperationalCompanyId: async () => 'synthetic-company' }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from: (table: string) => {
    if (table === 'audit_logs') return { insert: async (row: Record<string, unknown>) => {
      if (state.auditFails) return { error: new Error('test audit failure') }
      state.audits.push(row)
      return { error: null }
    } }
    const query = {
      select: () => query, eq: () => query,
      single: async () => ({ data: structuredClone(state.row), error: null }),
      update: (patch: Record<string, unknown>) => { state.writes.push(patch); Object.assign(state.row, patch); return query },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve),
    }
    return query
  },
} }))
vi.mock('@/lib/integrations/billing/capway/client', () => ({
  createCapwayApticClient: async ({ environment }: { environment: string }) => {
    state.providerEnvironments.push(environment)
    return {
      getInvoice: async () => { if (state.invoiceFails) throw new Error('synthetic provider private outage detail'); return { status: state.observedStatus, financeStatus: state.observedFinance } },
      getFinancialDetails: async () => ({ synthetic: 'financial' }),
      getPurchase: async () => { if (state.partial) throw new Error('synthetic private detail'); return { synthetic: 'purchase' } },
      getRecourse: async () => ({ synthetic: 'recourse' }),
    }
  },
}))

import { GET } from '@/app/api/internal/invoices/[id]/provider-status/route'

function call() {
  return GET(new Request('http://localhost/api/internal/invoices/synthetic-item/provider-status'), { params: Promise.resolve({ id: 'synthetic-item' }) })
}

beforeEach(() => {
  state.observedFinance = 2
  state.row = { id: 'synthetic-item', company_id: 'synthetic-company', provider_invoice_guid: 'synthetic-guid', provider: 'capway_aptic', environment: 'test',
    provider_status: 'paid', purchase_status: 'purchased_without_recourse', status_payload: {
      last_provider_event_occurred_at: '2026-10-12T12:00:00.000Z', last_provider_state: 'paid', last_provider_event_id: 'synthetic-event',
    } }
  state.writes = []
  state.audits = []; state.partial = false; state.auditFails = false
  state.invoiceFails = false
  state.observedStatus = 2
  state.providerEnvironments = []
})

describe('provider status polling preserves authoritative webhook state', () => {
  it.each([
    { provider: 'nordfin', environment: 'test' },
    { provider: 'capway_aptic', environment: 'legacy' },
    { provider: 'capway_aptic', environment: null },
  ])('rejects an unqualified provider scope before authenticated reads (%o)', async scope => {
    Object.assign(state.row, scope)
    const response = await call()
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('invoice_provider_status_scope_mismatch')
    expect(state.providerEnvironments).toEqual([])
    expect(state.audits).toEqual([])
    expect(state.writes).toEqual([])
  })

  it.each(['test', 'production'])('uses the exact %s scope for valid diagnostic reads', async environment => {
    state.row.environment = environment
    expect((await call()).status).toBe(200)
    expect(state.providerEnvironments).toEqual([environment])
    expect(state.audits).toMatchObject([{ company_id: 'synthetic-company', entity_id: 'synthetic-item', actor_user_id: 'synthetic-actor',
      metadata: { environment, outcome: 'different', observedInvoice: 'unpaid', storedInvoice: 'paid', observedFinance: 'purchased_without_recourse' } }])
    expect(JSON.stringify(state.audits)).not.toMatch(/synthetic-guid|synthetic-event|synthetic":/)
    expect(state.writes).toEqual([])
  })

  it('returns a structured retryable error and preserves paid state and event clock on invoice lookup failure', async () => {
    const before = structuredClone(state.row)
    state.invoiceFails = true
    const response = await call()
    expect(response.status).toBe(503)
    const body = await response.json()
    expect(body.code).toBe('invoice_provider_status_unavailable')
    expect(state.audits).toMatchObject([{ metadata: { outcome: 'unavailable' } }])
    expect(body.trace_id).toEqual(expect.any(String))
    expect(JSON.stringify(body)).not.toContain('private outage detail')
    expect(state.writes).toEqual([])
    expect(state.row).toEqual(before)
  })
  it('returns successful stale unpaid diagnostics without downgrading paid or erasing its event clock', async () => {
    const before = structuredClone(state.row)
    const response = await call()
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.invoiceStatus).toBe('unpaid')
    expect(body.data.financeStatus).toBe('purchased_without_recourse')
    expect(body.data.invoice.status).toBe('fulfilled')
    expect(state.writes).toEqual([])
    expect(state.row).toEqual(before)
  })
  it('does not overwrite a terminal credit with a paid provider observation', async () => {
    state.row.provider_status = 'credited'
    state.observedStatus = 1
    const before = structuredClone(state.row)
    const response = await call()
    expect(response.status).toBe(200)
    expect((await response.json()).data.invoiceStatus).toBe('paid')
    expect(state.row).toEqual(before)
    expect(state.writes).toEqual([])
  })
})

it('redovisar ofullständigt svar utan att skriva om fakturan', async () => {
  state.partial = true
  const result = await call()
  expect(result.status).toBe(200)
  expect((await result.json()).data.reconciliation.outcome).toBe('incomplete')
  expect(state.audits).toMatchObject([{ metadata: { outcome: 'incomplete', unavailable: ['purchase'] } }])
  expect(JSON.stringify(state.audits)).not.toContain('private detail')
  expect(state.writes).toEqual([])
})

it('bekräftar inte en avstämning som inte kunde sparas', async () => {
  state.auditFails = true
  expect((await call()).status).toBe(500)
  expect(state.writes).toEqual([])
})

it('skiljer lika besked från okänd status', async () => {
  state.observedStatus = 1
  await call()
  state.observedStatus = -1
  await call()
  expect(state.audits).toMatchObject([{ metadata: { outcome: 'matched' } }, { metadata: { outcome: 'unknown' } }])
})

it.each([
  ['NotPurchasedWithoutRecourse', 'purchased_without_recourse'],
  ['ServiceUnavailable', 'service'],
  ['PledgedLater', 'pledged'],
  [['2'], 'purchased_without_recourse'],
])('sparar inte okänt finansieringsbesked %j som matchning', async (value, stored) => {
  state.observedStatus = 1
  state.observedFinance = value
  state.row.purchase_status = stored
  const body = await (await call()).json()
  expect(body.data.financeStatus).toBe('unknown')
  expect(state.audits).toMatchObject([{ metadata: { outcome: 'unknown', observedFinance: 'unknown' } }])
  expect(state.writes).toEqual([])
})
