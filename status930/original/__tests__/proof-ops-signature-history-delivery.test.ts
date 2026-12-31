// finding: OPS-1711-75
// The signature history reads each request's communication and queue status on
// every page load, so a sent and a failed dispatch are shown differently.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const db = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, counts: true }))
// No customer in this file is protected; that answer comes from the database (ediel-r443-protected-read-mask).
vi.mock('@/lib/customers/protectedIdentity', () => ({
  protectedCustomerAccess: async () => 'none', protectedExportAccess: async () => 'none', isBillingPartner: () => true, customerFileAccess: async () => 'none', requireCustomerFileAccess: async () => undefined, protectedCustomerIds: async () => new Set<string>(),
  maskProtectedCustomers: <T>(value: T) => value, RESTRICTED_CUSTOMER_MESSAGE: 'Kunden hanteras av behörig handläggare.',
}))
vi.mock('server-only', () => ({}))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: vi.fn(async () => ({ userId: 'u' })), isPlatformAdminContext: () => false }))
vi.mock('@/lib/tenant/entityGuards', () => ({ loadCustomerTenantContext: vi.fn(async () => ({ companyId: 'co' })), assertContractTenant: vi.fn(async () => undefined) }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: vi.fn(async () => false) }))
vi.mock('@/lib/tenant/governance', () => ({ canSendSignatureForCompany: vi.fn(async () => true) }))
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({ contractHasValidSigningSite: vi.fn(async () => true), SIGNING_LINK_SITE_REQUIRED_MESSAGE: 'x' }))
vi.mock('@/app/admin/customers/[id]/contracts/[contractId]/signature/actions', () => ({ sendContractSignatureLinkAction: vi.fn(), registerEarlyStartAction: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: async (name:string) => ({
  data: name === 'gridex_early_start_text_v1' ? {text:'Provtext för tidig start',version:2} : [],
}), from(table: string) {
  const filters: Array<(r: Row) => boolean> = []
  const q: Record<string, unknown> = {}
  const rows = () => (db.tables[table] ?? []).filter(r => filters.every(f => f(r)))
  Object.assign(q, {
    select: () => q, order: () => q, limit: () => q,
    eq: (k: string, v: unknown) => { filters.push(r => r[k.replace('metadata->>', '')] === v); return q },
    is: () => q,
    in: (k: string, vs: unknown[]) => { filters.push(r => vs.includes(r[k === 'metadata->>signature_request_id' ? 'signature_request_id' : k])); return q },
    maybeSingle: async () => ({ data: rows()[0] ?? null, error:null }),
    single: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null, count: rows().length + (table === 'tenant_email_outbox' && !db.counts ? 1 : 0) }).then(resolve),
  })
  return q
} } }))

import { canPresentAdminAction } from '@/lib/admin/actionPresentation'
import Page from '@/app/admin/customers/[id]/contracts/[contractId]/signature/page'

const scope = { company_id: 'co', customer_id: 'cu', contract_id: 'ct', event_key: 'contract.signature_requested' }
beforeEach(() => {
  db.counts = true
  db.tables = {
    customers: [{ id: 'cu', company_id: 'co', full_name: 'Kund' }],
    customer_contracts: [{ id: 'ct', customer_id: 'cu', company_id: 'co', status: 'signed', signed_at: '2026-11-01T10:00:00Z', contract_name: 'Avtal' }],
    customer_contract_signature_requests: [
      { id: 'req-sent', customer_contract_id: 'ct', company_id: 'co', customer_id: 'cu', recipient_email: 'a@example.invalid', channel: 'email', created_at: '2026-11-02T10:00:00Z' },
      { id: 'req-failed', customer_contract_id: 'ct', company_id: 'co', customer_id: 'cu', recipient_email: 'a@example.invalid', channel: 'email', created_at: '2026-11-01T10:00:00Z' },
    ],
    communication_logs: [
      { id: 'log-1', ...scope, status: 'queued', provider_message_id: null, signature_request_id: 'req-sent' },
      { id: 'log-2', ...scope, status: 'queued', provider_message_id: null, signature_request_id: 'req-failed' },
    ],
    tenant_email_outbox: [
      { communication_log_id: 'log-1', company_id: 'co', customer_id: 'cu', email_type: 'contract.signature_requested', status: 'sent', provider_message_id: 'pm-1' },
      { communication_log_id: 'log-2', company_id: 'co', customer_id: 'cu', email_type: 'contract.signature_requested', status: 'failed', provider_message_id: null },
    ],
  }
})

async function render() {
  vi.stubGlobal('React', React)
  return renderToStaticMarkup(await Page({ params: Promise.resolve({ id: 'cu', contractId: 'ct' }), searchParams: Promise.resolve({}) }))
}

it('shows the durable sent and failed outcomes on a fresh page load without URL parameters', async () => {
  const html = await render()
  expect(html).toContain('Skickat')
  expect(html).toContain('Misslyckat')
})

it('shows an unreadable status as such rather than as a requested dispatch', async () => {
  db.counts = false // the queue read is truncated: more rows exist than were returned
  const html = await render()
  expect(html).toContain('Leveransstatus gick inte att läsa')
  expect(html).not.toContain('Misslyckat')
})


it('NY.12 visar separat registrering med datum och hänvisning för behörig handläggare', async () => {
  Object.assign(db.tables.customers[0], { customer_type:'private' })
  Object.assign(db.tables.customer_contracts[0], {is_distance_agreement:true,requested_start_mode:'specific_date',
    requested_start_date:'2026-11-03',signature_snapshot_sha256:'a'.repeat(64),withdrawal_deadline_at:'2026-11-16'})
  expect(await render()).not.toContain('Registrera begäran')
  vi.mocked(canPresentAdminAction).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const html = await render()
  expect(html).toContain('Provtext för tidig start')
  for (const name of ['requested_on','reference','version','customer_contract_id']) expect(html).toContain('name="'+name+'"')
  expect(html).toContain('Registrera begäran')
})
