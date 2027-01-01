import { beforeEach, describe, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ row: {} as Record<string, unknown>, race: false, alwaysRace: false, onClient: null as null | (() => void), providerCalls: 0, failWith: null as null | Error, providerEnvironments: [] as string[], saved: 0 }))
vi.mock('@/lib/admin/apiGuards', async original => ({ ...await original<typeof import('@/lib/admin/apiGuards')>(), requireAdminApiAccess: async () => ({ guard: { userId: 'actor', companyId: 'company' } }) }))
vi.mock('@/lib/tenant/scope', () => ({ assertUserCanOperateCompany: async (_actor: string, company: string) => company, requireOperationalCompanyId: async () => 'company' }))
vi.mock('@/lib/integrations/billing/capway/client', () => ({ createCapwayApticClient: async ({ environment }: { environment: string }) => {
  m.providerEnvironments.push(environment); m.onClient?.()
  return { dispute: async () => { m.providerCalls++; if (m.failWith) throw m.failWith; return { accepted: true } } }
} }))
vi.mock('@/lib/events/domainEvents', () => ({ emitDomainEvent: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  if (table !== 'invoice_export_items') throw new Error('Unexpected table')
  const filters: Array<[string, unknown]> = []; let patch: Record<string, unknown> | null = null
  const read = async () => {
    if (patch && m.providerCalls > 0 && (m.race || m.alwaysRace)) { m.race = false; m.row.provider_status = 'credited'; m.row.status_payload = { last_provider_event_occurred_at: '2026-10-12T15:00:00Z', credit: 'signed-new-event' }; m.row.updated_at = '2026-10-12T15:00:00Z' }
    const matches = filters.every(([key, value]) => key === 'status_payload' && typeof value === 'string' ? JSON.stringify(m.row[key]) === value : (m.row[key] ?? null) === value)
    if (!matches || (patch && m.alwaysRace && m.providerCalls > 0)) return { data: null, error: null }
    if (patch) { Object.assign(m.row, patch); m.saved++ }
    return { data: structuredClone(m.row), error: null }
  }
  const q = { select: () => q, eq: (key: string, value: unknown) => { filters.push([key, value]); return q }, is: (key: string, value: unknown) => { filters.push([key, value]); return q }, update: (value: Record<string, unknown>) => { patch = value; return q }, single: read, maybeSingle: read }
  return q
} } }))
import { POST } from '@/app/api/internal/invoices/[id]/dispute/route'
import { emitDomainEvent } from '@/lib/events/domainEvents'
beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {}); m.race = false; m.alwaysRace = false; m.onClient = null; m.providerCalls = 0; m.failWith = null; m.providerEnvironments = []; m.saved = 0; m.row = { id: 'invoice', company_id: 'company', provider: 'capway_aptic', environment: 'test', provider_invoice_guid: 'guid', provider_status: 'unpaid', status_payload: { last_provider_event_occurred_at: '2026-10-12T14:00:00Z', source: 'signed-event' }, updated_at: '2026-10-12T14:00:00Z' } })
const submit = (body: object = {}) => POST(new Request('https://example.invalid/dispute', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: 'invoice' }) })
describe('Disputes preserve the signed provider event clock', () => {
  it.each([
    { provider: 'nordfin', environment: 'test' },
    { provider: 'capway_aptic', environment: 'legacy' },
    { provider: 'capway_aptic', environment: null },
  ])('rejects an unqualified provider scope before any partner or local write (%o)', async scope => {
    Object.assign(m.row, scope)
    const response = await submit()
    expect(response.status).toBe(409)
    expect((await response.json()).code).toBe('invoice_dispute_scope_mismatch')
    expect(m.providerEnvironments).toEqual([])
    expect(m.providerCalls).toBe(0)
    expect(m.saved).toBe(0)
    expect(emitDomainEvent).not.toHaveBeenCalled()
  })

  it.each(['test', 'production'])('uses the exact %s scope for qualified disputes', async environment => {
    m.row.environment = environment
    expect((await submit()).status).toBe(200)
    expect(m.providerEnvironments).toEqual([environment])
  })

  it('merges the dispute receipt without deleting provider ordering evidence', async () => {
    expect((await submit()).status).toBe(200)
    expect(m.row.status_payload).toEqual({ last_provider_event_occurred_at: '2026-10-12T14:00:00Z', source: 'signed-event', dispute: { accepted: true } })
    expect(m.providerCalls).toBe(1); expect(m.saved).toBe(2)
  })
  it('rereads a concurrent credit and retains its terminal state and newer clock', async () => {
    m.race = true; expect((await submit()).status).toBe(200)
    expect(m.row.provider_status).toBe('credited')
    expect(m.row.status_payload).toMatchObject({ last_provider_event_occurred_at: '2026-10-12T15:00:00Z', credit: 'signed-new-event', dispute: { accepted: true } })
    expect(m.providerCalls).toBe(1); expect(m.saved).toBe(2)
  })
  it('reports an uncertain local receipt after provider success and never repeats the provider action inside retries', async () => {
    m.alwaysRace = true; const response = await submit()
    expect(response.status).toBe(503); expect((await response.json()).code).toBe('invoice_dispute_completion_uncertain')
    expect(m.providerCalls).toBe(1); expect(m.saved).toBe(1); expect(emitDomainEvent).not.toHaveBeenCalled()
  })
  it('sends nothing again after an uncertain outcome until staff have checked with the provider (PROD-120)', async () => {
    m.alwaysRace = true
    expect((await submit()).status).toBe(503)
    m.alwaysRace = false
    m.row.provider_status = 'unpaid'
    m.row.status_payload = { dispute_request: { id: 'first' } }
    const again = await submit()
    expect(again.status).toBe(409)
    expect((await again.json()).code).toBe('invoice_dispute_unconfirmed')
    expect(m.providerCalls).toBe(1)
    for (const id of ['previous', '']) {
      expect((await submit({ confirmedNotRegistered: true, requestId: id })).status).toBe(409)
    }
    expect(m.providerCalls).toBe(1)
    expect((await submit({ confirmedNotRegistered: true, requestId: 'first' })).status).toBe(200)
    expect(m.providerCalls).toBe(2)
    // Ett bekräftat bestridande skickas inte igen.
    expect((await submit()).status).toBe(200)
    expect(m.providerCalls).toBe(2)
  })
  it('keeps the request after a timeout but allows a new try after a clear refusal (PROD-120)', async () => {
    m.failWith = Object.assign(new Error('timeout'), { httpStatus: null })
    expect((await submit()).status).toBe(500)
    expect((m.row.status_payload as Record<string, unknown>).dispute_request).toBeTruthy()
    m.row.status_payload = {}
    m.failWith = Object.assign(new Error('refused'), { httpStatus: 422 })
    expect((await submit()).status).toBe(500)
    expect(m.row.status_payload).toEqual({})
    m.failWith = null
    expect((await submit()).status).toBe(200)
  })
  it('sends nothing for a dispute the provider already has, even without a local receipt (PROD-120)', async () => {
    m.row.provider_status = 'disputed'
    const response = await submit()
    expect(response.status).toBe(200)
    expect((await response.json()).data).toMatchObject({ status: 'disputed' })
    expect(m.providerCalls).toBe(0); expect(m.saved).toBe(0); expect(emitDomainEvent).not.toHaveBeenCalled()
    // When that dispute is closed, a new one can be sent.
    m.row.provider_status = 'unpaid'
    expect((await submit()).status).toBe(200)
    expect(m.providerCalls).toBe(1)
  })
  it('sends nothing when another dispute was completed between the first read and the reservation (PROD-120)', async () => {
    m.onClient = () => Object.assign(m.row, { provider_status: 'disputed', status_payload: { dispute: { accepted: 'other' } } })
    const response = await submit()
    expect(response.status).toBe(200)
    expect((await response.json()).data).toEqual({ accepted: 'other' })
    expect(m.providerCalls).toBe(0); expect(m.saved).toBe(0)
  })
})
