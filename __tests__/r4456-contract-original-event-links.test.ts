import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { createFakeDb, type FakeDb } from './helpers/poaMailFakeDb'

const io = vi.hoisted(() => ({
  db: null as unknown as FakeDb, guard: vi.fn(), timeline: vi.fn(), from: vi.fn(), rpc: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children),
}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: io.guard,
  isPlatformAdminContext: (context: { isPlatformAdmin: boolean }) => context.isPlatformAdmin,
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: io.timeline }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: io.from, rpc: io.rpc } }))
// This fixture has a single card for the protected person. The access call
// and its audit result still go through the ordinary protected-customer code.
vi.mock('@/lib/customers/mergedCustomerProtection', () => ({
  personCustomerCards: async (_companyId: string, customerId: string) => new Set([customerId]),
}))

import EventsPage from '@/app/admin/events/page'

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyId = id(1), customerId = id(2), contractId = id(3), userId = id(4)
const permissions = ['communication.read', 'customers.read', 'contracts.read', 'metering.read']
const actor = { userId, permissions, companyId, roles: ['operations_manager'], isPlatformAdmin: false }
const contractLink = `/admin/ediel/contract-originals?contractId=${contractId}`
const customerLink = `href="/admin/customers/${customerId}"`
const identity = 'customer_masterdata_source_held'
const method = 'prodat_new_agreement_requested_method_held'

function event(n: number, reason = identity, job = false) {
  const result = { contract_id: contractId, reason_code: reason, supplier_switch_request_id: id(6) }
  return {
    id: id(n), company_id: companyId, customer_id: customerId, customer_name: 'Provkund',
    source: 'customer_operations', status: 'needs_review', occurred_at: '2026-10-12T10:00:00Z',
    event_code: job ? 'operation.needs_review' : 'supplier_switch.blocked', action_required: true,
    action_url: '/admin/ediel/messages/internal', title: 'Rå rubrik', message: 'Rå feltext',
    payload: job ? { job_type: 'start_supplier_switch', result } : result,
  }
}

async function render(rows: object[] = [event(10)]) {
  io.timeline.mockResolvedValue({ data: rows, error: null })
  return renderToStaticMarkup(await EventsPage({}))
}

beforeEach(() => {
  vi.resetAllMocks()
  io.guard.mockResolvedValue(actor)
  io.db = createFakeDb({
    company_memberships: [{ company_id: companyId, user_id: userId, is_active: true, status: 'active',
      accepted_at: '2026-09-01', company: { status: 'active' } }],
    customer_contracts: [{ id: contractId, customer_id: customerId, company_id: companyId }],
    customer_protected_identities: [],
  })
  io.from.mockImplementation((table: string) => io.db.client.from(table))
})

it('visar rätt avtal för handläggaren med båda orsakerna och en gemensam avtalsläsning', async () => {
  const rows = Array.from({ length: 50 }, (_, n) => event(n + 10, n % 2 ? method : identity, n % 4 >= 2))
  const html = await render(rows)
  expect(io.guard).toHaveBeenCalledWith('operations.tasks')
  expect(io.timeline).toHaveBeenCalledWith('gridex_list_customer_operation_events', expect.objectContaining({ p_company_id: companyId }))
  expect(html.split(`href="${contractLink}"`)).toHaveLength(51)
  expect(html).toContain(customerLink)
  expect(html).toContain('Kontrollera avtalsoriginal')
  expect(html).toContain('kunduppgifter')
  expect(html).toContain('mätmetod')
  expect(html).not.toMatch(/Rå feltext|Rå rubrik|messages\/internal|customer_masterdata_source_held/)
  expect(io.from.mock.calls.map(([table]) => table).sort()).toEqual(['company_memberships', 'customer_contracts', 'customer_protected_identities'])
  expect(io.db.writes).toHaveLength(0)
})

it.each(permissions)('behåller kundkortet utan %s', async missing => {
  io.guard.mockResolvedValue({ ...actor, permissions: permissions.filter(key => key !== missing) })
  const html = await render([event(10, method)])
  expect(html).toContain(customerLink)
  expect(html).not.toContain('contract-originals')
  expect(io.from).not.toHaveBeenCalled()
})

it('läsning av kunduppgifter kräver inte mätmetodsrätt', async () => {
  io.guard.mockResolvedValue({ ...actor, permissions: permissions.slice(0, 3) })
  expect(await render()).toContain(contractLink)
})

it.each(['annan användare', 'avstängd', 'ej accepterad', 'annat bolag', 'pausat bolag'])(
  'ingen avtalslänk om medlemskapet inte är giltigt för besökaren, %s', async reason => {
    const membership = io.db.tables.company_memberships[0]
    if (reason === 'annan användare') membership.user_id = id(20)
    if (reason === 'avstängd') membership.is_active = false
    if (reason === 'ej accepterad') membership.accepted_at = null
    if (reason === 'annat bolag') membership.company_id = id(21)
    if (reason === 'pausat bolag') membership.company = { status: 'paused' }
    const html = await render()
    expect(html).toContain(customerLink)
    expect(html).not.toContain('contract-originals')
    expect(io.from).not.toHaveBeenCalledWith('customer_contracts')
  })

it.each(['kund', 'bolag', 'avtal', 'läsfel'])('behåller kundkortet när bindningen saknas, %s', async reason => {
  const contract = io.db.tables.customer_contracts[0]
  if (reason === 'kund') contract.customer_id = id(21)
  if (reason === 'bolag') contract.company_id = id(22)
  if (reason === 'avtal') contract.id = id(23)
  if (reason === 'läsfel') io.from.mockImplementation(() => { throw new Error('Läsning avbruten') })
  const html = await render()
  expect(html).toContain(customerLink)
  expect(html).not.toContain('contract-originals')
})

it('varken fritext, en sparad adress eller en annan typ av händelse ger avtalslänk', async () => {
  const html = await render([
    { ...event(10), payload: { reason_code: identity, contract_id: 'text' }, action_url: contractLink },
    { ...event(11), event_code: 'facility.address_incomplete', action_url: contractLink },
    { ...event(12), payload: { job_type: 'other', result: event(12).payload }, event_code: 'operation.needs_review' },
    { ...event(13), company_id: id(21) },
    { ...event(14), status: 'completed', action_required: false },
    event(15, 'other'),
  ])
  expect(html).toContain(customerLink)
  expect(html).not.toContain('contract-originals')
  expect(io.from).not.toHaveBeenCalled()
})

it.each(['allowed', 'denied', 'loggfel'])('skyddad kund prövas och loggas en gång med dokument som ämne, %s', async answer => {
  io.db.tables.customer_protected_identities = [{ company_id: companyId, customer_id: customerId, revoked_at: null }]
  io.rpc.mockResolvedValueOnce({ data: [customerId], error: null })
    .mockResolvedValueOnce({ data: answer, error: answer === 'loggfel' ? { message: 'audit unavailable' } : null })
  const html = await render([event(10), event(11, method, true)])
  expect(io.rpc).toHaveBeenCalledTimes(2)
  expect(io.rpc).toHaveBeenLastCalledWith('gridex_protected_customer_access_v1', {
    p_company_id: companyId, p_actor_user_id: userId, p_customer_id: customerId, p_subject: 'document',
  })
  expect(html).toContain(customerLink)
  if (answer === 'allowed') expect(html).toContain(contractLink)
  else expect(html).not.toContain('contract-originals')
})

it('plattformens diagnostiklänk kan inte ersätta avtalsprövningen', async () => {
  io.guard.mockResolvedValue({ ...actor, isPlatformAdmin: true, permissions: [] })
  const html = await render([{ ...event(10), action_url: contractLink }, event(11, method, true)])
  expect(html).toContain(customerLink)
  expect(html).not.toContain(`href="${contractLink}"`)
  expect(html).not.toContain('href="/admin/ediel/messages/internal"')
})
